//! Runs an app's backend without a window, on the host's path: a raw
//! message is routed, the host's own calls get the host's simplest answers,
//! and the app's calls go to the app. Events the app sends are kept.

use std::cell::RefCell;
use std::pin::pin;
use std::rc::Rc;
use std::sync::Arc;
use std::task::{Context, Poll, Wake, Waker};

use serde_json::{Value, json};

use crate::call::{App, DynApp, erase};
use crate::ctx::{AppCtx, Host};
use crate::route::{MAX_CALL_BYTES, Target, route};

pub struct Harness {
    app: Box<dyn DynApp>,
    owns: &'static [&'static str],
    ctx: AppCtx,
    events: Rc<Events>,
}

#[derive(Default)]
struct Events(RefCell<Vec<(String, Value)>>);

impl Host for Events {
    fn emit(&self, event: &str, data: Value) {
        self.0.borrow_mut().push((event.to_string(), data));
    }
}

impl Harness {
    /// `app`, answering the namespaces `owns`, in window 1.
    pub fn new<A: App>(app: A, owns: &'static [&'static str]) -> Harness {
        let events = Rc::new(Events::default());
        Harness {
            app: erase(app),
            owns,
            ctx: AppCtx::new(1, events.clone()),
            events,
        }
    }

    /// Sends one raw message as the page would and returns the reply as the
    /// host sends it: `{"id": …, "ok": …, "err": …}`, with `ok` null on a
    /// refusal and `err` null on success.
    ///
    /// `app_ready` is answered `{"state": null}` after the app's
    /// `starting`; any other shared call is answered null, unchecked (the
    /// host's own decoder is not here).
    pub fn call(&self, raw: &str) -> Value {
        let routed = match route(raw, self.owns) {
            Ok(r) => r,
            Err(e) => return reply(id_of(raw), Err(e.words())),
        };
        let answer = match routed.target {
            Target::Shared => {
                let is_ready = serde_json::from_str::<Value>(raw)
                    .is_ok_and(|v| v["body"]["call"] == "app_ready");
                if is_ready {
                    self.app.starting();
                    Ok(json!({ "state": null }))
                } else {
                    Ok(Value::Null)
                }
            }
            Target::Own { ns, body } => match self.app.call(ns, &body, &self.ctx) {
                Ok(running) => block_on(running),
                Err(e) => Err(e.words()),
            },
        };
        reply(routed.id, answer)
    }

    /// Every event the app has sent so far, oldest first.
    pub fn events(&self) -> Vec<(String, Value)> {
        self.events.0.borrow().clone()
    }
}

/// The reply as `pikko_bridge::Reply` serializes it.
fn reply(id: u32, answer: Result<Value, String>) -> Value {
    match answer {
        Ok(ok) => json!({ "id": id, "ok": ok, "err": null }),
        Err(err) => json!({ "id": id, "ok": null, "err": err }),
    }
}

/// The id a refused message is answered with, as the host finds it: 0 when
/// the message is too large to read or has none.
fn id_of(raw: &str) -> u32 {
    if raw.len() > MAX_CALL_BYTES {
        return 0;
    }
    serde_json::from_str::<Value>(raw)
        .ok()
        .and_then(|v| v.get("id").and_then(Value::as_u64))
        .and_then(|id| u32::try_from(id).ok())
        .unwrap_or(0)
}

struct NoWake;

impl Wake for NoWake {
    fn wake(self: Arc<Self>) {}
}

/// Runs `f` to the end on this thread, polling until it is ready.
fn block_on<F: Future>(f: F) -> F::Output {
    let waker = Waker::from(Arc::new(NoWake));
    let mut cx = Context::from_waker(&waker);
    let mut f = pin!(f);
    loop {
        if let Poll::Ready(out) = f.as_mut().poll(&mut cx) {
            return out;
        }
        std::thread::yield_now();
    }
}
