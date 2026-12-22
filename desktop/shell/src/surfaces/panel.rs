//! Panels: web surfaces that open on demand over everything (the overlay
//! layer), on the screen where they were opened, and close on Esc, on a
//! click outside the panel (the page's click catcher) or on the key or
//! button that opened them. One is open at a time. Today: the control
//! centre (`pikko://shell/control/`), the notification history
//! (`pikko://shell/history/`, [`super::history`]), the command bar
//! (`pikko://shell/cmdbar/`, [`super::cmdbar`]) and the wallpaper picker
//! (`pikko://shell/wallpaper/`, opened by the desktop's Wallpaper icon) and
//! the overview (`pikko://shell/overview/`, [`super::overview`]) and the Apps
//! grid (`pikko://shell/appsgrid/`, [`super::appsgrid`]), whose views are
//! freed as soon as they close instead of after [`FREE_AFTER`].
//!
//! A closed panel is hidden, not destroyed: opened again within
//! [`FREE_AFTER`] it comes back at once, with its page as it was. After
//! that its web view is freed (`State().surfaces` reports `has_view:
//! false`) and the next open loads the page again. The command bar is
//! kept longer, from its first open ([`super::cmdbar::KEEP`]).
//!
//! The surface covers its screen's free area (between the menu bar and
//! the dock, which reserve theirs) and holds the keyboard exclusively while
//! open, so Esc and the arrows always reach it.

use std::time::Duration;

use gtk4::prelude::*;
use gtk4::{gdk, gio, glib};
use gtk4_layer_shell::{KeyboardMode, Layer};
use pikko_bridge::Surface;
use pikko_web_host::layer::{Edges, LayerSpec};

/// The layer-shell namespace of the control centre.
pub const NAMESPACE: &str = "pikko-control-centre";
/// The layer-shell namespace of the wallpaper picker.
pub const WALLPAPER_NAMESPACE: &str = "pikko-wallpaper-picker";

/// How long a closing panel stays up for its exit animation before it is
/// hidden: `--dur-fast` in ui/packages/app/src/tokens.css (120 ms) and a frame.
/// Change the two together; ui/tests/motion.spec.ts checks the CSS side.
pub const EXIT: Duration = Duration::from_millis(140);

/// How long a closed panel keeps its web view.
pub const FREE_AFTER: Duration = Duration::from_secs(60);

/// The surfaces that are panels (hidden on close, freed later).
pub const PANELS: [Surface; 7] = [
    Surface::ControlCentre,
    Surface::NotificationHistory,
    Surface::CommandBar,
    Surface::WallpaperPicker,
    Surface::Overview,
    Surface::AppsGrid,
    Surface::ScreenshotBar,
];

/// Whether `surface` is a panel (hidden on close, freed later).
pub fn is_panel(surface: Surface) -> bool {
    PANELS.contains(&surface)
}

/// Whether `surface`'s view is freed [`FREE_AFTER`] after it closes. The
/// command bar's is freed by the time from its first open instead.
pub fn frees_after_close(surface: Surface) -> bool {
    surface != Surface::CommandBar
}

/// Whether `surface`'s view is freed the moment it closes (the overview
/// and the Apps grid: 0 at rest).
pub fn frees_at_once(surface: Surface) -> bool {
    matches!(
        surface,
        Surface::Overview | Surface::AppsGrid | Surface::ScreenshotBar
    )
}

/// Where a panel sits: over the free area of `monitor` (the compositor's
/// choice, the screen in use, when `None`).
pub fn spec(surface: Surface, monitor: Option<&gdk::Monitor>) -> LayerSpec {
    let namespace = match surface {
        Surface::NotificationHistory => super::history::NAMESPACE,
        Surface::CommandBar => super::cmdbar::NAMESPACE,
        Surface::WallpaperPicker => WALLPAPER_NAMESPACE,
        Surface::Overview => super::overview::NAMESPACE,
        Surface::AppsGrid => super::appsgrid::NAMESPACE,
        Surface::ScreenshotBar => super::shotbar::NAMESPACE,
        _ => NAMESPACE,
    };
    // The overview covers the whole screen, under the menu bar and dock;
    // the other panels sit in the free area between them.
    let exclusive = if matches!(surface, Surface::Overview | Surface::ScreenshotBar) {
        -1
    } else {
        0
    };
    LayerSpec {
        layer: Layer::Overlay,
        anchors: Edges {
            top: true,
            bottom: true,
            left: true,
            right: true,
        },
        exclusive,
        keyboard: KeyboardMode::Exclusive,
        monitor: monitor.cloned(),
        namespace,
    }
}

