//! `pap` mode (Task 44c): the host waits for the helper's socket without
//! using the CPU, passes only checked messages both ways, tells the browser
//! to stop when the helper goes, and ends with the browser.
#![cfg(target_os = "linux")]

use std::io::{Read, Write};
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

fn native(w: &mut impl Write, v: &Value) {
    let b = serde_json::to_vec(v).unwrap();
    w.write_all(&(b.len() as u32).to_ne_bytes()).unwrap();
    w.write_all(&b).unwrap();
    w.flush().unwrap();
}

/// The host's messages to the browser, read on a thread of their own.
fn from_host(mut out: ChildStdout) -> mpsc::Receiver<Value> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        loop {
            let mut len = [0u8; 4];
            if out.read_exact(&mut len).is_err() {
                return;
            }
            let mut b = vec![0u8; u32::from_ne_bytes(len) as usize];
            if out.read_exact(&mut b).is_err() {
                return;
            }
            if tx.send(serde_json::from_slice(&b).unwrap()).is_err() {
                return;
            }
        }
    });
    rx
}

/// CPU ticks and voluntary context switches of every thread of `pid`.
fn usage(pid: u32) -> (u64, u64) {
    let mut ticks = 0;
    let mut switches = 0;
    for t in std::fs::read_dir(format!("/proc/{pid}/task")).unwrap() {
        let dir = t.unwrap().path();
        let stat = std::fs::read_to_string(dir.join("stat")).unwrap_or_default();
        let rest = &stat[stat.rfind(')').map_or(0, |i| i + 1)..];
        let f: Vec<&str> = rest.split_whitespace().collect();
        // utime and stime: fields 14 and 15 of stat, 12 and 13 after ')'.
        ticks += f.get(11).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
        ticks += f.get(12).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
        let status = std::fs::read_to_string(dir.join("status")).unwrap_or_default();
        for line in status.lines() {
            if let Some(n) = line.strip_prefix("voluntary_ctxt_switches:") {
                switches += n.trim().parse::<u64>().unwrap_or(0);
            }
        }
    }
    (ticks, switches)
}

fn runtime_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("pap-host-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn start(runtime: &Path) -> (Child, ChildStdin, mpsc::Receiver<Value>) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_pikko-browser-host"))
        .env("XDG_RUNTIME_DIR", runtime)
        .env_remove("PIKKO_SOCKET")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let out = from_host(child.stdout.take().unwrap());
    native(&mut input, &json!({"type": "pap"}));
    (child, input, out)
}

fn read_helper(s: &mut impl Read) -> Value {
    let mut len = [0u8; 4];
    s.read_exact(&mut len).unwrap();
    let mut b = vec![0u8; u32::from_le_bytes(len) as usize];
    s.read_exact(&mut b).unwrap();
    serde_json::from_slice(&b).unwrap()
}

fn write_helper(s: &mut impl Write, v: &Value) {
    let b = serde_json::to_vec(v).unwrap();
    s.write_all(&(b.len() as u32).to_le_bytes()).unwrap();
    s.write_all(&b).unwrap();
}

#[test]
fn host_idle_uses_no_cpu() {
    let runtime = runtime_dir("idle");
    let (mut child, mut input, out) = start(&runtime);
    // Settled, nobody reading: the host must sleep, not look.
    std::thread::sleep(Duration::from_millis(500));
    let before = usage(child.id());
    std::thread::sleep(Duration::from_secs(2));
    let after = usage(child.id());
    assert!(
        after.0 - before.0 <= 1,
        "CPU ticks while idle: {before:?} -> {after:?}"
    );
    assert!(
        after.1 - before.1 <= 3,
        "wake-ups while idle: {before:?} -> {after:?}"
    );

    // The helper starts reading: the host connects at once.
    let socket = runtime.join("pikko/pap/browser.sock");
    std::fs::create_dir_all(socket.parent().unwrap()).unwrap();
    let listener = UnixListener::bind(&socket).unwrap();
    let began = Instant::now();
    let (mut helper, _) = listener.accept().unwrap();
    assert!(began.elapsed() < Duration::from_secs(2));
    helper
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();

    // Helper to browser: checked, passed on.
    let observe = json!({"type": "observe", "sites": ["https://mail.example.com"]});
    write_helper(&mut helper, &observe);
    assert_eq!(out.recv_timeout(Duration::from_secs(5)).unwrap(), observe);
    // Browser to helper: a message out of shape is dropped; a good one goes.
    native(
        &mut input,
        &json!({"type": "doc", "doc": 1, "window": 2, "url": "https://mail.example.com/", "front": true, "zoom": 1.0, "scale": 1.0, "site": "x"}),
    );
    let doc = json!({"type": "doc", "doc": 1, "window": 2, "url": "https://mail.example.com/", "front": true, "zoom": 1.0, "scale": 1.0});
    native(&mut input, &doc);
    assert_eq!(read_helper(&mut helper), doc);

    // The helper stops reading: the browser is told to stop.
    drop(helper);
    drop(listener);
    std::fs::remove_file(&socket).unwrap();
    assert_eq!(
        out.recv_timeout(Duration::from_secs(5)).unwrap(),
        json!({"type": "stop"})
    );
    // And it waits again without using the CPU.
    std::thread::sleep(Duration::from_millis(300));
    let before = usage(child.id());
    std::thread::sleep(Duration::from_secs(1));
    let after = usage(child.id());
    assert!(
        after.1 - before.1 <= 3,
        "wake-ups while idle again: {before:?} -> {after:?}"
    );

    // The browser closes its port: the host ends.
    drop(input);
    let by = Instant::now() + Duration::from_secs(5);
    loop {
        if let Some(status) = child.try_wait().unwrap() {
            assert!(status.success());
            break;
        }
        assert!(Instant::now() < by, "the host didn't end with the browser");
        std::thread::sleep(Duration::from_millis(20));
    }
    let _ = std::fs::remove_dir_all(&runtime);
}

#[test]
fn an_oversized_message_from_the_browser_ends_the_host() {
    let runtime = runtime_dir("big");
    let (mut child, mut input, _out) = start(&runtime);
    let too_long = (pap_page::browser::MAX_FROM_BROWSER_BYTES + 1) as u32;
    input.write_all(&too_long.to_ne_bytes()).unwrap();
    input.flush().unwrap();
    let by = Instant::now() + Duration::from_secs(5);
    while child.try_wait().unwrap().is_none() {
        assert!(Instant::now() < by, "the host kept going");
        std::thread::sleep(Duration::from_millis(20));
    }
}
