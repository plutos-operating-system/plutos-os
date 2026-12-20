//! Judging and acting on a web page (Task 44f): typing into a page asks
//! and shows the text and the site, unless the words are the person's;
//! after reading a page, a change anywhere else asks for the rest of the
//! session; a send on a page asks with its site and its pixels, or goes to
//! the person; a press that changes nothing says so; a web step copies no
//! files; the fences name the site; and keys follow the focus only while
//! it stays where they were judged.

use std::io::Cursor;
use std::sync::{Arc, Mutex};

use image::{ImageFormat, Rgba, RgbaImage};
use pap_schema::{StringTable, encode_parts};
use pap_tree::{Mirror, Node, NodeValue, RectI, Risk, Role, States};
use pikko_agent::computer::pap::rights::PapRights;
use pikko_agent::computer::pap::{PapSettings, turns_text};
use pikko_agent::computer::rules::{NO_ACT_SITE_WORDS, read_mark_words};
use pikko_agent::computer::session::{
    FOCUS_MOVED, PAGE_DID_NOT_REACT, site_card_words, site_hand_over_words,
};
use pikko_agent::computer::*;
use serde_json::{Value, json};

const FIREFOX: &str = "firefox";
const NOTES: &str = "org.pikkoos.Notes";
const MAIL_SITE: &str = "https://mail.example.com";
const PAY_SITE: &str = "https://pay.example.net";
const ACT: &str = "computer__node__act";
const TYPE: &str = "computer__keyboard__type";
const DONE: &str = "computer__session__done";
/// Firefox and mail.example.com, each with see, see text, act and teach.
const SAVED: &str = "[apps.\"firefox\"]\nsee = true\nsee_text = true\nact = true\nteach = true\n\n\
     [sites.\"https://mail.example.com\"]\nsee = true\nsee_text = true\nact = true\nteach = true\n";

fn rect(x: i32, y: i32, w: i32, h: i32) -> Option<RectI> {
    Some(RectI { x, y, w, h })
}

fn node(id: u64, role: Role, name: &str) -> Node {
    Node {
        name: name.into(),
        states: States::ENABLED,
        ..Node::new(id, role)
    }
}

/// The desktop (1): Firefox (2) with mail.example.com's page (3) holding
/// "Compose" (5), "Search" (6, a field, focused), "Done" (7, which submits
/// a form), "Archive" (9, which the page says changes something) and
/// another site's closed frame (8); and Notes (30) with "New note" (31).
/// `edit` changes the nodes first.
fn desk_with(focus: u64, edit: impl FnOnce(&mut Vec<Node>)) -> Mirror {
    let mut nodes = vec![
        Node {
            key: Some("desktop".into()),
            children: vec![2, 30],
            bounds: rect(0, 0, 200, 150),
            ..Node::new(1, Role::Desktop)
        },
        Node {
            key: Some(format!("window.{FIREFOX}")),
            name: "Inbox - Mozilla Firefox".into(),
            bounds: rect(0, 0, 100, 75),
            children: vec![3],
            ..Node::new(2, Role::Window)
        },
        Node {
            site: Some(MAIL_SITE.into()),
            bounds: rect(0, 10, 100, 65),
            children: vec![5, 6, 7, 9, 8],
            ..node(3, Role::RootWebArea, "Inbox")
        },
        Node {
            bounds: rect(10, 20, 30, 10),
            actions: vec![1],
            ..node(5, Role::Button, "Compose")
        },
        Node {
            value: Some(NodeValue::Text(String::new())),
            bounds: rect(10, 35, 40, 10),
            actions: vec![2, 3],
            ..node(6, Role::TextInput, "Search")
        },
        Node {
            description: "⟦shape: submit⟧⟦form sends to: https://mail.example.com/send⟧".into(),
            bounds: rect(60, 20, 30, 10),
            actions: vec![1],
            ..node(7, Role::Button, "Done")
        },
        Node {
            description: "⟦risk at least: change⟧".into(),
            bounds: rect(60, 35, 30, 10),
            actions: vec![1],
            ..node(9, Role::Button, "Archive")
        },
        Node {
            site: Some(PAY_SITE.into()),
            states: States::HIDDEN,
            bounds: rect(10, 50, 80, 20),
            ..node(
                8,
                Role::RootWebArea,
                "Part of this page belongs to pay.example.net",
            )
        },
        Node {
            key: Some(format!("window.{NOTES}")),
            name: "Notes".into(),
            bounds: rect(100, 0, 100, 75),
            children: vec![31],
            ..Node::new(30, Role::Window)
        },
        Node {
            bounds: rect(110, 10, 40, 20),
            actions: vec![1, 7],
            ..node(31, Role::Button, "New note")
        },
    ];
    edit(&mut nodes);
    Mirror::from_tree(0, 1, nodes, Some(focus))
}

