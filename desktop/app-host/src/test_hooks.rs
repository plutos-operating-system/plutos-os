//! Test hooks (`--features test-hooks` only, never packaged):
//! `org.pikkoos.AppTest1` at `/org/pikkoos/AppTest1` on the app's D-Bus name.
//!
//! `State() -> s` is JSON and defines every field the later tasks assert;
//! later tasks fill fields and add none:
//! `windows` (one object per window: `id`, `title`, `visible`, `has_view`,
//! `place`, `targets`, `tokens`, and `top`: what the window's own top shows
//! and where, null without one, see `Top::state`), `decorated` (whether GTK
//! draws the edge of any window: only one with its own top),
//! `web_process_pids`, `hidden`, `refused_loads`,
//! `bridge_errors`, and Settings': `page` (the page last asked for, or null),
//! `secret_len` (the length of what the native secret dialog last returned,
//! or null) and `event_counts` (`{"<event>" | "<event>:<tag>": n}`).
//! `CallAs(app, envelope) -> s` runs an envelope through
//! the same path as the page's, as `app` (a framework app's route, or the
//! old path's decode, permissions and handler), on the first window; the
//! reply is the Reply's JSON. `Events(since: t) -> s` is a
//! JSON array `[{seq, event, tag}]` of what the host has emitted to its
//! pages after `since` (a ring of 500; names and tags only, never payloads).
//! `OpenSecretDialog(title: s)` opens the native secret dialog above the
//! first window and returns at once; what is typed is measured, never kept.

use std::cell::Cell;
use std::collections::HashMap;
use std::fs;
use std::rc::Rc;

use gtk4::prelude::*;
use gtk4::{gio, glib};
use pikko_web_host::stats;
use serde_json::{Value, json};

use crate::cli;
use crate::secret_dialog;
use crate::window::{AppEnv, handle_message};

pub const PATH: &str = "/org/pikkoos/AppTest1";
pub const INTERFACE: &str = "org.pikkoos.AppTest1";

const XML: &str = r#"<node>
  <interface name="org.pikkoos.AppTest1">
    <method name="State"><arg name="json" type="s" direction="out"/></method>
    <method name="CallAs">
      <arg name="app" type="s" direction="in"/>
      <arg name="envelope" type="s" direction="in"/>
      <arg name="reply" type="s" direction="out"/>
    </method>
    <method name="Events">
      <arg name="since" type="t" direction="in"/>
      <arg name="events" type="s" direction="out"/>
    </method>
    <method name="OpenSecretDialog">
      <arg name="title" type="s" direction="in"/>
    </method>
  </interface>
</node>"#;

pub fn register(
    env: &Rc<AppEnv>,
    conn: &gio::DBusConnection,
) -> Result<gio::RegistrationId, glib::Error> {
    let node = gio::DBusNodeInfo::for_xml(XML)?;
    let iface = node
        .lookup_interface(INTERFACE)
        .expect("the interface is in XML");
    let env = env.clone();
    // What the secret dialog last returned, by length only.
    let secret_len: Rc<Cell<Option<usize>>> = Rc::new(Cell::new(None));
    conn.register_object(PATH, &iface)
        .method_call(move |_, _, _, _, method, params, invocation| match method {
            "State" => {
                let json = state(&env, secret_len.get()).to_string();
                invocation.return_value(Some(&(json,).to_variant()));
            }
            "CallAs" => call_as(&env, &params, invocation),
            "Events" => {
                let since = params.get::<(u64,)>().map(|(s,)| s).unwrap_or(0);
                let list: Vec<Value> = env
                    .events
                    .since(since)
                    .into_iter()
                    .map(|e| json!({ "seq": e.seq, "event": e.event, "tag": e.tag }))
                    .collect();
                let json = Value::Array(list).to_string();
                invocation.return_value(Some(&(json,).to_variant()));
            }
            "OpenSecretDialog" => open_secret_dialog(&env, &secret_len, &params, invocation),
            _ => invocation.return_dbus_error(
                "org.freedesktop.DBus.Error.UnknownMethod",
                &format!("no method {method}"),
            ),
        })
        .build()
}

