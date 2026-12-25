//! `apps.update`: always asks, says what the new version may do that the old
//! one may not, and says when nothing changed.

use std::sync::{Arc, Mutex};

use pikko_agent::appsrc_runner::AppSourceRunner;
use pikko_agent::executor::Submit;
use pikko_agent::tool::{Outcome, Registry, ToolCall};
use pikko_agent::tools::apps_install::register;
use pikko_agent::undo::FallbackUndo;
use pikko_agent::{Executor, Policy, Tier};
use pikko_appsrc::{AppRef, InstallPlan, Level, PermissionLine, Progress, SourceError};
use serde_json::json;

#[derive(Default)]
struct Fake {
    gains: Vec<PermissionLine>,
    plan_fails: Option<SourceError>,
    update_fails: Option<SourceError>,
    updated: Mutex<Vec<String>>,
}

impl AppSourceRunner for Fake {
    fn plan(&self, _: &AppRef) -> Result<InstallPlan, SourceError> {
        unreachable!()
    }
    fn install(&self, _: &AppRef, _: &mut dyn FnMut(Progress)) -> Result<(), SourceError> {
        unreachable!()
    }
    fn uninstall(&self, _: &AppRef) -> Result<(), SourceError> {
        unreachable!()
    }
    fn plan_update(&self, a: &AppRef) -> Result<InstallPlan, SourceError> {
        match &self.plan_fails {
            Some(e) => Err(e.clone()),
            None => Ok(InstallPlan {
                app: a.clone(),
                name: "Paint box".into(),
                download_size: 12_000_000,
                installed_size: 40_000_000,
                permissions: self.gains.clone(),
                answers: vec![],
                needs_snapd: false,
                steps: vec![],
            }),
        }
    }
    fn update(&self, a: &AppRef, _: &mut dyn FnMut(Progress)) -> Result<(), SourceError> {
        self.updated.lock().unwrap().push(a.id.clone());
        self.update_fails.clone().map_or(Ok(()), Err)
    }
}

struct Rig {
    fake: Arc<Fake>,
    ex: Executor,
    _tmp: tempfile::TempDir,
}

fn rig(fake: Fake, policy: Policy) -> Rig {
    let tmp = tempfile::tempdir().unwrap();
    let fake = Arc::new(fake);
    let mut reg = Registry::new();
    register(&mut reg, fake.clone());
    let undo = FallbackUndo::new(tmp.path().join("staging"));
    let ex = Executor::new(policy, reg, Box::new(undo));
    Rig {
        fake,
        ex,
        _tmp: tmp,
    }
}

async fn ask(r: &Rig, id: &str) -> Submit {
    let call = ToolCall {
        tool: "apps.update".into(),
        args: json!({"source": "flatpak", "id": id}),
    };
    r.ex.submit(call, false).await
}

#[tokio::test]
async fn an_update_asks_and_names_what_is_new() {
    let line = |words: &str, level| PermissionLine {
        words: words.into(),
        level,
    };
    let r = rig(
        Fake {
            gains: vec![
                line("Can use the internet", Level::Info),
                line("Can see all your files", Level::Strong),
            ],
            ..Fake::default()
        },
        Policy::defaults(),
    );
    let Submit::NeedsApproval { id, plan } = ask(&r, "org.example.One").await else {
        panic!("it must ask");
    };
    assert_eq!(plan.summary, "Update Paint box. This can't be undone.");
    assert_eq!(plan.approve_label.as_deref(), Some("Update Paint box"));
    assert_eq!(
        plan.details,
        [
            "From: Flathub",
            "Download: 12 MB",
            "New: Can see all your files",
            "New: Can use the internet",
        ]
    );
    assert!(
        r.fake.updated.lock().unwrap().is_empty(),
        "nothing before a yes"
    );
    let (outcome, change) = r.ex.approve(id).await.unwrap();
    assert!(matches!(outcome, Outcome::Done { message, .. } if message == "Updated Paint box."));
    assert_eq!(change, None);
    assert_eq!(*r.fake.updated.lock().unwrap(), ["org.example.One"]);
}

#[tokio::test]
async fn it_asks_even_when_told_to_just_do_it() {
    let mut p = Policy::defaults();
    p.set("apps.update", Tier::JustDoesIt).unwrap();
    let r = rig(Fake::default(), p);
    let Submit::NeedsApproval { plan, .. } = ask(&r, "org.example.One").await else {
        panic!("it must ask");
    };
    assert_eq!(
        plan.details.last().unwrap(),
        "It can do the same things as before"
    );
}

#[tokio::test]
async fn failures_say_nothing_was_changed() {
    let current = Fake {
        plan_fails: Some(SourceError::UpToDate),
        ..Fake::default()
    };
    match ask(&rig(current, Policy::defaults()), "org.example.One").await {
        Submit::Refused(m) => assert_eq!(m, "That app is already up to date."),
        other => panic!("{other:?}"),
    }
    match ask(&rig(Fake::default(), Policy::defaults()), "../../etc").await {
        Submit::Refused(m) => assert_eq!(m, "I can't find that app."),
        other => panic!("{other:?}"),
    }
    let r = rig(
        Fake {
            update_fails: Some(SourceError::Interrupted),
            ..Fake::default()
        },
        Policy::defaults(),
    );
    let Submit::NeedsApproval { id, .. } = ask(&r, "org.example.One").await else {
        panic!("it must ask");
    };
    let (outcome, _) = r.ex.approve(id).await.unwrap();
    assert!(matches!(outcome, Outcome::Refused { message }
        if message == "The download stopped, so nothing was changed. Please try again."));
}