const SCHEMA: &str = "org.pikkoos.shell";

/// Pikko's settings, when the installed schema has the control centre's
/// keys (an older one would abort the process on an unknown key).
pub fn settings() -> Option<gio::Settings> {
    let source = gio::SettingsSchemaSource::default()?;
    let schema = source.lookup(SCHEMA, true)?;
    ["focus", "night-light", "night-light-temperature"]
        .iter()
        .all(|k| schema.has_key(k))
        .then(|| gio::Settings::new(SCHEMA))
}

/// Pikko's settings, when the installed schema has the wallpaper keys.
pub fn wallpaper_settings() -> Option<gio::Settings> {
    let source = gio::SettingsSchemaSource::default()?;
    let schema = source.lookup(SCHEMA, true)?;
    ["wallpaper", "wallpaper-per-output"]
        .iter()
        .all(|k| schema.has_key(k))
        .then(|| gio::Settings::new(SCHEMA))
}

/// The panel's place on a screen.
pub fn size(monitor: Option<&gdk::Monitor>) -> (i32, i32) {
    monitor
        .map(|m| {
            let g = m.geometry();
            (g.width().max(1), g.height().max(1))
        })
        .unwrap_or((1440, 900))
}

/// What the host keeps for the panels between opens.
#[derive(Default)]
pub struct PanelHost {
    /// The timers that free hidden panels' views, one per panel.
    free_timers: Vec<(Surface, glib::SourceId)>,
    /// Panels whose time ran out while they were open: freed on close.
    expired: Vec<Surface>,
    /// Panels playing their exit: hidden when the timer fires.
    closing: Vec<(Surface, glib::SourceId)>,
}

impl PanelHost {
    /// Stops a pending free of `surface` (it opens again).
    pub fn cancel_free(&mut self, surface: Surface) {
        if let Some(t) = self.forget(surface) {
            t.remove();
        }
    }

    /// Frees `surface`'s view when `timer` fires (replacing a pending one).
    pub fn set_free(&mut self, surface: Surface, timer: glib::SourceId) {
        self.cancel_free(surface);
        self.free_timers.push((surface, timer));
    }

    /// Forgets `surface`'s timer without removing it (it has fired).
    pub fn forget(&mut self, surface: Surface) -> Option<glib::SourceId> {
        let i = self.free_timers.iter().position(|(s, _)| *s == surface)?;
        Some(self.free_timers.remove(i).1)
    }

    /// Whether `surface` is playing its exit.
    pub fn is_closing(&self, surface: Surface) -> bool {
        self.closing.iter().any(|(s, _)| *s == surface)
    }

    /// `surface` plays its exit until `timer` fires.
    pub fn set_closing(&mut self, surface: Surface, timer: glib::SourceId) {
        self.cancel_closing(surface);
        self.closing.push((surface, timer));
    }

    /// Forgets `surface`'s exit timer without removing it (it has fired).
    pub fn forget_closing(&mut self, surface: Surface) -> Option<glib::SourceId> {
        let i = self.closing.iter().position(|(s, _)| *s == surface)?;
        Some(self.closing.remove(i).1)
    }

    /// Stops `surface`'s exit (it opens again); whether one was playing.
    pub fn cancel_closing(&mut self, surface: Surface) -> bool {
        match self.forget_closing(surface) {
            Some(t) => {
                t.remove();
                true
            }
            None => false,
        }
    }

    /// `surface`'s time ran out while it was open: free it when it closes.
    pub fn set_expired(&mut self, surface: Surface) {
        if !self.expired.contains(&surface) {
            self.expired.push(surface);
        }
    }

    /// Whether `surface`'s time had run out (and forgets that it had).
    pub fn take_expired(&mut self, surface: Surface) -> bool {
        let had = self.expired.contains(&surface);
        self.expired.retain(|s| *s != surface);
        had
    }
}
