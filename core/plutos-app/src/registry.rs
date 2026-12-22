//! One framework app as the host knows it. The generated registry
//! (`pikko-apps-registry`, written by apps-gen from each `app.toml`) holds
//! one `Entry` per app; nobody writes these by hand.

use crate::call::DynApp;

#[derive(Debug, Clone, Copy)]
pub struct Entry {
    /// Reverse-DNS; also the bus name.
    pub id: &'static str,
    /// The window title and the launcher's name.
    pub name: &'static str,
    /// `pikko-app <command>`.
    pub command: &'static str,
    /// Other command names it runs under.
    pub aliases: &'static [&'static str],
    /// The window's first size.
    pub width: i32,
    pub height: i32,
    /// Whether it opens the files and addresses given on its command line.
    pub targets: bool,
    /// The namespaces its backend answers, as the rights table gave them.
    pub owns: &'static [&'static str],
    /// Whether its page publishes its tree over PAP (and may make `pap_*` calls).
    pub pap: bool,
    /// Makes its backend; `None` for an app with only a page.
    pub make: Option<fn() -> Box<dyn DynApp>>,
}