fn state(env: &AppEnv, secret_len: Option<usize>) -> Value {
    let s = stats::snapshot();
    let windows: Vec<Value> = env
        .windows
        .borrow()
        .iter()
        .map(|w| {
            json!({
                "id": w.id,
                "title": w.window.title().map(|t| t.to_string()).unwrap_or_default(),
                "visible": w.window.is_mapped(),
                "has_view": w.has_view(),
                "place": w.launch.place.map(|p| p.name()),
                "targets": w.launch.targets.len(),
                "tokens": w.tokens.borrow().len(),
                "top": w.top.as_ref().map(|t| t.state(&w.window)),
            })
        })
        .collect();
    let decorated = env.windows.borrow().iter().any(|w| w.window.is_decorated());
    json!({
        "windows": windows,
        "decorated": decorated,
        "web_process_pids": web_process_pids(),
        "hidden": env.hidden.get(),
        "refused_loads": s.refused_loads,
        "bridge_errors": s.bridge_errors,
        "page": env.settings_page.get(),
        "secret_len": secret_len,
        "event_counts": env.events.counts(),
    })
}

fn open_secret_dialog(
    env: &Rc<AppEnv>,
    secret_len: &Rc<Cell<Option<usize>>>,
    params: &glib::Variant,
    invocation: gio::DBusMethodInvocation,
) {
    let Some((title,)) = params.get::<(String,)>() else {
        invocation.return_dbus_error(
            "org.freedesktop.DBus.Error.InvalidArgs",
            "OpenSecretDialog takes (title)",
        );
        return;
    };
    let Some(win) = env.windows.borrow().first().cloned() else {
        invocation.return_dbus_error("org.pikkoos.AppTest1.Error.NoWindow", "no window is open");
        return;
    };
    secret_len.set(None);
    invocation.return_value(None);
    let parent: gtk4::Window = win.window.clone().upcast();
    let secret_len = secret_len.clone();
    glib::MainContext::default().spawn_local(async move {
        if let Some(secret) = secret_dialog::ask(&parent, &title, "Secret").await {
            secret_len.set(Some(secret.expose().len()));
        }
    });
}

fn call_as(env: &Rc<AppEnv>, params: &glib::Variant, invocation: gio::DBusMethodInvocation) {
    let Some((app, envelope)) = params.get::<(String, String)>() else {
        invocation.return_dbus_error(
            "org.freedesktop.DBus.Error.InvalidArgs",
            "CallAs takes (app, envelope)",
        );
        return;
    };
    let Some(as_app) = cli::app_of(&app) else {
        invocation.return_dbus_error(
            "org.pikkoos.AppTest1.Error.UnknownApp",
            &format!("no app named {app:?}"),
        );
        return;
    };
    let Some(win) = env.windows.borrow().first().cloned() else {
        invocation.return_dbus_error("org.pikkoos.AppTest1.Error.NoWindow", "no window is open");
        return;
    };
    let env = env.clone();
    glib::MainContext::default().spawn_local(async move {
        let reply = handle_message(&env, &win, as_app, &envelope).await;
        let json = serde_json::to_string(&reply).unwrap_or_default();
        invocation.return_value(Some(&(json,).to_variant()));
    });
}

/// PIDs of the WebKitWebProcess processes descended from this one (its
/// comm is cut to 15 characters: "WebKitWebProces").
fn web_process_pids() -> Vec<u32> {
    let me = std::process::id();
    let mut parent: HashMap<u32, u32> = HashMap::new();
    let mut web = Vec::new();
    let Ok(dir) = fs::read_dir("/proc") else {
        return web;
    };
    for entry in dir.flatten() {
        let Some(pid) = entry
            .file_name()
            .to_str()
            .and_then(|s| s.parse::<u32>().ok())
        else {
            continue;
        };
        let Ok(stat) = fs::read_to_string(format!("/proc/{pid}/stat")) else {
            continue;
        };
        // "pid (comm) state ppid …"; comm may hold spaces and parentheses.
        let (Some(open), Some(close)) = (stat.find('('), stat.rfind(')')) else {
            continue;
        };
        let comm = &stat[open + 1..close];
        let mut fields = stat[close + 1..].split_whitespace();
        let (Some(state), Some(ppid)) = (
            fields.next(),
            fields.next().and_then(|s| s.parse::<u32>().ok()),
        ) else {
            continue;
        };
        parent.insert(pid, ppid);
        // A zombie (waiting to be reaped) is not a running process.
        if comm.starts_with("WebKitWebProces") && state != "Z" {
            web.push(pid);
        }
    }
    web.retain(|&pid| {
        let mut p = pid;
        for _ in 0..64 {
            match parent.get(&p) {
                Some(&pp) if pp == me => return true,
                Some(&pp) if pp > 1 => p = pp,
                _ => return false,
            }
        }
        false
    });
    web.sort_unstable();
    web
}
