//! The Photos backend: puts `pikko_photos::PhotosModule` behind `AppBackend`.
//!
//! The library, the scan, the thumbnails and the edits live in the module and run off the
//! window's thread (a background scan thread at low priority, and a small tokio runtime for
//! the calls). Only moving a photo to the Bin happens here, through GIO, because it is the
//! desktop's own Bin that Files restores from. A page never sees a path: photos are index ids,
//! and every id is resolved to a file under `~/Pictures` again before it is read or moved.
//! Nothing leaves the device: no call here reaches agentd or the network.

use std::cell::{Cell, OnceCell};
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::Arc;

use async_trait::async_trait;
use gtk4::gio::{self, prelude::*};
use gtk4::glib;
use pikko_app_bridge::{AppCall, PhotoEdits, PhotoGroupBy};
use pikko_photos::PhotosModule;
use pikko_photos_core::GroupBy;
use pikko_photos_core::edits::{CropPct, EditStack, default_data_dir};
use pikko_web_host::scheme::Dynamic;
use serde_json::{Value, json};
use tokio::runtime::Runtime;

use crate::backend::{AppBackend, AppCtx};

const FAILED: &str = "Photos couldn't start.";
const INTERRUPTED: &str = "The work was interrupted.";
const NOT_ALLOWED: &str = "This app can't do that.";
/// The offline places file from the pikko-desktop package.
const PLACES_FILE: &str = "/usr/share/pikko/places/places.bin";

pub struct PhotosApp {
    module: Arc<PhotosModule>,
    runtime: OnceCell<Runtime>,
    /// Counts edit previews so the page loads each new picture.
    preview_n: Cell<u32>,
}

impl PhotosApp {
    pub fn new() -> Result<PhotosApp, String> {
        let home = glib::home_dir();
        let data = default_data_dir().ok_or_else(|| FAILED.to_owned())?;
        let cache = match std::env::var("XDG_CACHE_HOME") {
            Ok(p) if Path::new(&p).is_absolute() => PathBuf::from(p),
            _ => home.join(".cache"),
        };
        let module = PhotosModule::new(
            home.join("Pictures"),
            &data,
            cache.join("pikko/photos/thumbs"),
            Path::new(PLACES_FILE),
        )?;
        // resumes after a restart: only new and changed files are looked at
        module.start_scan();
        Ok(PhotosApp {
            module,
            runtime: OnceCell::new(),
            preview_n: Cell::new(0),
        })
    }

    fn rt(&self) -> Result<&Runtime, String> {
        if self.runtime.get().is_none() {
            let rt = tokio::runtime::Builder::new_multi_thread()
                .worker_threads(1)
                .thread_name("pikko-photos")
                .enable_all()
                .build()
                .map_err(|_| FAILED.to_owned())?;
            let _ = self.runtime.set(rt);
        }
        self.runtime.get().ok_or_else(|| FAILED.to_owned())
    }

    async fn blocking<T: Send + 'static>(
        &self,
        f: impl FnOnce(Arc<PhotosModule>) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let module = self.module.clone();
        self.rt()?
            .spawn_blocking(move || f(module))
            .await
            .unwrap_or_else(|_| Err(INTERRUPTED.to_owned()))
    }

    /// Moves the photo to the Bin. It is the person acting in their own app and the Bin can
    /// restore it, so there is no approval; and it never removes anything for good.
    async fn delete(&self, id: i64) -> Result<Value, String> {
        let module = self.module.clone();
        let path = self.blocking(move |m| m.path_of(id)).await?;
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        match gio::File::for_path(&path)
            .trash_future(glib::Priority::DEFAULT)
            .await
        {
            Ok(()) => {}
            Err(e) if e.matches(gio::IOErrorEnum::NotSupported) => {
                return Err(
                    "This photo is on a place that has no Bin, so Photos leaves it where it is."
                        .into(),
                );
            }
            Err(_) => return Err("That photo couldn't be moved to the Bin.".into()),
        }
        module.forget(id);
        Ok(json!({ "name": name, "undo": "bin" }))
    }
}

/// The edits as the module takes them (the wire carries hundredths of a percent).
fn stack_of(e: &PhotoEdits) -> EditStack {
    EditStack {
        rotate_quarters: e.rotate_quarters % 4,
        crop: e.crop.map(|c| CropPct {
            x: f32::from(c.x) / 100.0,
            y: f32::from(c.y) / 100.0,
            w: f32::from(c.w) / 100.0,
            h: f32::from(c.h) / 100.0,
        }),
        brightness: e.brightness,
        contrast: e.contrast,
        saturation: e.saturation,
        auto: e.auto,
    }
}

#[async_trait(?Send)]
impl AppBackend for PhotosApp {
    async fn handle(&self, call: AppCall, _ctx: &AppCtx) -> Result<Value, String> {
        match call {
            AppCall::PhotosGroups { by } => {
                let by = match by {
                    PhotoGroupBy::Place => GroupBy::Place,
                    PhotoGroupBy::Month => GroupBy::Month,
                };
                self.blocking(move |m| m.groups(by)).await
            }
            AppCall::PhotosList {
                group,
                offset,
                limit,
            } => self.blocking(move |m| m.list(&group, offset, limit)).await,
            AppCall::PhotosOpen { id } => self.blocking(move |m| m.open(id)).await,
            AppCall::PhotosEditPreview { id, edits } => {
                let n = self.preview_n.get().wrapping_add(1);
                self.preview_n.set(n);
                let stack = stack_of(&edits);
                self.blocking(move |m| m.edit_preview(id, &stack, n)).await
            }
            AppCall::PhotosEditSave { id, edits } => {
                let stack = stack_of(&edits);
                self.blocking(move |m| m.edit_save(id, &stack)).await
            }
            AppCall::PhotosDelete { id } => self.delete(id).await,
            AppCall::PhotosRescan => {
                self.module.start_scan();
                Ok(self.module.scan_status())
            }
            AppCall::PhotosScanCancel => {
                self.module.cancel_scan();
                Ok(self.module.scan_status())
            }
            _ => Err(NOT_ALLOWED.to_owned()),
        }
    }

    /// `photos/thumb/<id>`, `photos/view/<id>` and `photos/preview/<id>`, served as JPEG.
    fn dynamic(&self) -> Option<Dynamic> {
        let module = self.module.clone();
        Some(Rc::new(move |key: &str| {
            let rest = key.strip_prefix("photos/")?;
            let (kind, id) = rest.split_once('/')?;
            if id.is_empty() || id.len() > 18 || !id.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            let id: i64 = id.parse().ok()?;
            let bytes: Vec<u8> = match kind {
                "thumb" => module.thumb_bytes(id)?,
                "view" => (*module.view_bytes(id)?).clone(),
                "preview" => (*module.preview_bytes(id)?).clone(),
                _ => return None,
            };
            Some((glib::Bytes::from_owned(bytes), "image/jpeg".to_owned()))
        }))
    }
}
