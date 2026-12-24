//! Which sites' pages the browser reads for the assistant (Task 45g).
//!
//! A page is read only when its site is allowed here. This is the browser's
//! own hint, so that it never builds the tree of a page it shouldn't; the
//! helper stays the gate, and drops a page without `see` whatever the browser
//! sends.
//!
//! Until the shell tells the browser which sites the person allowed (Task 45h,
//! `SiteList`), a release build reads no page at all ([`NoSites`]): nothing
//! of a web page reaches the assistant before the helper's site gate exists.
//! Only a test-hooks build reads the sites a test names in
//! [`TEST_SITES_VAR`] ([`TestSites`]).

use std::collections::BTreeSet;
use std::rc::Rc;

use pikko_web_host::pap::Site;

/// Test hooks only: the sites (exact origins, comma-separated) whose pages a
/// test-hooks build reads. A release build never looks at it.
pub const TEST_SITES_VAR: &str = "PIKKO_BROWSER_TEST_SITES";

/// Whether the browser may read a page of a site.
pub trait AllowedSites {
    fn allows(&self, site: &Site) -> bool;
}

/// No site: what a release build has until Task 45h.
#[derive(Debug, Default, Clone, Copy)]
pub struct NoSites;

impl AllowedSites for NoSites {
    fn allows(&self, _site: &Site) -> bool {
        false
    }
}

/// The sites a test names, each an exact origin: `https://mail.example`
/// covers neither `https://example` nor `https://www.mail.example`.
#[derive(Debug, Default, Clone)]
pub struct TestSites(BTreeSet<Site>);

impl TestSites {
    /// The sites in `list`, comma-separated; anything that isn't a site
    /// written in its one form is left out.
    pub fn parse(list: &str) -> TestSites {
        TestSites(
            list.split(',')
                .map(str::trim)
                .filter_map(Site::parse)
                .collect(),
        )
    }
}

impl AllowedSites for TestSites {
    fn allows(&self, site: &Site) -> bool {
        self.0.contains(site)
    }
}

/// The sites this build reads, given what [`TEST_SITES_VAR`] holds: in a
/// release build none, whatever it holds.
pub fn for_build(test_sites: Option<&str>) -> Rc<dyn AllowedSites> {
    match test_sites.filter(|_| cfg!(feature = "test-hooks")) {
        Some(list) => Rc::new(TestSites::parse(list)),
        None => Rc::new(NoSites),
    }
}

/// The sites this process reads ([`for_build`] with the environment's).
pub fn for_this_process() -> Rc<dyn AllowedSites> {
    for_build(std::env::var(TEST_SITES_VAR).ok().as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn site(s: &str) -> Site {
        Site::from_url(s).unwrap()
    }

    #[test]
    fn no_sites_reads_nothing() {
        for s in [
            "https://example.com",
            "http://localhost:8080",
            "https://bücher.de",
        ] {
            assert!(!NoSites.allows(&site(s)), "{s}");
        }
    }

    #[test]
    fn test_sites_are_exact_origins() {
        let t = TestSites::parse(
            " https://mail.example ,http://localhost:8080,junk,,https://a.example/path",
        );
        assert!(t.allows(&site("https://mail.example/inbox")));
        assert!(t.allows(&site("http://localhost:8080/")));
        assert!(!t.allows(&site("https://example")), "not the parent");
        assert!(
            !t.allows(&site("https://www.mail.example")),
            "not a subdomain"
        );
        assert!(
            !t.allows(&site("http://localhost:8081")),
            "not another port"
        );
        assert!(
            !t.allows(&site("https://a.example")),
            "an address is not a site"
        );
    }

    /// A release build reads no page, even with the test variable set: the
    /// pages stay closed until the helper's site gate exists (Task 45h).
    #[cfg(not(feature = "test-hooks"))]
    #[test]
    fn release_build_reads_no_site() {
        let sites = for_build(Some("https://mail.example,http://localhost:8080"));
        assert!(!sites.allows(&site("https://mail.example")));
        assert!(!sites.allows(&site("http://localhost:8080")));
    }

    #[cfg(feature = "test-hooks")]
    #[test]
    fn test_hooks_build_reads_the_named_sites() {
        let sites = for_build(Some("https://mail.example"));
        assert!(sites.allows(&site("https://mail.example")));
        assert!(!sites.allows(&site("https://other.example")));
        assert!(!for_build(None).allows(&site("https://mail.example")));
    }
}