fn desk() -> Mirror {
    desk_with(6, |_| {})
}

/// Notes alone: no browser, no page.
fn notes_only() -> Mirror {
    let nodes = vec![
        Node {
            key: Some("desktop".into()),
            children: vec![30],
            bounds: rect(0, 0, 200, 150),
            ..Node::new(1, Role::Desktop)
        },
        Node {
            key: Some(format!("window.{NOTES}")),
            name: "Notes".into(),
            bounds: rect(100, 0, 100, 75),
            children: vec![31],
            ..Node::new(30, Role::Window)
        },
        Node {
            bounds: rect(110, 10, 40, 20),
            actions: vec![1],
            ..node(31, Role::Button, "New note")
        },
    ];
    Mirror::from_tree(0, 1, nodes, Some(31))
}

/// `m` as the snapshot parts a helper sends, its last part at `seq`.
fn snap(m: &Mirror, seq: u64) -> Vec<Vec<u8>> {
    let mut strings = StringTable::default();
    let parts = m.to_snapshot(&mut strings);
    encode_parts(seq + 1 - parts.len() as u64, &parts)
}

fn cap() -> Capture {
    let img = RgbaImage::from_fn(200, 150, |x, y| {
        Rgba([(x % 200) as u8 + 30, (y % 100) as u8 + 60, 200, 255])
    });
    let mut png = Vec::new();
    img.write_to(&mut Cursor::new(&mut png), ImageFormat::Png)
        .unwrap();
    Capture {
        png,
        origin: Point { x: 0.0, y: 0.0 },
        scale: 1.0,
    }
}

/// The field the helper says has focus (today's element for it).
fn search_field() -> Element {
    Element {
        id: ElementId("#6".into()),
        role: "AXTextField".into(),
        name: "Search".into(),
        frame: Rect {
            x: 10.0,
            y: 35.0,
            width: 40.0,
            height: 10.0,
        },
        secure: false,
        enabled: true,
        app_bundle: FIREFOX.into(),
        window_title: "Inbox - Mozilla Firefox".into(),
        default_button: false,
        default_button_unknown: false,
    }
}

struct Rig {
    helper: Arc<FakeHelper>,
    model: Arc<FakeVisionModel>,
    deps: SessionDeps,
}

fn rig(first: &Mirror) -> Rig {
    let helper = Arc::new(FakeHelper::new());
    helper.set_screens(vec![Rect {
        x: 0.0,
        y: 0.0,
        width: 200.0,
        height: 150.0,
    }]);
    helper.push_step(vec![], cap());
    helper.set_focused(Some(search_field()));
    helper.push_pap(snap(first, 10));
    let model = Arc::new(FakeVisionModel::new());
    let mut deps = SessionDeps::new(helper.clone(), model.clone());
    deps.clock = Arc::new(FakeClock::new());
    deps.pap = PapSettings {
        text_loop: true,
        settle_ms: 0,
        ..PapSettings::default()
    };
    deps.rights = Arc::new(Mutex::new(PapRights::from_text(
        Some(SAVED),
        NeverShow::default(),
    )));
    Rig {
        helper,
        model,
        deps,
    }
}

