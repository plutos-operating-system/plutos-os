//! apps-gen: reads `desktop/apps/*/app.toml` and writes every registry of
//! the framework apps. Not written yet: the tests come first.

use std::io::Write;
use std::path::{Path, PathBuf};

pub use plutos_app::rights::Grants;

/// Every output, by its path under `root`; `None` deletes the file.
pub fn generate(
    root: &Path,
    grants: &Grants,
    builtin: &[&str],
) -> Result<Vec<(PathBuf, Option<String>)>, Vec<String>> {
    let _ = (root, grants, builtin);
    Err(vec!["not written yet".into()])
}

/// The outputs that differ from the files under `root`.
pub fn changed(root: &Path, outputs: &[(PathBuf, Option<String>)]) -> Vec<PathBuf> {
    let _ = (root, outputs);
    vec![PathBuf::from("not written yet")]
}

/// Writes the outputs that differ; returns their paths.
pub fn write(root: &Path, outputs: &[(PathBuf, Option<String>)]) -> std::io::Result<Vec<PathBuf>> {
    let _ = (root, outputs);
    Err(std::io::Error::other("not written yet"))
}

/// `apps-gen [--root <repo>] [--check]`; returns the exit code.
pub fn cli(
    args: &[String],
    default_root: &Path,
    grants: &Grants,
    builtin: &[&str],
    out: &mut dyn Write,
    err: &mut dyn Write,
) -> i32 {
    let _ = (args, default_root, grants, builtin, out, err);
    2
}
