//! The System monitor's calls on the host's path, without a window: routed,
//! decoded only in their exact shape, then answered by the app.

use std::cell::RefCell;
use std::fs;
use std::path::Path;
use std::rc::Rc;

use pikko_monitor::{MonitorCall, MonitorCore, SystemMonitor};
use plutos_app::testing::{Harness, call_rule_problems};
use serde_json::{Value, json};

const OWNS: &[&str] = &["monitor"];

/// A user manager with one app's unit, and the computer's totals, under
/// `dir`; the ids Force quit was asked for go to `asked`.
fn monitor(dir: &Path, asked: Rc<RefCell<Vec<String>>>) -> Harness {
    let manager = dir.join("user@1000.service");
    let unit = manager.join("app.slice/app-pikko-org.pikkoos.Notes@0000000a.service");
    fs::create_dir_all(&unit).unwrap();
    fs::write(unit.join("cpu.stat"), "usage_usec 0\nuser_usec 0\n").unwrap();
    fs::write(unit.join("memory.current"), "1048576\n").unwrap();
    let proc = dir.join("proc");
    fs::create_dir_all(&proc).unwrap();
    fs::write(
        proc.join("stat"),
        "cpu  0 0 0 0 0 0 0 0 0 0\ncpu0 0 0 0 0\ncpu1 0 0 0 0\n",
    )
    .unwrap();
    fs::write(
        proc.join("meminfo"),
        "MemTotal: 8000000 kB\nMemAvailable: 6000000 kB\n",
    )
    .unwrap();
    let core = MonitorCore::new(Some(manager), proc, |_| None);
    let app = SystemMonitor::new(core, move |id| {
        asked.borrow_mut().push(id);
        async { Ok(()) }
    });
    Harness::new(app, OWNS)
}

#[test]
fn the_monitor_answers_its_own_calls() {
    let t = tempfile::tempdir().unwrap();
    let asked = Rc::default();
    let h = monitor(t.path(), Rc::clone(&asked));

    let r = h.call(r#"{"id":2,"body":{"call":"monitor_view"}}"#);
    assert_eq!((&r["id"], &r["err"]), (&json!(2), &Value::Null), "{r}");
    let ok = &r["ok"];
    for key in ["apps", "background", "now", "memory_total", "history"] {
        assert!(ok.get(key).is_some(), "no {key}: {ok}");
    }
    assert_eq!(ok["apps"][0]["id"], "org.pikkoos.Notes.desktop", "{ok}");
    assert_eq!(ok["apps"][0]["memory"], 1_048_576, "{ok}");
    assert_eq!(ok["background"]["name"], "Background", "{ok}");
    assert_eq!(ok["memory_total"], 8_000_000_u64 * 1024, "{ok}");

    // Force quit is handed on with the id the page gave; nothing is quit here.
    let r = h.call(
        r#"{"id":3,"body":{"call":"monitor_force_quit","args":{"id":"org.pikkoos.Notes.desktop"}}}"#,
    );
    assert_eq!(r, json!({ "id": 3, "ok": null, "err": null }));
    assert_eq!(*asked.borrow(), ["org.pikkoos.Notes.desktop"]);
}

#[test]
fn framework_calls_stay_with_their_app() {
    let t = tempfile::tempdir().unwrap();
    let asked = Rc::default();
    let h = monitor(t.path(), Rc::clone(&asked));
    let err = |raw: &str| h.call(raw)["err"].clone();

    // Other apps' calls, and the assistant's: never the monitor's.
    for raw in [
        r#"{"id":4,"body":{"call":"agent_ask","args":{"text":"hi"}}}"#,
        r#"{"id":5,"body":{"call":"notes_list"}}"#,
        r#"{"id":6,"body":{"call":"calc_eval","args":{"expr":"1+1","mode":"exact","angle":"deg"}}}"#,
    ] {
        assert_eq!(err(raw), "This app can't do that.", "{raw}");
    }
    // Its own calls only in their exact shape.
    for raw in [
        r#"{"id":7,"body":{"call":"monitor_view","args":{}}}"#,
        r#"{"id":8,"body":{"call":"monitor_force_quit"}}"#,
        r#"{"id":9,"body":{"call":"monitor_force_quit","args":{}}}"#,
        r#"{"id":10,"body":{"call":"monitor_force_quit","args":{"id":"a","more":1}}}"#,
        r#"{"id":11,"body":{"call":"monitor_restart"}}"#,
    ] {
        assert_eq!(err(raw), "I didn't understand that request.", "{raw}");
    }
    assert!(asked.borrow().is_empty());
}

#[test]
fn its_calls_keep_the_call_rules() {
    assert_eq!(call_rule_problems::<MonitorCall>(), Vec::<String>::new());
}