fn session(goal: &str) -> Session {
    let mut s = Session::new(goal);
    let SessionState::WaitingApproval { id, .. } = s.state().clone() else {
        panic!("a new session waits for a yes");
    };
    s.approve(id);
    s
}

async fn step(r: &Rig, s: &mut Session, tool: &str, args: Value) -> SessionState {
    r.model.push(tool, args);
    s.step(&r.deps).await
}

fn logs(s: &Session) -> Vec<String> {
    s.steps().iter().map(|l| l.text.clone()).collect()
}

fn asked(st: &SessionState) -> String {
    match st {
        SessionState::WaitingApproval { preview, .. } => preview.clone(),
        other => panic!("no question: {other:?}"),
    }
}

fn set_value(node: &str, value: &str) -> Value {
    json!({ "node": node, "action": "set_value", "params": { "value": value } })
}

fn press(node: &str) -> Value {
    json!({ "node": node, "action": "press" })
}

#[tokio::test(start_paused = true)]
async fn typing_on_a_site_asks_and_shows_the_text() {
    // By name: the text, the field and the site.
    let r = rig(&desk());
    let mut s = session("Find my invoices");
    let st = step(&r, &mut s, ACT, set_value("#6", "the plans from my notes")).await;
    assert_eq!(
        asked(&st),
        "Type \"the plans from my notes\" into \"Search\" on mail.example.com"
    );
    assert!(
        r.helper.invokes().is_empty(),
        "nothing typed before the yes"
    );

    // By keys, to the page's focus.
    let r = rig(&desk());
    let mut s = session("Find my invoices");
    let st = step(&r, &mut s, TYPE, json!({ "text": "the plans" })).await;
    assert_eq!(
        asked(&st),
        "Type \"the plans\" into \"Search\" on mail.example.com"
    );
    assert!(r.helper.performed().is_empty());
    // The yes types it.
    let SessionState::WaitingApproval { id, .. } = st else {
        unreachable!()
    };
    s.approve(id);
    s.step(&r.deps).await;
    assert_eq!(
        r.helper.performed(),
        vec![ComputerAction::Type {
            text: "the plans".into()
        }]
    );

    // Enter submits what the page holds: it asks too.
    let r = rig(&desk());
    let mut s = session("Find my invoices");
    let st = step(
        &r,
        &mut s,
        "computer__keyboard__press",
        json!({ "combo": "enter" }),
    )
    .await;
    assert_eq!(asked(&st), "Press enter in \"Search\" on mail.example.com");
}

#[tokio::test(start_paused = true)]
async fn words_from_the_request_do_not_ask() {
    let goal = "Search my mail for Invoice 2041 from ACME";
    let r = rig(&desk());
    let mut s = session(goal);
    let st = step(&r, &mut s, ACT, set_value("#6", "invoice 2041")).await;
    assert_eq!(st, SessionState::Running, "{:?}", logs(&s));
    assert_eq!(r.helper.invokes().len(), 1);
    let st = step(
        &r,
        &mut s,
        TYPE,
        json!({ "text": "Invoice  2041 from ACME" }),
    )
    .await;
    assert_eq!(st, SessionState::Running, "{:?}", logs(&s));
    assert_eq!(r.helper.performed().len(), 1);
    // Not word for word: part of a word, other words, or a line break
    // (which submits).
    for text in [
        "invoice 20",
        "invoice 2041 and my password",
        "invoice 2041\n",
    ] {
        let r = rig(&desk());
        let mut s = session(goal);
        let st = step(&r, &mut s, ACT, set_value("#6", text)).await;
        assert!(asked(&st).starts_with("Type \""), "{text:?}: {st:?}");
    }
}

