//! An AccessKit app on libwayland's backend (wayland-client's `system`
//! feature): a window with one button that counts its presses. On that
//! backend, events for the adapter's queue don't wake its thread, so the
//! app's loop calls `PapAdapter::after_read` after each read of its socket
//! (src/wayland.rs, "Reading the socket"). `read` below is that place.
//!
//!     cargo run -p pap-accesskit --features libwayland --example libwayland
//!
//! It needs a Plutos desktop, and runs until its window is closed.

#[cfg(not(target_os = "linux"))]
fn main() {
    eprintln!("libwayland: this needs a Wayland desktop (Linux)");
    std::process::exit(2);
}

#[cfg(target_os = "linux")]
fn main() {
    if let Err(e) = linux::run() {
        eprintln!("libwayland: {e}");
        std::process::exit(1);
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use std::error::Error;
    use std::fs::File;
    use std::io::{self, Read, Write};
    use std::os::fd::{AsFd, AsRawFd, BorrowedFd, FromRawFd, OwnedFd};
    use std::os::unix::net::UnixStream;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicU64, Ordering};

    use accesskit::{
        Action, ActionHandler, ActionRequest, ActivationHandler, Node, NodeId, Role, TreeId,
        TreeInfo, TreeUpdate,
    };
    use pap_accesskit::PapAdapter;
    use wayland_client::globals::{GlobalListContents, registry_queue_init};
    use wayland_client::protocol::wl_buffer::WlBuffer;
    use wayland_client::protocol::wl_compositor::WlCompositor;
    use wayland_client::protocol::wl_registry::{self, WlRegistry};
    use wayland_client::protocol::wl_shm::{self, WlShm};
    use wayland_client::protocol::wl_shm_pool::WlShmPool;
    use wayland_client::protocol::wl_surface::WlSurface;
    use wayland_client::{Connection, Dispatch, EventQueue, QueueHandle, delegate_noop};
    use wayland_protocols::xdg::shell::client::xdg_surface::{self, XdgSurface};
    use wayland_protocols::xdg::shell::client::xdg_toplevel::{self, XdgToplevel};
    use wayland_protocols::xdg::shell::client::xdg_wm_base::{self, XdgWmBase};

    const WIDTH: i32 = 200;
    const HEIGHT: i32 = 150;
    const WINDOW: NodeId = NodeId(0);
    const BUTTON: NodeId = NodeId(1);

    /// The app: how often its button was pressed.
    #[derive(Clone, Default)]
    struct App(Arc<AtomicU64>);

    impl App {
        fn tree(&self) -> TreeUpdate {
            let mut button = Node::new(Role::Button);
            button.set_author_id("count");
            button.set_label(format!("Pressed {} times", self.0.load(Ordering::Relaxed)));
            button.add_action(Action::Click);
            let mut window = Node::new(Role::Window);
            window.set_label("On libwayland");
            window.set_children(vec![BUTTON]);
            TreeUpdate {
                nodes: vec![(WINDOW, window), (BUTTON, button)],
                tree: Some(TreeInfo::new(WINDOW)),
                tree_id: TreeId::ROOT,
                focus: BUTTON,
            }
        }
    }

    impl ActivationHandler for App {
        fn request_initial_tree(&mut self) -> Option<TreeUpdate> {
            Some(self.tree())
        }
    }

    impl ActionHandler for App {
        fn do_action(&mut self, request: ActionRequest) {
            if request.action == Action::Click && request.target_node == BUTTON {
                let n = self.0.fetch_add(1, Ordering::Relaxed) + 1;
                println!("pressed {n}");
            }
        }
    }

    #[derive(Default)]
    struct Win {
        configure: Option<u32>,
        closed: bool,
    }

    impl Dispatch<WlRegistry, GlobalListContents> for Win {
        fn event(
            _: &mut Self,
            _: &WlRegistry,
            _: wl_registry::Event,
            _: &GlobalListContents,
            _: &Connection,
            _: &QueueHandle<Self>,
        ) {
        }
    }

    delegate_noop!(Win: ignore WlCompositor);
    delegate_noop!(Win: ignore WlSurface);
    delegate_noop!(Win: ignore WlShm);
    delegate_noop!(Win: ignore WlShmPool);
    delegate_noop!(Win: ignore WlBuffer);

    impl Dispatch<XdgWmBase, ()> for Win {
        fn event(
            _: &mut Self,
            wm: &XdgWmBase,
            event: xdg_wm_base::Event,
            _: &(),
            _: &Connection,
            _: &QueueHandle<Self>,
        ) {
            if let xdg_wm_base::Event::Ping { serial } = event {
                wm.pong(serial);
            }
        }
    }

    impl Dispatch<XdgSurface, ()> for Win {
        fn event(
            win: &mut Self,
            _: &XdgSurface,
            event: xdg_surface::Event,
            _: &(),
            _: &Connection,
            _: &QueueHandle<Self>,
        ) {
            if let xdg_surface::Event::Configure { serial } = event {
                win.configure = Some(serial);
            }
        }
    }

    impl Dispatch<XdgToplevel, ()> for Win {
        fn event(
            win: &mut Self,
            _: &XdgToplevel,
            event: xdg_toplevel::Event,
            _: &(),
            _: &Connection,
            _: &QueueHandle<Self>,
        ) {
            if let xdg_toplevel::Event::Close = event {
                win.closed = true;
            }
        }
    }

    /// A WIDTH x HEIGHT light grey buffer.
    fn buffer(shm: &WlShm, qh: &QueueHandle<Win>) -> io::Result<WlBuffer> {
        // SAFETY: the name is NUL-terminated; the result is checked below.
        let fd = unsafe { libc::memfd_create(c"libwayland-example".as_ptr(), libc::MFD_CLOEXEC) };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: a fresh descriptor nothing else owns.
        let mut f = File::from(unsafe { OwnedFd::from_raw_fd(fd) });
        let len = WIDTH * HEIGHT * 4;
        f.write_all(&vec![0xF0; len as usize])?;
        let pool = shm.create_pool(f.as_fd(), len, qh, ());
        let format = wl_shm::Format::Xrgb8888;
        let buf = pool.create_buffer(0, WIDTH, HEIGHT, WIDTH * 4, format, qh, ());
        pool.destroy();
        Ok(buf)
    }

    /// Waits until the compositor or `other` has something to say.
    fn wait(socket: BorrowedFd<'_>, other: BorrowedFd<'_>) -> io::Result<bool> {
        let mut fds = [socket, other].map(|fd| libc::pollfd {
            fd: fd.as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        });
        // SAFETY: two open descriptors, for as long as the call lasts.
        if unsafe { libc::poll(fds.as_mut_ptr(), 2, -1) } < 0 {
            let e = io::Error::last_os_error();
            return if e.kind() == io::ErrorKind::Interrupted {
                Ok(false)
            } else {
                Err(e)
            };
        }
        Ok(fds[0].revents != 0)
    }

    /// One turn of the loop: sends what waits, sleeps until the socket or
    /// `other` has something, and reads the socket.
    fn read(
        queue: &mut EventQueue<Win>,
        win: &mut Win,
        adapter: &PapAdapter,
        other: BorrowedFd<'_>,
    ) -> Result<(), Box<dyn Error>> {
        queue.flush()?;
        if let Some(guard) = queue.prepare_read() {
            if wait(guard.connection_fd(), other)? {
                guard.read()?;
                // What was read may be for the adapter's queue. On this
                // backend nothing else tells its thread.
                adapter.after_read();
            }
        } else {
            // Another reader left events for this queue; the adapter's may
            // have come with them.
            adapter.after_read();
        }
        queue.dispatch_pending(win)?;
        Ok(())
    }

    pub fn run() -> Result<(), Box<dyn Error>> {
        let conn = Connection::connect_to_env()?;
        let (globals, mut queue) = registry_queue_init::<Win>(&conn)?;
        let qh = queue.handle();
        let compositor: WlCompositor = globals.bind(&qh, 4..=4, ())?;
        let shm: WlShm = globals.bind(&qh, 1..=1, ())?;
        let wm: XdgWmBase = globals.bind(&qh, 1..=1, ())?;
        let surface = compositor.create_surface(&qh, ());
        let xdg = wm.get_xdg_surface(&surface, &qh, ());
        let top = xdg.get_toplevel(&qh, ());
        top.set_app_id("org.plutos.PapLibwayland".to_string());
        top.set_title("On libwayland".to_string());

        // The surface has its role: the adapter can make its scene.
        let app = App::default();
        let mut adapter = PapAdapter::new(surface.clone(), &conn, app.clone(), app.clone());
        if !adapter.is_live() {
            return Err("this compositor offers no plutos_agent_provider_v1".into());
        }
        // The adapter's thread asks for a turn by waking the loop's `wait`.
        let (mut turns, asks) = UnixStream::pair()?;
        turns.set_nonblocking(true)?;
        asks.set_nonblocking(true)?;
        adapter.set_needs_app(move || {
            // Full means a turn is asked for already.
            let _ = (&asks).write(&[1]);
        });

        surface.commit();
        let buf = buffer(&shm, &qh)?;
        let mut win = Win::default();
        while !win.closed {
            read(&mut queue, &mut win, &adapter, turns.as_fd())?;
            let configured = win.configure.take();
            if let Some(serial) = configured {
                xdg.ack_configure(serial);
                surface.attach(Some(&buf), 0, 0);
            }
            let asked = turns.read(&mut [0; 64]).is_ok();
            if configured.is_some() || asked {
                // The tree first (and what the reader asked, done), then the
                // commit that carries it.
                adapter.update_if_active(|| app.tree());
                surface.damage_buffer(0, 0, WIDTH, HEIGHT);
                surface.commit();
            }
        }
        Ok(())
    }
}
