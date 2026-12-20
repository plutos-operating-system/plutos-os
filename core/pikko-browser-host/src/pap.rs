//! `pap` mode (Task 44c): the add-on's pages, as PAP trees, to the helper.
//!
//! The add-on opens a second native port for it and says `{"type":"pap"}`
//! first; `status` and `summarise` stay on the first port, as they are.
//! In this mode the host is a narrow pipe between the browser and
//! `pikko-input-helper`:
//!
//! - Nobody reads: it waits for the helper's socket
//!   (`$XDG_RUNTIME_DIR/pikko/pap/browser.sock`) to appear, without
//!   polling: it sleeps in `poll` on an inotify watch and the browser's
//!   pipe, so an idle host uses no CPU. Messages from the browser
//!   meanwhile are dropped.
//! - It connects and passes messages both ways. From the browser only a
//!   `FromBrowser` held to the page contract's types and limits
//!   (`pap_page::browser::decode_from_browser`), at most [`MAX_RATE`] a
//!   second (more are dropped: the helper sees the gap and asks for a
//!   snapshot); to the browser only a `ToBrowser`. Each goes on in its
//!   canonical form, so nothing a page adds passes.
//! - When the helper closes the socket (its session ended), it tells the
//!   browser `stop` and waits again.
//! - It ends when the browser closes its port. A message from the browser
//!   over its limit ends it too, and one from the helper over its limit
//!   ends that connection: neither stream can be trusted to be in step
//!   after it.
//!
//! The helper decides who may connect (the installed host, a child of the
//! browser that owns the windows) and what may be read; the host checks
//! only the shape, the size and the rate.

use std::ffi::CString;
use std::fs::File;
use std::io::{self, Read, Write};
use std::mem::ManuallyDrop;
use std::os::fd::{AsRawFd, FromRawFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::FileTypeExt;
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use pap_page::browser::{
    BROWSER_SOCKET, MAX_FROM_BROWSER_BYTES, MAX_TO_BROWSER_BYTES, ToBrowser, decode_from_browser,
    decode_to_browser, wire,
};
use serde_json::Value;

use crate::{HostError, read_frame, write_frame};

/// At most this many messages a second from the browser are passed on.
pub const MAX_RATE: usize = 512;

/// The helper's socket under `runtime` (`$XDG_RUNTIME_DIR`).
pub fn socket_in(runtime: &Path) -> PathBuf {
    runtime.join(BROWSER_SOCKET)
}

/// Whether the first message from the browser asks for `pap` mode.
pub fn asks_for_pap(raw: &[u8]) -> bool {
    serde_json::from_slice::<Value>(raw).is_ok_and(|v| v == serde_json::json!({ "type": "pap" }))
}

/// A file descriptor read and written without buffering and never closed
/// here (stdin and stdout are the process's).
struct Fd(ManuallyDrop<File>);

impl Fd {
    fn new(fd: RawFd) -> Fd {
        // SAFETY: the caller's fd stays open for the host's life and is
        // never closed through this handle (ManuallyDrop).
        Fd(ManuallyDrop::new(unsafe { File::from_raw_fd(fd) }))
    }

    fn raw(&self) -> RawFd {
        self.0.as_raw_fd()
    }
}

impl Read for Fd {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        (&*self.0).read(buf)
    }
}

impl Write for Fd {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        (&*self.0).write(buf)
    }

    fn flush(&mut self) -> io::Result<()> {
        (&*self.0).flush()
    }
}

/// Waits until one of `fds` can be read (or has hung up). Returns which.
/// It sleeps in the kernel: no timeout, no wake-ups of its own.
fn wait_readable(fds: &[RawFd]) -> io::Result<Vec<bool>> {
    let mut polls: Vec<libc::pollfd> = fds
        .iter()
        .map(|&fd| libc::pollfd {
            fd,
            events: libc::POLLIN,
            revents: 0,
        })
        .collect();
    loop {
        // SAFETY: `polls` is a valid array of `polls.len()` pollfds.
        // RED: switched off until the next commit.
        let n = unsafe { libc::poll(polls.as_mut_ptr(), polls.len() as libc::nfds_t, 10) };
        if n >= 0 {
            break;
        }
        let e = io::Error::last_os_error();
        if e.kind() != io::ErrorKind::Interrupted {
            return Err(e);
        }
    }
    Ok(polls
        .iter()
        .map(|p| p.revents & (libc::POLLIN | libc::POLLHUP | libc::POLLERR) != 0)
        .collect())
}