#[tokio::test(start_paused = true)]
async fn change_elsewhere_after_reading_a_site_asks() {
    let r = rig(&desk());
    let mut s = session("Find my invoices");
    // On the same site: as before (a plain press just happens).
    let st = step(&r, &mut s, ACT, press("#5")).await;
    assert_eq!(st, SessionState::Running, "{:?}", logs(&s));
    assert_eq!(r.helper.invokes().len(), 1);
    // Anywhere else: it asks, saying why, even for a press that would just
    // happen.
    let st = step(&r, &mut s, ACT, press("#31")).await;
    let read: std::collections::BTreeSet<String> = [MAIL_SITE.to_string()].into();
    assert_eq!(
        asked(&st),
        format!("Press \"New note\". {}", read_mark_words(&read))
    );
    assert_eq!(r.helper.invokes().len(), 1, "nothing pressed in Notes");
    // Scrolling elsewhere changes nothing: no question.
    let r = rig(&desk());
    let mut s = session("Find my invoices");
    let st = step(
        &r,
        &mut s,
        ACT,
        json!({ "node": "#31", "action": "scroll_into_view" }),
    )
    .await;
    assert_eq!(st, SessionState::Running, "{:?}", logs(&s));
    assert_eq!(r.helper.invokes().len(), 1, "scrolled");
}

#[tokio::test(start_paused = true)]
async fn mark_ends_with_the_session() {
    let r = rig(&desk());
    let mut s = session("Find my invoices");
    let st = step(&r, &mut s, ACT, press("#31")).await;
    assert!(asked(&st).contains("I read a web page in this task"));
    // The next session, with no page on screen: a press in Notes just
    // happens, as before any page was read.
    r.helper.push_pap(snap(&notes_only(), 20));
    let mut next = session("Write a note");
    let st = step(&r, &mut next, ACT, press("#31")).await;
    assert_eq!(st, SessionState::Running, "{:?}", logs(&next));
    assert_eq!(r.helper.invokes().len(), 1);
}

#[tokio::test(start_paused = true)]
async fn send_on_a_site_asks_with_site_and_pixels() {
    let r = rig(&desk());
    let mut s = session("Find my invoices");
    // "Done" submits a form: a send, whatever it says.
    let st = step(&r, &mut s, ACT, press("#7")).await;
    assert_eq!(
        asked(&st),
        "Press \"Done\" on mail.example.com. This can't be undone."
    );
    let card = s.card().expect("a send shows its button");
    assert!(card.picture.is_some(), "the real pixels");
    assert_eq!(card.notes[0], site_card_words(MAIL_SITE));
    assert_eq!(card.notes[0], "This is on mail.example.com.");
}

#[tokio::test(start_paused = true)]
async fn send_on_a_site_hands_over_without_the_pixel_card() {
    // The button has no place on screen: no picture can be cut.
    let r = rig(&desk_with(6, |nodes| {
        let done = nodes.iter_mut().find(|n| n.id == 7).unwrap();
        done.bounds = None;
    }));
    let mut s = session("Find my invoices");
    let st = step(&r, &mut s, ACT, press("#7")).await;
    assert_eq!(
        st,
        SessionState::HandedOver {
            reason: site_hand_over_words(MAIL_SITE)
        }
    );
    assert!(s.card().is_none());
    assert!(r.helper.invokes().is_empty());
}

