//! Which part of the host a page's message goes to.
//!
//! The wire is the bridge's: `{"id": 1, "body": {"call": "monitor_view",
//! "args": …}}`. A call belongs to namespace `ns` when its name is
//! `ns_<rest>` with `<rest>` not empty; the longest namespace the app owns
//! wins. `app_*` and `pap_*` are the host's own.

use pap_page::MAX_PAP_MESSAGE_BYTES;
use serde_json::Value;

use crate::call::CallError;

/// The most bytes an app's own call may take: the same as any bridge
/// message (`pikko_bridge::MAX_MESSAGE_BYTES`).
pub const MAX_CALL_BYTES: usize = 65_536;

/// The call names the host answers itself, for every app.
pub const SHARED_PREFIXES: [&str; 2] = ["app_", "pap_"];

/// Whether a namespace is the host's: `app` or `pap`, or one that starts
/// with `app_` or `pap_` (every call in it would go to the host).
pub(crate) fn is_hosts(ns: &str) -> bool {
    ns == "app" || ns == "pap" || SHARED_PREFIXES.iter().any(|p| ns.starts_with(p))
}

/// Where a message goes.
#[derive(Debug, Clone, PartialEq)]
pub enum Target {
    /// To the host. It decodes the raw message again with its own decoder,
    /// which sets the limits for these calls (a PAP frame is larger) and
    /// judges `tab`.
    Shared,
    /// To the app, as namespace `ns`; `body` is `{"call": …, "args": …}`.
    Own { ns: &'static str, body: Value },
}

/// A message that passed the router.
#[derive(Debug, Clone, PartialEq)]
pub struct Routed {
    /// Chosen by the page; the reply carries it back.
    pub id: u32,
    pub target: Target,
}

/// Routes one raw message from a page of an app that owns `owns`.
///
/// - Over [`MAX_PAP_MESSAGE_BYTES`]: too large.
/// - Not `{"id": <u32>, "body": {"call": <text>, "args"?: …}}`, with only
///   `id`, `body` and `tab` at the top: malformed.
/// - A shared call: to the host.
/// - A call in a namespace the app owns: to the app, if it is at most
///   [`MAX_CALL_BYTES`] (else too large) and has no `tab` (else malformed).
/// - Anything else: not allowed.
pub fn route(raw: &str, owns: &'static [&'static str]) -> Result<Routed, CallError> {
    if raw.len() > MAX_PAP_MESSAGE_BYTES {
        return Err(CallError::TooLarge);
    }
    let bad = |why: &str| CallError::Malformed(why.into());
    let Value::Object(mut top) =
        serde_json::from_str::<Value>(raw).map_err(|e| CallError::Malformed(e.to_string()))?
    else {
        return Err(bad("not an object"));
    };
    if top
        .keys()
        .any(|k| !["id", "body", "tab"].contains(&k.as_str()))
    {
        return Err(bad("unknown field"));
    }
    let id = top
        .get("id")
        .and_then(Value::as_u64)
        .and_then(|id| u32::try_from(id).ok())
        .ok_or_else(|| bad("id"))?;
    let has_tab = top.contains_key("tab");
    let Some(Value::Object(body)) = top.remove("body") else {
        return Err(bad("body"));
    };
    if body.keys().any(|k| k != "call" && k != "args") {
        return Err(bad("unknown field in body"));
    }
    let Some(Value::String(call)) = body.get("call") else {
        return Err(bad("call"));
    };
    if SHARED_PREFIXES.iter().any(|p| call.starts_with(p)) {
        return Ok(Routed {
            id,
            target: Target::Shared,
        });
    }
    let Some(ns) = owner_prefix(call, owns) else {
        return Err(CallError::NotAllowed(call.clone()));
    };
    if raw.len() > MAX_CALL_BYTES {
        return Err(CallError::TooLarge);
    }
    if has_tab {
        return Err(bad("no such tab"));
    }
    Ok(Routed {
        id,
        target: Target::Own {
            ns,
            body: Value::Object(body),
        },
    })
}

/// The longest namespace in `owns` that `call` is in: `call` is
/// `ns_<rest>` with `<rest>` not empty.
pub fn owner_prefix(call: &str, owns: &[&'static str]) -> Option<&'static str> {
    owns.iter()
        .copied()
        .filter(|ns| {
            call.strip_prefix(*ns)
                .and_then(|rest| rest.strip_prefix('_'))
                .is_some_and(|rest| !rest.is_empty())
        })
        .max_by_key(|ns| ns.len())
}