/// An inotify instance with at most one watch.
struct Watch {
    fd: File,
    wd: Option<i32>,
}

impl Watch {
    fn new() -> io::Result<Watch> {
        // SAFETY: plain syscall; the fd is owned by the File from here.
        let fd = unsafe { libc::inotify_init1(libc::IN_CLOEXEC | libc::IN_NONBLOCK) };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: a fresh fd nobody else owns.
        Ok(Watch {
            fd: unsafe { File::from_raw_fd(fd) },
            wd: None,
        })
    }

    /// Watches `dir` alone for anything that may bring the socket: a file
    /// made or moved in, the folder itself gone or moved.
    fn watch(&mut self, dir: &Path) -> io::Result<()> {
        self.unwatch();
        let c = CString::new(dir.as_os_str().as_bytes()).map_err(io::Error::other)?;
        let mask = libc::IN_CREATE
            | libc::IN_MOVED_TO
            | libc::IN_ATTRIB
            | libc::IN_DELETE_SELF
            | libc::IN_MOVE_SELF;
        // SAFETY: a valid fd and a NUL-terminated path.
        let wd = unsafe { libc::inotify_add_watch(self.fd.as_raw_fd(), c.as_ptr(), mask) };
        if wd < 0 {
            return Err(io::Error::last_os_error());
        }
        self.wd = Some(wd);
        Ok(())
    }

    fn unwatch(&mut self) {
        if let Some(wd) = self.wd.take() {
            // SAFETY: a watch of this instance (it may be gone already).
            unsafe { libc::inotify_rm_watch(self.fd.as_raw_fd(), wd) };
        }
    }

    /// Reads every event waiting (what they say doesn't matter: the folder
    /// is looked at again).
    fn drain(&mut self) {
        let mut buf = [0u8; 4096];
        while matches!((&self.fd).read(&mut buf), Ok(n) if n > 0) {}
    }
}

/// The nearest folder of `path`'s that exists (to watch for the rest of it
/// to be made).
fn nearest_dir(path: &Path) -> PathBuf {
    let mut at = path.parent();
    while let Some(dir) = at {
        if dir.is_dir() {
            return dir.to_path_buf();
        }
        at = dir.parent();
    }
    PathBuf::from("/")
}

fn is_socket(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.file_type().is_socket())
}

/// What a wait ended with.
#[derive(Debug, PartialEq, Eq)]
enum Waited {
    /// The socket is there (or, after `changed_only`, something changed).
    Ready,
    /// The browser closed its port.
    BrowserGone,
}

/// Waits for the socket to appear, or with `changed_only` for anything to
/// change where it would be (after a socket that took no connection).
/// Messages from the browser meanwhile are read and dropped: nobody reads.
fn wait_for(
    watch: &mut Watch,
    browser: &mut Fd,
    socket: &Path,
    mut changed_only: bool,
) -> io::Result<Waited> {
    loop {
        // The watch first, then the look: nothing made in between is missed.
        watch.watch(&nearest_dir(socket))?;
        if !changed_only && is_socket(socket) {
            return Ok(Waited::Ready);
        }
        let ready = wait_readable(&[watch.fd.as_raw_fd(), browser.raw()])?;
        if ready[1] {
            match read_frame(browser, MAX_FROM_BROWSER_BYTES) {
                Ok(_) => {}
                Err(HostError::Eof) => return Ok(Waited::BrowserGone),
                Err(HostError::TooBig) => {
                    return Err(io::Error::other("a message from the browser is too long"));
                }
                Err(HostError::Io(e)) => return Err(e),
            }
        }
        if ready[0] {
            watch.drain();
            if changed_only {
                changed_only = false;
                // Something changed: look again (with the shortcut).
                if is_socket(socket) {
                    return Ok(Waited::Ready);
                }
            }
        }
    }
}

/// The browser's messages in the last second.
struct Rate(std::collections::VecDeque<Instant>);

