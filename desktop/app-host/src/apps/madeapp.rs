//! The made-app window's backend: a thin wrapper that puts
//! `pikko_madeapp::MadeAppModule` behind `AppBackend`.
//!
//! One process runs one made app (`pikko-app made <id>`). Its page is the
//! app's own `index.html`, served from `versions/<n>/` at
//! `pikko://app/made/<id>/<n>/index.html` with the host's tags added, under the
//! same CSP as every app (`connect-src 'none'`). The page's only way out is the
//! four capability calls; a banner goes to the shell's notification server
//! under the app's own name.

use std::path::PathBuf;
use std::rc::Rc;

use async_trait::async_trait;
use gtk4::glib;
use pikko_app_bridge::AppCall;
use pikko_apps_common::notify;
use pikko_genapp::Store;
use pikko_madeapp::{Done, MadeAppModule};
use pikko_web_host::scheme::Dynamic;
use serde_json::Value;

use crate::backend::{AppBackend, AppCtx};

/// `$XDG_DATA_HOME/pikko/apps` (else `~/.local/share/pikko/apps`): where the
/// assistant keeps the apps it made.
pub fn store() -> Store {
    let root: PathBuf = glib::user_data_dir().join("pikko/apps");
    Store::new(root)
}

/// Whether `id` is an app in the store (`pikko-app made <id>` checks this first).
pub fn exists(id: &str) -> bool {
    MadeAppModule::new(store()).bind(id).is_ok()
}

pub struct MadeApp {
    module: Rc<MadeAppModule>,
}

impl MadeApp {
    pub fn open(id: &str) -> Result<MadeApp, String> {
        let module = MadeAppModule::new(store())
            .bind(id)
            .map_err(|e| e.to_string())?;
        Ok(MadeApp {
            module: Rc::new(module),
        })
    }
}

#[async_trait(?Send)]
impl AppBackend for MadeApp {
    async fn handle(&self, call: AppCall, _ctx: &AppCtx) -> Result<Value, String> {
        match self.module.handle(call)? {
            Done::Reply(v) => Ok(v),
            Done::Banner { app, text } => {
                notify::banner(&app, &text).await?;
                Ok(Value::Null)
            }
        }
    }

    fn dynamic(&self) -> Option<Dynamic> {
        let module = self.module.clone();
        Some(Rc::new(move |key: &str| {
            module
                .content(key)
                .map(|(bytes, mime)| (glib::Bytes::from_owned(bytes), mime.to_owned()))
        }))
    }

    fn start_page(&self) -> Option<String> {
        self.module.start_page()
    }

    fn window_title(&self) -> Option<String> {
        self.module.name()
    }
}
