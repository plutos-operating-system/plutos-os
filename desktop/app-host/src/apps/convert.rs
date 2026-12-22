//! The Convert app's backend ("Make Pikko your desktop"). It answers one
//! call, `convert`, whose argument is one of the fixed [`ConvertCall`]s, by
//! handing it to `pikko_convert::ui_backend`. Nothing a page sends names a
//! path, a command or a package; whatever changes the system is the
//! polkit-guarded helper, started by that backend, and Ubuntu's own window
//! asks for the password.
//!
//! The permission list of this bundle is the `convert` namespace and the
//! host's own calls (`allowed(AppId::Convert, ..)` in `pikko-app-bridge`):
//! a message from this page in any other namespace is refused before it
//! reaches this file.
//!
//! The backend runs programs (busctl, the status reads) and may wait on
//! disk, so each call runs on a worker thread, never on the window's loop.

use async_trait::async_trait;
use pikko_app_bridge::{AppCall, ConvertCall as WireCall};
use pikko_convert::launcher::SystemLauncher;
use pikko_convert::ui_backend::{ConvertCall, UiBackend};
use pikko_convert::{PROGRESS_PATH, now_unix, running_as_root};
use pikko_os_core::{JOURNAL_PATH, SystemRunner};
use serde_json::Value;

use crate::backend::{AppBackend, AppCtx};
use gtk4::gio;

/// Said when a call from this page was not a `convert` call (the bridge
/// refuses those first; this is the second lock).
const NOT_A_CONVERT_CALL: &str = "This app can't do that.";
const NO_ANSWER: &str = "Plutos could not answer just now. Please try again.";

pub struct Convert;

/// The page's call, as the convert crate's.
fn call_of(c: WireCall) -> ConvertCall {
    match c {
        WireCall::Preflight => ConvertCall::Preflight,
        WireCall::Start => ConvertCall::Start,
        WireCall::Status => ConvertCall::Status,
        WireCall::Undo => ConvertCall::Undo,
        WireCall::RemoveOldDesktop => ConvertCall::RemoveOldDesktop,
        WireCall::Restart => ConvertCall::Restart,
    }
}

/// Runs `call` against the real system: this machine's root, the one
/// journal, the one progress file.
fn run(call: ConvertCall) -> Result<Value, String> {
    let backend = UiBackend {
        runner: &SystemRunner,
        launcher: &SystemLauncher,
        is_root: running_as_root(),
        facts_root: "/".into(),
        journal_path: JOURNAL_PATH.into(),
        progress_path: PROGRESS_PATH.into(),
        now_unix: now_unix(),
    };
    backend.handle(call)
}

#[async_trait(?Send)]
impl AppBackend for Convert {
    async fn handle(&self, call: AppCall, _ctx: &AppCtx) -> Result<Value, String> {
        let AppCall::Convert { call } = call else {
            return Err(NOT_A_CONVERT_CALL.into());
        };
        let call = call_of(call);
        gio::spawn_blocking(move || run(call))
            .await
            .map_err(|_| NO_ANSWER.to_string())?
    }
}