impl Rate {
    fn take(&mut self, now: Instant) -> bool {
        while self
            .0
            .front()
            .is_some_and(|t| now.saturating_duration_since(*t) >= Duration::from_secs(1))
        {
            self.0.pop_front();
        }
        if self.0.len() >= MAX_RATE {
            return false;
        }
        self.0.push_back(now);
        true
    }
}

/// Reads one message from the helper: a 4-byte little-endian length, then
/// that much. `TooBig` when it is over `max` (nothing is read past the
/// length).
fn read_helper(r: &mut impl Read, max: usize) -> Result<Vec<u8>, HostError> {
    let mut len = [0u8; 4];
    match r.read(&mut len[..1]) {
        Ok(0) => return Err(HostError::Eof),
        Ok(_) => {}
        Err(e) => return Err(e.into()),
    }
    r.read_exact(&mut len[1..])?;
    let len = u32::from_le_bytes(len) as usize;
    if len > max {
        return Err(HostError::TooBig);
    }
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf)?;
    Ok(buf)
}

/// Why a connection to the helper ended.
#[derive(Debug, PartialEq, Eq)]
enum Ended {
    BrowserGone,
    HelperGone,
}

/// Passes messages between the browser and the helper until either goes.
fn relay(browser: &mut Fd, out: &mut Fd, helper: &mut UnixStream) -> io::Result<Ended> {
    let mut rate = Rate(std::collections::VecDeque::new());
    loop {
        let ready = wait_readable(&[browser.raw(), helper.as_raw_fd()])?;
        if ready[0] {
            let raw = match read_frame(browser, MAX_FROM_BROWSER_BYTES) {
                Ok(raw) => raw,
                Err(HostError::Eof) => return Ok(Ended::BrowserGone),
                Err(HostError::TooBig) => {
                    return Err(io::Error::other("a message from the browser is too long"));
                }
                Err(HostError::Io(e)) => return Err(e),
            };
            // A message out of shape, or one too many this second, is dropped.
            if rate.take(Instant::now())
                && let Ok(msg) = decode_from_browser(&raw)
                && let Ok(bytes) = wire(&msg)
                && helper.write_all(&bytes).is_err()
            {
                return Ok(Ended::HelperGone);
            }
        }
        if ready[1] {
            let raw = match read_helper(helper, MAX_TO_BROWSER_BYTES) {
                Ok(raw) => raw,
                // Closed, broken or too long: that connection is over.
                Err(_) => return Ok(Ended::HelperGone),
            };
            let Ok(msg) = decode_to_browser(&raw) else {
                continue;
            };
            let Ok(v) = serde_json::to_value(&msg) else {
                continue;
            };
            if write_frame(out, &v).is_err() {
                return Ok(Ended::BrowserGone);
            }
        }
    }
}

/// Serves `pap` mode on `input` and `output` (the browser's pipe, after its
/// first message) until the browser closes it; `socket` is where the
/// helper's socket appears while it reads.
pub fn serve(input: RawFd, output: RawFd, socket: &Path) -> io::Result<()> {
    let mut browser = Fd::new(input);
    let mut out = Fd::new(output);
    let mut watch = Watch::new()?;
    let mut changed_only = false;
    loop {
        match wait_for(&mut watch, &mut browser, socket, changed_only)? {
            Waited::BrowserGone => return Ok(()),
            Waited::Ready => {}
        }
        watch.unwatch();
        let mut helper = match UnixStream::connect(socket) {
            Ok(s) => s,
            // Left from a helper that went: wait for the next change.
            Err(_) => {
                changed_only = true;
                continue;
            }
        };
        changed_only = false;
        match relay(&mut browser, &mut out, &mut helper)? {
            Ended::BrowserGone => return Ok(()),
            Ended::HelperGone => {
                drop(helper);
                let stop = serde_json::to_value(ToBrowser::Stop).map_err(io::Error::other)?;
                if write_frame(&mut out, &stop).is_err() {
                    return Ok(());
                }
                // The helper removes its socket when it stops reading; one
                // left behind takes no connection, and waits for a change.
                changed_only = is_socket(socket);
            }
        }
    }
}
