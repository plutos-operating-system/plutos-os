//! `apps-gen [--root <repo>] [--check]`: writes the framework apps'
//! registries from `desktop/apps/*/app.toml`. With `--check` it writes
//! nothing, prints each file that would change, and exits 1 if any would.

use std::path::Path;
use std::process::ExitCode;

use pikko_ipc::{app_rights, pap_rights};

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // desktop/tools/apps-gen, three levels below the repository.
    let default_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let grants = pikko_apps_gen::Grants {
        namespaces: app_rights::APP_NAMESPACES,
        exempt: app_rights::NOT_FRAMEWORK_APPS,
    };
    let code = pikko_apps_gen::cli(
        &args,
        &default_root,
        &grants,
        pap_rights::BUILTIN_APPS,
        &mut std::io::stdout(),
        &mut std::io::stderr(),
    );
    ExitCode::from(u8::try_from(code).unwrap_or(1))
}
