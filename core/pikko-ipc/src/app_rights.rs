//! Which namespaces each built-in app may own: the calls its page may send
//! to its own backend. Written by hand and reviewed by a person (see
//! `.github/CODEOWNERS`); never generated.
//!
//! An app's manifest (`desktop/apps/<name>/app.toml`) asks for namespaces
//! with `owns`, and the build refuses any it isn't given here. So adding a
//! built-in app is its folder plus one line in [`APP_NAMESPACES`]. Built-in
//! PAP rights are a second, separate line, in
//! [`BUILTIN_APPS`](crate::pap_rights::BUILTIN_APPS).
//!
//! Apps that haven't moved to their own folder yet aren't listed: the
//! bridge's own table still decides what they may call. Each move adds its
//! line.

/// Each built-in id and the namespaces it may own, sorted by id. A namespace
/// is given to one app only, and never `app`, `pap`, or one starting `app_`
/// or `pap_` (the host's).
pub const APP_NAMESPACES: &[(&str, &[&str])] = &[
    ("org.pikkoos.Browser", &["browser"]),
    ("org.pikkoos.Camera", &["camera"]),
    ("org.pikkoos.Docs", &["docs"]),
    ("org.pikkoos.Monitor", &["monitor"]),
    ("org.pikkoos.Sheets", &["sheets"]),
    ("org.pikkoos.Slides", &["slides"]),
    ("org.pikkoos.Terminal", &[]),
];

/// Ids in [`APP_NAMESPACES`] that have no manifest on purpose, and why.
pub const NOT_FRAMEWORK_APPS: &[(&str, &str)] = &[
    (
        "org.pikkoos.Browser",
        "Plutos Browser's chrome: the pikko-browser program decodes its calls",
    ),
    (
        "org.pikkoos.Camera",
        "the pikko-camera program decodes its calls",
    ),
    ("org.pikkoos.Docs", "runs inside Office's tabs"),
    ("org.pikkoos.Sheets", "runs inside Office's tabs"),
    ("org.pikkoos.Slides", "runs inside Office's tabs"),
    ("org.pikkoos.Terminal", "a native window, with no page"),
];
