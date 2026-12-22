//! The Music backend: puts `pikko_music::MusicModule` behind `AppBackend`.
//!
//! The engine, the queue, MPRIS and `org.pikkoos.Music1` live in the module, in this process:
//! playback goes on while the window is hidden (only the web view is released) and ends when
//! the window closes and the process with it. `MusicPlayMix` calls the engine directly; the
//! page never goes through agentd, and Music has no `Invoker`. Local files in `~/Music` only:
//! no streaming, no account, and nothing here reaches the network.

use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::Arc;

use async_trait::async_trait;
use gtk4::glib;
use pikko_app_bridge::{AppCall, MixName, Repeat};
use pikko_music::MusicModule;
use pikko_music_core::engine::Sink;
use pikko_music_core::{Mix, Repeat as QueueRepeat};
use pikko_web_host::scheme::Dynamic;
use serde_json::Value;
use tokio::runtime::{Builder, Runtime};

use crate::backend::{AppBackend, AppCtx};

const FAILED: &str = "Music couldn't start.";
const INTERRUPTED: &str = "The work was interrupted.";
const NOT_ALLOWED: &str = "This app can't do that.";

pub struct MusicApp {
    module: Arc<MusicModule>,
    runtime: Runtime,
}

fn mix_of(m: MixName) -> Mix {
    match m {
        MixName::RecentlyAdded => Mix::RecentlyAdded,
        MixName::OnRepeat => Mix::OnRepeat,
        MixName::Focus => Mix::Focus,
        MixName::Evening => Mix::Evening,
        MixName::Workout => Mix::Workout,
        MixName::Tamil => Mix::Tamil,
        MixName::Hindi => Mix::Hindi,
    }
}

fn repeat_of(r: Repeat) -> QueueRepeat {
    match r {
        Repeat::Off => QueueRepeat::Off,
        Repeat::All => QueueRepeat::All,
        Repeat::One => QueueRepeat::One,
    }
}

impl MusicApp {
    pub fn new() -> Result<MusicApp, String> {
        let home = glib::home_dir();
        let cache = match std::env::var("XDG_CACHE_HOME") {
            Ok(p) if Path::new(&p).is_absolute() => PathBuf::from(p),
            _ => home.join(".cache"),
        };
        // a silent clocked sink only where the rig asks for it
        let sink = if std::env::var("PIKKO_MUSIC_SINK").as_deref() == Ok("fake") {
            Sink::Fake
        } else {
            Sink::Auto
        };
        let module = Arc::new(MusicModule::new(
            home.join("Music"),
            &cache.join("pikko/music/index.db"),
            sink,
        )?);
        // MPRIS and Music1; without them (name taken, no session bus) the window still plays
        let _ = module.serve_bus();
        // resumes after a restart: only new and changed files are read
        module.start_scan();
        let runtime = Builder::new_multi_thread()
            .worker_threads(1)
            .thread_name("pikko-music")
            .enable_all()
            .build()
            .map_err(|_| FAILED.to_owned())?;
        Ok(MusicApp { module, runtime })
    }

    async fn blocking<T: Send + 'static>(
        &self,
        f: impl FnOnce(Arc<MusicModule>) -> T + Send + 'static,
    ) -> Result<T, String> {
        let module = self.module.clone();
        self.runtime
            .spawn_blocking(move || f(module))
            .await
            .map_err(|_| INTERRUPTED.to_owned())
    }
}

#[async_trait(?Send)]
impl AppBackend for MusicApp {
    async fn handle(&self, call: AppCall, _ctx: &AppCtx) -> Result<Value, String> {
        match call {
            AppCall::MusicMixes => self.blocking(|m| m.mixes()).await,
            AppCall::MusicPlayMix { mix } => {
                self.blocking(move |m| m.play_mix(mix_of(mix))).await?
            }
            AppCall::MusicSearch { query } => self.blocking(move |m| m.search(&query)).await?,
            AppCall::MusicPlay { track } => self.blocking(move |m| m.play(track)).await?,
            AppCall::MusicPause => self.blocking(|m| m.pause()).await,
            AppCall::MusicResume => self.blocking(|m| m.resume()).await,
            AppCall::MusicNext => self.blocking(|m| m.next()).await,
            AppCall::MusicPrevious => self.blocking(|m| m.previous()).await,
            AppCall::MusicSeek { seconds } => self.blocking(move |m| m.seek(seconds)).await,
            AppCall::MusicVolume { percent } => self.blocking(move |m| m.volume(percent)).await,
            AppCall::MusicQueue => self.blocking(|m| m.queue()).await,
            AppCall::MusicShuffle { on } => self.blocking(move |m| m.shuffle(on)).await,
            AppCall::MusicRepeat { mode } => {
                self.blocking(move |m| m.repeat(repeat_of(mode))).await
            }
            AppCall::MusicRescan => {
                self.module.start_scan();
                Ok(self.module.scan_status())
            }
            _ => Err(NOT_ALLOWED.to_owned()),
        }
    }

    /// `music/art/<id>`: the song's embedded picture as a JPEG of at most 512 px.
    fn dynamic(&self) -> Option<Dynamic> {
        let module = self.module.clone();
        Some(Rc::new(move |key: &str| {
            let id = key.strip_prefix("music/art/")?;
            if id.is_empty() || id.len() > 18 || !id.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            let bytes = module.art_bytes(id.parse().ok()?)?;
            Some((
                glib::Bytes::from_owned((*bytes).clone()),
                "image/jpeg".to_owned(),
            ))
        }))
    }
}
