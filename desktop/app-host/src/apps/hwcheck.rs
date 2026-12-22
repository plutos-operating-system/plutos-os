//! The hardware check's backend. It answers one call, `hw_check`, whose
//! argument is one of the fixed [`WireCall`]s, by handing it to
//! `pikko_hwcheck::ui_backend`. Nothing a page sends names a path, a command
//! or any text.
//!
//! "Save results" is the one call that writes a file. The page sends nothing
//! but the word; the host opens its own native "Save" window over this one,
//! the person picks where, and the host writes what the last check found
//! (kept here, never taken from the page) to the place they picked. The page
//! is told only whether it was saved. Results go nowhere else: this app has
//! no network call and its page may not fetch (default policy).
//!
//! The permission list of this bundle is the `hw_check` namespace and the
//! host's own calls (`allowed(AppId::HwCheck, ..)` in `pikko-app-bridge`).
//!
//! The probes run programs (lsblk, smartctl, rtcwake...) and the sleep test
//! waits about ten seconds, so each check runs on a worker thread, never on
//! the window's loop.

use std::sync::Arc;

use async_trait::async_trait;
use pikko_app_bridge::{AppCall, HwCall as WireCall};
use pikko_hwcheck::tools::RealSys;
use pikko_hwcheck::ui_backend::{HwCall, HwReply, SAVE_NAME, UiBackend, row};
use pikko_hwcheck::{Part, PartResult, probe, sleep_not_asked};
use serde_json::{Value, json};
use std::time::{Duration, Instant};

use crate::backend::{AppBackend, AppCtx};
use gtk4::gio;
use gtk4::prelude::*;

/// Said when a call from this page was not a `hw_check` call (the bridge
/// refuses those first; this is the second lock).
const NOT_A_HWCHECK_CALL: &str = "This app can't do that.";
const NO_ANSWER: &str = "Plutos could not answer just now. Please try again.";
const NOT_SAVED: &str = "The results could not be saved there. Please pick another place.";

/// A part that has not answered by now is reported as "Couldn't check", so
/// one stuck probe never holds up the page.
const PART_DEADLINE: Duration = Duration::from_secs(12);
/// The sleep test really sleeps for about ten seconds, then wakes.
const SLEEP_DEADLINE: Duration = Duration::from_secs(75);

/// Runs `parts` at once, one thread each, and calls `got` with each result
/// the moment it arrives. A part still silent at `deadline` is given up on
/// (its thread is left to finish alone) and reported as not checked.
async fn run_parts(
    parts: Vec<Part>,
    deadline: Duration,
    mut got: impl FnMut(&PartResult),
) -> Vec<PartResult> {
    let (tx, rx) = std::sync::mpsc::channel::<PartResult>();
    for p in &parts {
        let (tx, p) = (tx.clone(), *p);
        std::thread::spawn(move || {
            let _ = tx.send(probe(&RealSys, p));
        });
    }
    drop(tx);
    let end = Instant::now() + deadline;
    let mut done: Vec<PartResult> = Vec::new();
    while done.len() < parts.len() && Instant::now() < end {
        match rx.try_recv() {
            Ok(r) => {
                got(&r);
                done.push(r);
            }
            Err(std::sync::mpsc::TryRecvError::Empty) => {
                gtk4::glib::timeout_future(Duration::from_millis(100)).await;
            }
            Err(std::sync::mpsc::TryRecvError::Disconnected) => break,
        }
    }
    for p in parts {
        if !done.iter().any(|r| r.part == p) {
            let r = PartResult::unknown(p);
            got(&r);
            done.push(r);
        }
    }
    done
}

pub struct HwCheck {
    backend: Arc<UiBackend>,
}

impl HwCheck {
    pub fn new() -> Self {
        HwCheck {
            backend: Arc::new(UiBackend::new()),
        }
    }
}

impl Default for HwCheck {
    fn default() -> Self {
        Self::new()
    }
}

/// The page's call, as the hardware check crate's.
fn call_of(c: WireCall) -> HwCall {
    match c {
        WireCall::Run => HwCall::Run,
        WireCall::RunSleepTest => HwCall::RunSleepTest,
        WireCall::SaveResults => HwCall::SaveResults,
    }
}

/// Lets the person pick a place and writes `text` there. `Ok(false)`: they
/// closed the window without choosing, so nothing was written.
async fn save_where_asked(ctx: &AppCtx, text: String) -> Result<bool, String> {
    let dialog = gtk4::FileDialog::builder()
        .title("Save the hardware check results")
        .accept_label("Save")
        .initial_name(SAVE_NAME)
        .modal(true)
        .build();
    let parent = ctx.window.parent();
    let file = match dialog.save_future(parent.as_ref()).await {
        Ok(f) => f,
        Err(e) => {
            if e.matches(gtk4::DialogError::Dismissed) || e.matches(gio::IOErrorEnum::Cancelled) {
                return Ok(false);
            }
            return Err(NOT_SAVED.into());
        }
    };
    // The window already asked about replacing a file. This writes to a
    // temporary file and renames it over the chosen one, so an interrupted
    // write never leaves half a file in its place.
    file.replace_contents_future(text.into_bytes(), None, false, gio::FileCreateFlags::NONE)
        .await
        .map(|_| true)
        .map_err(|_| NOT_SAVED.to_string())
}

#[async_trait(?Send)]
impl AppBackend for HwCheck {
    async fn handle(&self, call: AppCall, ctx: &AppCtx) -> Result<Value, String> {
        let AppCall::HwCheck { call } = call else {
            return Err(NOT_A_HWCHECK_CALL.into());
        };
        let call = call_of(call);
        if matches!(call, HwCall::Run | HwCall::RunSleepTest) {
            let sleep = call == HwCall::RunSleepTest;
            let emit = |r: &PartResult| {
                ctx.window
                    .emit(&json!({ "event": "hw_row", "data": row(r) }).to_string());
            };
            let others: Vec<Part> = Part::ALL
                .into_iter()
                .filter(|p| *p != Part::SleepWake)
                .collect();
            let mut all = run_parts(others, PART_DEADLINE, emit).await;
            // Sleep goes last and alone: the whole computer is asleep for it.
            if sleep {
                all.extend(run_parts(vec![Part::SleepWake], SLEEP_DEADLINE, emit).await);
            } else {
                let r = sleep_not_asked();
                emit(&r);
                all.push(r);
            }
            all.sort_by_key(|r| Part::ALL.iter().position(|p| *p == r.part));
            return Ok(self.backend.finish(all));
        }
        let backend = Arc::clone(&self.backend);
        let reply = gio::spawn_blocking(move || backend.handle(call, &RealSys))
            .await
            .map_err(|_| NO_ANSWER.to_string())??;
        match reply {
            HwReply::Results(v) => Ok(v),
            HwReply::Text(text) => {
                let saved = save_where_asked(ctx, text).await?;
                Ok(json!({ "saved": saved }))
            }
        }
    }
}
