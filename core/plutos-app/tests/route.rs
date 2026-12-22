//! The router: which calls the host answers, which go to the app, and which
//! are refused before anything decodes them.

use pap_page::MAX_PAP_MESSAGE_BYTES;
use plutos_app::{CallError, MAX_CALL_BYTES, Routed, Target, owner_prefix, route};
use serde_json::json;

const MONITOR: &[&str] = &["monitor"];

/// An own call whose message is exactly `len` bytes.
fn own_call_of(len: usize) -> String {
    let head = r#"{"id":1,"body":{"call":"monitor_view","args":{"x":""#;
    let tail = r#""}}}"#;
    let raw = format!("{head}{}{tail}", "a".repeat(len - head.len() - tail.len()));
    assert_eq!(raw.len(), len);
    raw
}

fn is_malformed(r: Result<Routed, CallError>) -> bool {
    matches!(r, Err(CallError::Malformed(_)))
}

fn is_not_allowed(r: Result<Routed, CallError>) -> bool {
    matches!(r, Err(CallError::NotAllowed(_)))
}

#[test]
fn shared_calls_go_to_the_host() {
    let r = route(r#"{"id":1,"body":{"call":"app_ready"}}"#, MONITOR).unwrap();
    assert_eq!(
        r,
        Routed {
            id: 1,
            target: Target::Shared
        }
    );
    // The host's own decoder judges a shared call's args and its `tab`.
    let r = route(
        r#"{"id":2,"body":{"call":"pap_open","args":{"what":1}},"tab":3}"#,
        MONITOR,
    )
    .unwrap();
    assert_eq!(r.id, 2);
    assert_eq!(r.target, Target::Shared);
    // Even an app that owns nothing has them.
    let r = route(r#"{"id":3,"body":{"call":"app_set_title"}}"#, &[]).unwrap();
    assert_eq!(r.target, Target::Shared);
}

#[test]
fn own_calls_go_to_the_app() {
    let r = route(r#"{"id":7,"body":{"call":"monitor_view"}}"#, MONITOR).unwrap();
    assert_eq!(
        r,
        Routed {
            id: 7,
            target: Target::Own {
                ns: "monitor",
                body: json!({"call": "monitor_view"})
            }
        }
    );
    let r = route(
        r#"{"id":8,"body":{"call":"monitor_force_quit","args":{"id":"org.example.Slow"}}}"#,
        MONITOR,
    )
    .unwrap();
    assert_eq!(
        r.target,
        Target::Own {
            ns: "monitor",
            body: json!({"call": "monitor_force_quit", "args": {"id": "org.example.Slow"}})
        }
    );
}

#[test]
fn the_longest_namespace_wins() {
    for owns in [&["zip", "zip_job"][..], &["zip_job", "zip"][..]] {
        assert_eq!(owner_prefix("zip_job_start", owns), Some("zip_job"));
        assert_eq!(owner_prefix("zip_list", owns), Some("zip"));
        // `zip_job` alone is the `zip` namespace's call named `job`.
        assert_eq!(owner_prefix("zip_job", owns), Some("zip"));
        assert_eq!(owner_prefix("zip", owns), None);
        assert_eq!(owner_prefix("zip_", owns), None);
        assert_eq!(owner_prefix("zipper_open", owns), None);
    }
    const ZIP: &[&str] = &["zip", "zip_job"];
    let ns_of = |call: &str| match route(&format!(r#"{{"id":1,"body":{{"call":"{call}"}}}}"#), ZIP)
    {
        Ok(Routed {
            target: Target::Own { ns, .. },
            ..
        }) => Ok(ns),
        Ok(other) => panic!("{call}: {other:?}"),
        Err(e) => Err(e),
    };
    assert_eq!(ns_of("zip_job_start"), Ok("zip_job"));
    assert_eq!(ns_of("zip_list"), Ok("zip"));
    assert!(matches!(ns_of("zip"), Err(CallError::NotAllowed(_))));
    assert!(matches!(ns_of("zip_"), Err(CallError::NotAllowed(_))));
}

#[test]
fn others_are_not_allowed() {
    for call in [
        "agent_ask",
        "notes_list",
        "monitor",
        "monitor_",
        "monitors_view",
        "app",
        "apple_pie",
        "pap",
        "",
    ] {
        let raw = format!(r#"{{"id":1,"body":{{"call":"{call}"}}}}"#);
        assert!(is_not_allowed(route(&raw, MONITOR)), "{call}");
    }
    // The log names the call; the person reads the bridge's words.
    let e = route(r#"{"id":1,"body":{"call":"agent_ask"}}"#, MONITOR).unwrap_err();
    assert_eq!(e, CallError::NotAllowed("agent_ask".into()));
    assert_eq!(e.words(), "This app can't do that.");
}

#[test]
fn limits() {
    // An own call may be as large as any bridge message, and no larger.
    assert!(route(&own_call_of(MAX_CALL_BYTES), MONITOR).is_ok());
    assert_eq!(
        route(&own_call_of(65_537), MONITOR),
        Err(CallError::TooLarge)
    );
    // A shared call may be a PAP frame: the host's decoder sets its own cap.
    let shared = own_call_of(65_537).replace("monitor_view", "pap_frame000");
    assert_eq!(route(&shared, MONITOR).unwrap().target, Target::Shared);
    let huge = own_call_of(MAX_PAP_MESSAGE_BYTES + 1).replace("monitor_view", "pap_frame000");
    assert_eq!(route(&huge, MONITOR), Err(CallError::TooLarge));

    // A framework app has no tabs.
    assert!(is_malformed(route(
        r#"{"id":1,"body":{"call":"monitor_view"},"tab":0}"#,
        MONITOR
    )));
    assert!(is_malformed(route(
        r#"{"id":1,"body":{"call":"monitor_view"},"tab":null}"#,
        MONITOR
    )));
    // The body holds the call and its args, nothing else.
    assert!(is_malformed(route(
        r#"{"id":1,"body":{"call":"monitor_view","more":1}}"#,
        MONITOR
    )));
}

#[test]
fn only_the_envelope_is_taken() {
    for raw in [
        "",
        "not json",
        "[]",
        r#"{"id":1,"body":{"call":"monitor_view"}} trailing"#,
        r#"{"body":{"call":"monitor_view"}}"#,
        r#"{"id":1}"#,
        r#"{"id":-1,"body":{"call":"monitor_view"}}"#,
        r#"{"id":1.5,"body":{"call":"monitor_view"}}"#,
        r#"{"id":4294967296,"body":{"call":"monitor_view"}}"#,
        r#"{"id":"1","body":{"call":"monitor_view"}}"#,
        r#"{"id":1,"body":"monitor_view"}"#,
        r#"{"id":1,"body":{}}"#,
        r#"{"id":1,"body":{"call":1}}"#,
        r#"{"id":1,"body":{"call":"monitor_view"},"extra":true}"#,
        r#"{"id":1,"body":{"call":"app_ready","more":1}}"#,
    ] {
        assert!(is_malformed(route(raw, MONITOR)), "{raw}");
    }
    assert_eq!(
        route(r#"{"id":4294967295,"body":{"call":"app_ready"}}"#, MONITOR)
            .unwrap()
            .id,
        u32::MAX
    );
}

#[test]
fn the_words_are_the_bridges() {
    assert_eq!(
        CallError::TooLarge.words(),
        "That was too much to send at once."
    );
    assert_eq!(
        CallError::Malformed("why".into()).words(),
        "I didn't understand that request."
    );
    assert_eq!(
        CallError::NotAllowed("x".into()).words(),
        "This app can't do that."
    );
}
