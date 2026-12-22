//! Manifests ask for namespaces; a hand-written table gives them
//! (`pikko_ipc::app_rights`). Rights are never generated: this check is
//! how a build learns that a manifest asked for more than it was given.

/// The hand-written table.
pub struct Grants<'a> {
    /// Each built-in id and the namespaces it may own.
    pub namespaces: &'a [(&'a str, &'a [&'a str])],
    /// Ids in `namespaces` that have no manifest on purpose, and why.
    pub exempt: &'a [(&'a str, &'a str)],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RightsError {
    /// A manifest claims a namespace the table doesn't give its app.
    NotGranted { app: String, ns: String },
    /// Two manifests claim one namespace.
    ClaimedTwice {
        ns: String,
        first: String,
        second: String,
    },
    /// The table names an app that has neither a manifest nor an exemption.
    Orphan { app: String },
    /// The table gives one namespace twice.
    GrantedTwice { ns: String },
    /// A namespace the host answers itself was claimed or given.
    Reserved { ns: String },
    /// An exempt app has a manifest after all.
    ExemptHasManifest { app: String },
}

impl std::fmt::Display for RightsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RightsError::NotGranted { app, ns } => write!(
                f,
                "{app} claims the namespace {ns}, which the rights table doesn't give it"
            ),
            RightsError::ClaimedTwice { ns, first, second } => {
                write!(f, "{first} and {second} both claim the namespace {ns}")
            }
            RightsError::Orphan { app } => write!(
                f,
                "the rights table names {app}, which has no manifest and no exemption"
            ),
            RightsError::GrantedTwice { ns } => {
                write!(f, "the rights table gives the namespace {ns} twice")
            }
            RightsError::Reserved { ns } => {
                write!(f, "the namespace {ns} is the host's; no app may own it")
            }
            RightsError::ExemptHasManifest { app } => {
                write!(f, "{app} is exempt in the rights table but has a manifest")
            }
        }
    }
}

impl std::error::Error for RightsError {}

const RESERVED: [&str; 2] = ["app", "pap"];

/// Checks `claims`, each manifest's id and its resolved `owns`, against
/// `grants`. Every mistake is listed.
pub fn check(claims: &[(String, Vec<String>)], grants: &Grants) -> Result<(), Vec<RightsError>> {
    let mut errors = Vec::new();

    let mut claimed: Vec<(&str, &str)> = Vec::new();
    for (app, owns) in claims {
        let given = grants
            .namespaces
            .iter()
            .find(|(id, _)| id == app)
            .map_or(&[][..], |(_, given)| *given);
        for ns in owns {
            if RESERVED.contains(&ns.as_str()) {
                reserved(&mut errors, ns);
                continue;
            }
            if !given.contains(&ns.as_str()) {
                errors.push(RightsError::NotGranted {
                    app: app.clone(),
                    ns: ns.clone(),
                });
            }
            match claimed.iter().find(|(n, _)| n == ns) {
                Some((_, first)) => errors.push(RightsError::ClaimedTwice {
                    ns: ns.clone(),
                    first: first.to_string(),
                    second: app.clone(),
                }),
                None => claimed.push((ns.as_str(), app.as_str())),
            }
        }
    }

    let mut granted: Vec<&str> = Vec::new();
    for (id, given) in grants.namespaces {
        let has_manifest = claims.iter().any(|(app, _)| app == id);
        let is_exempt = grants.exempt.iter().any(|(e, _)| e == id);
        if !has_manifest && !is_exempt {
            errors.push(RightsError::Orphan {
                app: id.to_string(),
            });
        }
        for ns in *given {
            if RESERVED.contains(ns) {
                reserved(&mut errors, ns);
            } else if granted.contains(ns) {
                errors.push(RightsError::GrantedTwice { ns: ns.to_string() });
            } else {
                granted.push(*ns);
            }
        }
    }

    for (id, _) in grants.exempt {
        if claims.iter().any(|(app, _)| app == id) {
            errors.push(RightsError::ExemptHasManifest {
                app: id.to_string(),
            });
        }
    }

    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors)
    }
}

/// A claimed or given `app` or `pap` is one mistake, however often it is made.
fn reserved(errors: &mut Vec<RightsError>, ns: &str) {
    let e = RightsError::Reserved { ns: ns.into() };
    if !errors.contains(&e) {
        errors.push(e);
    }
}