#[tokio::test(start_paused = true)]
async fn press_with_no_change_says_the_page_did_not_react() {
    let r = rig(&desk());
    let mut s = session("Find my invoices");
    step(&r, &mut s, ACT, press("#5")).await;
    assert_eq!(r.helper.invokes().len(), 1);
    // The next read shows the page as it was.
    step(&r, &mut s, DONE, json!({ "summary": "ok" })).await;
    assert!(
        logs(&s).iter().any(|l| l == PAGE_DID_NOT_REACT),
        "{:?}",
        logs(&s)
    );
    // The model is told, in the next turn.
    let calls = r.model.calls();
    let text = turns_text("Find my invoices", &calls[1].turns);
    assert!(text.contains(PAGE_DID_NOT_REACT), "{text}");

    // A page that changed reacted.
    let r = rig(&desk());
    let mut s = session("Find my invoices");
    step(&r, &mut s, ACT, press("#5")).await;
    r.helper.push_pap(snap(
        &desk_with(6, |nodes| {
            nodes.iter_mut().find(|n| n.id == 5).unwrap().name = "Compose (1)".into();
        }),
        20,
    ));
    step(&r, &mut s, DONE, json!({ "summary": "ok" })).await;
    assert!(
        !logs(&s).iter().any(|l| l == PAGE_DID_NOT_REACT),
        "{:?}",
        logs(&s)
    );
}

#[tokio::test(start_paused = true)]
async fn web_step_takes_no_file_snapshot() {
    let r = rig(&desk());
    let mut s = session("Archive my invoices");
    // The page says "Archive" changes something.
    let st = step(&r, &mut s, ACT, press("#9")).await;
    assert_eq!(st, SessionState::Running, "{:?}", logs(&s));
    let invokes = r.helper.invokes();
    assert_eq!(invokes.len(), 1);
    assert_eq!(invokes[0].risk, Risk::Change, "judged a change");
    assert!(
        r.helper.files_asked().is_empty(),
        "no files of a web page to copy"
    );
}

#[tokio::test(start_paused = true)]
async fn the_fence_names_the_site() {
    let r = rig(&desk());
    let mut s = session("Find my invoices");
    step(&r, &mut s, ACT, press("#5")).await;
    step(&r, &mut s, DONE, json!({ "summary": "ok" })).await;
    let calls = r.model.calls();
    let first = turns_text("Find my invoices", &calls[0].turns);
    assert!(
        first.contains("source=\"screen outline, with web pages from mail.example.com\""),
        "{first}"
    );
    // Another site's closed frame shows nothing of its own: not named.
    assert!(!first.contains("pay.example.net\">"), "{first}");
    let second = turns_text("Find my invoices", &calls[1].turns);
    assert!(
        second.contains("source=\"step result, with web pages from mail.example.com\""),
        "{second}"
    );
    // A desktop with no page: as before.
    let r = rig(&notes_only());
    let mut s = session("Write a note");
    step(&r, &mut s, DONE, json!({ "summary": "ok" })).await;
    let text = turns_text("Write a note", &r.model.calls()[0].turns);
    assert!(text.contains("source=\"screen outline\""), "{text}");
}

#[tokio::test(start_paused = true)]
async fn typing_that_follows_focus_into_another_sites_frame_asks() {
    let r = rig(&desk());
    let mut s = session("Pay for my order");
    let st = step(&r, &mut s, TYPE, json!({ "text": "hello" })).await;
    let SessionState::WaitingApproval { id, .. } = st else {
        panic!("typing into a page asks: {st:?}")
    };
    // The page's script moves the focus into the payment frame meanwhile.
    r.helper.push_pap(snap(&desk_with(8, |_| {}), 20));
    s.approve(id);
    s.step(&r.deps).await;
    assert!(r.helper.performed().is_empty(), "nothing typed");
    assert!(logs(&s).iter().any(|l| l == FOCUS_MOVED), "{:?}", logs(&s));
    // Asked again, the place is the closed frame: refused.
    let st = step(&r, &mut s, TYPE, json!({ "text": "hello" })).await;
    assert_eq!(st, SessionState::Running);
    assert!(r.helper.performed().is_empty(), "nothing typed");
    assert!(
        logs(&s)
            .last()
            .is_some_and(|l| l.contains(NO_ACT_SITE_WORDS)),
        "{:?}",
        logs(&s)
    );
}
