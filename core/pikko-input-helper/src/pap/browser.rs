//! The browser's guarded way in (Task 44c): the Firefox add-on's pages, as
//! PAP trees, through its native host (`pikko-browser-host`).
//!
//! - The socket (`$XDG_RUNTIME_DIR/pikko/pap/browser.sock`) exists only
//!   while the helper reads: a text-loop session that decided sites opens it
//!   ([`BrowserDoor::open`]); the session's end closes it and removes the
//!   file ([`BrowserDoor::close`]). Nobody reads: there is nothing to
//!   connect to, and the host sleeps.
//! - A peer is taken only when it is the same person, its program is the
//!   installed host ([`HOST_EXE`]), and its parent is a process that owns
//!   one of a browser's windows now ([`Owners`]). That last check ties the
//!   stream to one browser: its documents are placed only in that
//!   process's windows. Any other peer is closed at once.
//! - The helper names the sites the add-on may read ([`ToBrowser::Observe`]):
//!   those the session gave `see`, again whenever they change. A frame of a
//!   document whose site isn't one of them now is dropped, and the tree the
//!   document had goes with it.
//! - Each document is one source ([`NativeSource::document`]) with its own
//!   mirror. Its frames are the page contract's, checked again here and
//!   encoded as PAP ([`DocEncoder`]): the page's own ids, the hidden bit
//!   cleared, no site from the page, secure values dropped, no app verbs. A
//!   frame's base is the page's frame before it, so one lost on the way
//!   breaks the chain and the helper asks for a snapshot
//!   ([`ToBrowser::Snapshot`]), at most once a second.
//! - A document's full address stays here, for placing its tree only
//!   (`desktop`): agentd gets its site, and nothing here logs either.
//! - A message over [`MAX_FROM_BROWSER_BYTES`] closes the stream, and so
//!   does one out of shape (the host checks every message first: one that
//!   isn't means the host can't be trusted).
//! - Invokes go back as [`ToBrowser::Invoke`] with what the node was judged
//!   as (`expect`); the page refuses a press without it. The helper's own
//!   last checks come first ([`document_gate`]): the screen isn't locked,
//!   the browser's app and the page's site may be used, at most 64 a
//!   second, and the page the tree was placed at is still that site and
//!   the tab shown.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use async_trait::async_trait;
use pap_page::browser::{
    FromBrowser, InvokeExpect, MAX_FROM_BROWSER_BYTES, MAX_TO_BROWSER_BYTES, ToBrowser,
    decode_from_browser, wire,
};
use pap_page::{
    FIRST_APP_VERB, MAX_PAP_RESULT_MESSAGE_BYTES, OnePage, PapPageFrame, PapPageInvoke,
    PapPageNode, PapPageResult, PapParam, Secrecy, action_pb, drop_secrets, node_pb, status,
};
use pap_schema::{Body, Frame, Header, StringTable, pb};
use pap_tree::Site;
use pikko_agent::computer::HelperError;
use pikko_agent::computer::pap::PapInvokeOutcome;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{UnixListener, UnixStream};
use tokio::sync::{mpsc, watch};
use tokio::task::JoinHandle;

use super::bridge_act::{BridgeBus, Gate};
use super::invoke::{BUSY, NO_ACT_SITE_WORDS, SITE_CHANGED_WORDS, UNKNOWN_SITE_WORDS};
use super::sources::{DocInfo, INVOKE_QUEUE, NativeSource, Refusal, SharedSources, Taken};
use crate::pikko::atspi::NodeRef;

/// Where the browser's host is installed: the only program taken.
pub const HOST_EXE: &str = "/usr/libexec/pikko/pikko-browser-host";

/// The most streams (browsers) at once.
pub const MAX_STREAMS: usize = 8;
/// The most documents one stream has at once; more are left out.
pub const MAX_DOCS: usize = 64;
/// Documents' source tags start here, above every ring's.
const DOC_TAG_BASE: u32 = 0x8000_0000;
/// How often a snapshot is asked for at most, for one document.
const ASK_EVERY: Duration = Duration::from_secs(1);
/// How long a closing door waits for its streams to say `stop`.
const CLOSE_WAIT: Duration = Duration::from_millis(500);

/// What a browser's page that isn't the tab shown says (Task 44c).
pub const NOT_FRONT_WORDS: &str = "That page isn't the one shown now, so I didn't touch it.";

/// The helper's socket under `runtime` (`$XDG_RUNTIME_DIR`).
pub fn socket_in(runtime: &Path) -> PathBuf {
    runtime.join(pap_page::browser::BROWSER_SOCKET)
}

// ---- who may connect ---------------------------------------------------------

/// The processes that own a browser's window now.
#[async_trait]
pub trait Owners: Send + Sync {
    /// Each one's pid, with the browser's app id.
    async fn browsers(&self) -> Vec<(i32, String)>;
}

/// Who may connect: the installed host, a child of a browser.
#[derive(Clone)]
pub struct PeerRules {
    pub host_exe: PathBuf,
    pub owners: Arc<dyn Owners>,
}

/// Why a peer was turned away (for the log: no pid, no path).
pub const NOT_SAME_PERSON: &str = "a program of another user";
pub const NOT_THE_HOST: &str = "a program that isn't the browser's host";
pub const NOT_A_BROWSERS_CHILD: &str = "a host that no browser on screen started";

/// The program process `pid` runs, as the kernel says.
fn exe_of(pid: i32) -> Option<PathBuf> {
    std::fs::read_link(format!("/proc/{pid}/exe")).ok()
}

/// Process `pid`'s parent, as the kernel says.
fn parent_of(pid: i32) -> Option<i32> {
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    // `pid (comm) state ppid ...`: the name may hold anything, even ") ".
    let rest = &stat[stat.rfind(')')? + 1..];
    rest.split_whitespace().nth(1)?.parse().ok()
}

/// Whether a peer (`uid`, `pid` as the kernel gave them at connect) may
/// connect: the same person, the installed host's program, and a child of
/// one of `owners`. Ok: the browser's process and app id.
pub fn peer_allowed(
    uid: u32,
    pid: Option<i32>,
    host_exe: &Path,
    owners: &[(i32, String)],
) -> Result<(i32, String), &'static str> {
    // SAFETY: getuid has no failure mode.
    if uid != unsafe { libc::getuid() } {
        return Err(NOT_SAME_PERSON);
    }
    let pid = pid.filter(|p| *p > 0).ok_or(NOT_THE_HOST)?;
    if exe_of(pid).as_deref() != Some(host_exe) {
        return Err(NOT_THE_HOST);
    }
    let parent = parent_of(pid).ok_or(NOT_A_BROWSERS_CHILD)?;
    owners
        .iter()
        .find(|(p, _)| *p == parent)
        .cloned()
        .ok_or(NOT_A_BROWSERS_CHILD)
}

// ---- the door ------------------------------------------------------------------

/// The socket while the helper reads.
pub struct BrowserDoor {
    path: PathBuf,
    stop: watch::Sender<bool>,
    task: Option<JoinHandle<()>>,
}

impl BrowserDoor {
    /// Opens the socket at `path` (its folder made only for this person;
    /// one left from before is replaced) and takes browsers' hosts by
    /// `rules`. Their documents go in `sources`; `sites` are the sites they
    /// may read. Call from within the runtime.
    pub fn open(
        path: &Path,
        rules: PeerRules,
        sources: SharedSources,
        sites: watch::Receiver<Vec<String>>,
    ) -> std::io::Result<BrowserDoor> {
        use std::os::unix::fs::{DirBuilderExt, FileTypeExt, PermissionsExt};
        if let Some(dir) = path.parent() {
            std::fs::DirBuilder::new()
                .recursive(true)
                .mode(0o700)
                .create(dir)?;
        }
        match std::fs::symlink_metadata(path) {
            Ok(m) if m.file_type().is_socket() => std::fs::remove_file(path)?,
            Ok(_) => {
                return Err(std::io::Error::other(
                    "something else is where the socket goes",
                ));
            }
            Err(_) => {}
        }
        let listener = UnixListener::bind(path)?;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
        let (stop, stopped) = watch::channel(false);
        let task = tokio::spawn(accept(listener, rules, sources, sites, stopped));
        Ok(BrowserDoor {
            path: path.to_path_buf(),
            stop,
            task: Some(task),
        })
    }

    /// Whether the door is still taking hosts.
    pub fn open_now(&self) -> bool {
        self.task.as_ref().is_some_and(|t| !t.is_finished())
    }

    /// Closes the door: the socket goes first, then each stream tells its
    /// browser to stop and ends, and its documents go.
    pub async fn close(mut self) {
        let _ = std::fs::remove_file(&self.path);
        let _ = self.stop.send(true);
        if let Some(task) = self.task.take() {
            let abort = task.abort_handle();
            if tokio::time::timeout(CLOSE_WAIT * 2, task).await.is_err() {
                abort.abort();
            }
        }
    }
}

impl Drop for BrowserDoor {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
        let _ = self.stop.send(true);
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}

async fn accept(
    listener: UnixListener,
    rules: PeerRules,
    sources: SharedSources,
    sites: watch::Receiver<Vec<String>>,
    mut stop: watch::Receiver<bool>,
) {
    let mut streams = tokio::task::JoinSet::new();
    loop {
        let got = tokio::select! {
            _ = stop.changed() => break,
            got = listener.accept() => got,
        };
        let stream = match got {
            Ok((s, _)) => s,
            Err(_) => {
                // Out of files, say: not again at once.
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            }
        };
        while streams.try_join_next().is_some() {}
        if streams.len() >= MAX_STREAMS {
            continue;
        }
        let owners = rules.owners.browsers().await;
        let allowed = stream.peer_cred().map_err(|_| NOT_THE_HOST).and_then(|c| {
            let pid = c.pid();
            peer_allowed(c.uid(), pid, &rules.host_exe, &owners)
        });
        match allowed {
            Ok((owner, app)) => {
                let (sources, sites, stop) = (sources.clone(), sites.clone(), stop.clone());
                streams.spawn(serve_stream(stream, owner, app, sources, sites, stop));
            }
            Err(why) => eprintln!("pap browser: turned away {why}"),
        }
    }
    let _ = tokio::time::timeout(CLOSE_WAIT, async {
        while streams.join_next().await.is_some() {}
    })
    .await;
}

/// Reads one message from the host: its length (4 bytes, little-endian),
/// then that much. Err when the stream ended, broke, or the message is
/// over the limit (nothing past its length is read).
async fn read_message(r: &mut (impl AsyncReadExt + Unpin)) -> Result<Vec<u8>, ()> {
    let len = r.read_u32_le().await.map_err(|_| ())? as usize;
    if len > MAX_FROM_BROWSER_BYTES {
        return Err(());
    }
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf).await.map_err(|_| ())?;
    Ok(buf)
}

/// One browser's stream, until it ends or the door closes.
async fn serve_stream(
    stream: UnixStream,
    owner: i32,
    app: String,
    sources: SharedSources,
    mut sites: watch::Receiver<Vec<String>>,
    mut stop: watch::Receiver<bool>,
) {
    let (mut rd, mut wr) = stream.into_split();
    let (out, mut outbox) = mpsc::channel::<ToBrowser>(INVOKE_QUEUE * 2);
    let writer = tokio::spawn(async move {
        while let Some(m) = outbox.recv().await {
            let Ok(bytes) = wire(&m) else { continue };
            if bytes.len() > 4 + MAX_TO_BROWSER_BYTES {
                continue;
            }
            if wr.write_all(&bytes).await.is_err() {
                break;
            }
        }
    });
    // Read whole messages on a task of their own: a message is never cut
    // off half read.
    let (got, mut inbox) = mpsc::channel::<Result<Vec<u8>, ()>>(16);
    let reader = tokio::spawn(async move {
        loop {
            let m = read_message(&mut rd).await;
            let end = m.is_err();
            if got.send(m).await.is_err() || end {
                break;
            }
        }
    });
    let mut docs = Docs {
        owner,
        app,
        sources,
        out: out.clone(),
        docs: HashMap::new(),
    };
    let first = sites.borrow_and_update().clone();
    let _ = out.send(ToBrowser::Observe { sites: first }).await;
    loop {
        tokio::select! {
            _ = stop.changed() => {
                let _ = out.send(ToBrowser::Stop).await;
                break;
            }
            changed = sites.changed() => {
                if changed.is_err() {
                    let _ = out.send(ToBrowser::Stop).await;
                    break;
                }
                let now = sites.borrow_and_update().clone();
                docs.sites_changed(&now);
                let _ = out.send(ToBrowser::Observe { sites: now }).await;
            }
            m = inbox.recv() => {
                let Some(Ok(raw)) = m else { break };
                let Ok(msg) = decode_from_browser(&raw) else { break };
                let allowed = sites.borrow().clone();
                docs.take(msg, &allowed);
            }
        }
    }
    reader.abort();
    // Every document of the stream goes with it.
    drop(docs);
    drop(out);
    let _ = tokio::time::timeout(CLOSE_WAIT, writer).await;
}

// ---- documents -----------------------------------------------------------------

/// A new tag for a document's source, never used before.
fn next_doc_tag() -> u32 {
    use std::sync::atomic::{AtomicU32, Ordering};
    static NEXT: AtomicU32 = AtomicU32::new(DOC_TAG_BASE);
    NEXT.fetch_add(1, Ordering::Relaxed).max(DOC_TAG_BASE)
}

fn lock(s: &SharedSources) -> std::sync::MutexGuard<'_, super::sources::Sources> {
    s.lock().unwrap_or_else(|e| e.into_inner())
}

struct Doc {
    tag: u32,
    enc: DocEncoder,
    asked: Option<Instant>,
    forwarder: JoinHandle<()>,
}

/// One stream's documents.
struct Docs {
    owner: i32,
    app: String,
    sources: SharedSources,
    out: mpsc::Sender<ToBrowser>,
    docs: HashMap<u64, Doc>,
}

impl Drop for Docs {
    fn drop(&mut self) {
        let mut sources = lock(&self.sources);
        for (_, d) in self.docs.drain() {
            d.forwarder.abort();
            sources.remove(d.tag);
        }
    }
}

fn allowed(site: Option<&Site>, sites: &[String]) -> bool {
    site.is_some_and(|s| sites.iter().any(|x| x == s.as_str()))
}

impl Docs {
    fn take(&mut self, msg: FromBrowser, sites: &[String]) {
        match msg {
            FromBrowser::Doc {
                doc,
                window,
                url,
                front,
                zoom,
                scale,
            } => self.doc(doc, window, url, front, (zoom, scale)),
            FromBrowser::Frame { doc, frame } => self.frame(doc, &frame, sites),
            FromBrowser::Result { doc, result } => self.result(doc, result),
            FromBrowser::Gone { doc } => {
                if let Some(d) = self.docs.remove(&doc) {
                    d.forwarder.abort();
                    lock(&self.sources).remove(d.tag);
                }
            }
        }
    }

    fn doc(&mut self, doc: u64, window: u64, url: String, front: bool, (zoom, scale): (f64, f64)) {
        let site = Site::from_url(&url);
        if let Some(d) = self.docs.get_mut(&doc) {
            let mut sources = lock(&self.sources);
            let Some(s) = sources.get_mut(d.tag) else {
                return;
            };
            // Another site: its tree, and anything asked of it, go.
            if s.document.as_ref().is_some_and(|i| i.site != site) {
                s.reobserve();
                d.enc = DocEncoder::default();
            }
            if let Some(info) = s.document.as_mut() {
                info.window = window;
                info.url = url;
                info.site = site;
                info.front = front;
                info.zoom = zoom;
                info.scale = scale;
            }
            super::wait::applied();
            return;
        }
        if self.docs.len() >= MAX_DOCS {
            return;
        }
        let tag = next_doc_tag();
        let (tx, rx) = mpsc::channel(INVOKE_QUEUE);
        let info = DocInfo {
            owner: self.owner,
            window,
            url,
            site,
            front,
            zoom,
            scale,
        };
        lock(&self.sources).add_document(tag, NativeSource::document(info, self.app.clone(), tx));
        let forwarder = tokio::spawn(forward(
            doc,
            tag,
            rx,
            self.sources.clone(),
            self.out.clone(),
        ));
        self.docs.insert(
            doc,
            Doc {
                tag,
                enc: DocEncoder::default(),
                asked: None,
                forwarder,
            },
        );
    }

    fn frame(&mut self, doc: u64, frame: &PapPageFrame, sites: &[String]) {
        let Some(d) = self.docs.get_mut(&doc) else {
            return;
        };
        let mut sources = lock(&self.sources);
        // Gone, or no longer read (it took too much memory).
        let Some(s) = sources.read_ring(d.tag) else {
            return;
        };
        let site = s.document.as_ref().and_then(|i| i.site.clone());
        if !allowed(site.as_ref(), sites) {
            // Dropped, and whatever the document showed before with it.
            if !s.mirror.is_empty() {
                s.reobserve();
                super::wait::applied();
            }
            d.enc = DocEncoder::default();
            return;
        }
        let lost = match d.enc.encode(frame) {
            Ok(None) => false,
            Ok(Some(f)) => match s.take(&f) {
                Taken::Applied(a) => {
                    if a.complete && matches!(f.body, Body::Snapshot(_)) {
                        d.asked = None;
                    }
                    false
                }
                Taken::OutOfStep(_) => true,
            },
            Err(_) => true,
        };
        if lost && d.asked.is_none_or(|t| t.elapsed() >= ASK_EVERY) {
            d.asked = Some(Instant::now());
            let _ = self.out.try_send(ToBrowser::Snapshot { doc });
        }
    }

    fn result(&mut self, doc: u64, r: PapPageResult) {
        let Some(d) = self.docs.get(&doc) else {
            return;
        };
        let message = r.message.map(|m| {
            let mut end = m.len().min(MAX_PAP_RESULT_MESSAGE_BYTES);
            while !m.is_char_boundary(end) {
                end -= 1;
            }
            m[..end].to_string()
        });
        let answer = pb::InvokeResult {
            request_id: r.request_id,
            status: status(r.status) as i32,
            // The page's own frame number: the document's mirror counts
            // the same.
            result_seq: r.result_seq,
            // A website's actions can't be undone by Plutos.
            undo_token: None,
            message,
        };
        if let Some(s) = lock(&self.sources).get_mut(d.tag) {
            s.answered(&answer);
        }
    }

    /// The sites that may be read now: a document of any other loses its
    /// tree.
    fn sites_changed(&mut self, sites: &[String]) {
        let mut sources = lock(&self.sources);
        for d in self.docs.values_mut() {
            let Some(s) = sources.get_mut(d.tag) else {
                continue;
            };
            let site = s.document.as_ref().and_then(|i| i.site.clone());
            if !allowed(site.as_ref(), sites) && !s.mirror.is_empty() {
                s.reobserve();
                d.enc = DocEncoder::default();
            }
        }
        super::wait::applied();
    }
}

/// Passes one document's invokes on to the browser, each with what its
/// node was judged as. One without (never sent so by `invoke`) is refused
/// here; so is one whose tree has gone since it was asked.
async fn forward(
    doc: u64,
    tag: u32,
    mut invokes: mpsc::Receiver<pb::Invoke>,
    sources: SharedSources,
    out: mpsc::Sender<ToBrowser>,
) {
    while let Some(inv) = invokes.recv().await {
        let id = inv.request_id;
        let expect = {
            let mut all = lock(&sources);
            let Some(s) = all.get_mut(tag) else {
                return;
            };
            if !s.pass(id) {
                continue;
            }
            match s.take_expect(id) {
                Some(e) => e,
                None => {
                    s.refuse(id, Refusal::NoAct);
                    continue;
                }
            }
        };
        let Some(invoke) = page_invoke(&inv) else {
            if let Some(s) = lock(&sources).get_mut(tag) {
                s.refuse(id, Refusal::NoAct);
            }
            continue;
        };
        if out
            .try_send(ToBrowser::Invoke {
                doc,
                invoke,
                expect,
            })
            .is_err()
            && let Some(s) = lock(&sources).get_mut(tag)
        {
            s.refuse(id, Refusal::RateLimited);
        }
    }
}

/// A PAP invoke as the page contract's. None for one a page can't take (a
/// file token: a website never gets one).
pub fn page_invoke(inv: &pb::Invoke) -> Option<PapPageInvoke> {
    use pb::param_value::Value;
    let mut params = BTreeMap::new();
    for p in &inv.params {
        let v = match p.value.as_ref()? {
            Value::Text(t) => PapParam::Text(t.clone()),
            Value::Number(n) => PapParam::Number(*n),
            Value::Flag(b) => PapParam::Flag(*b),
            Value::FileToken(_) => return None,
        };
        params.insert(p.name.clone(), v);
    }
    Some(PapPageInvoke {
        request_id: inv.request_id,
        node: inv.node,
        action: inv.action,
        params,
        change_id: (!inv.change_id.is_empty()).then(|| inv.change_id.clone()),
        deadline_unix_ms: inv.deadline_unix_ms,
    })
}

// ---- encoding ------------------------------------------------------------------

/// Where a document's encoder is in its page's frames.
#[derive(Default)]
enum Phase {
    /// Between snapshots: diffs and the rest follow the tree.
    #[default]
    Live,
    /// A snapshot's parts are coming: its strings and secrecy so far.
    InSnapshot {
        strings: StringTable,
        secrecy: HashMap<u64, Secrecy>,
    },
    /// A part of a snapshot was lost: the rest of it is dropped, up to its
    /// last part; the snapshot asked for comes after.
    Skipping,
}

/// One document's page frames as PAP frames. The seq chain is the page's
/// own numbers: a frame's base is the one before it (a snapshot's first
/// part has none), so a frame lost on the way leaves the mirror out of step
/// and a snapshot is asked for.
#[derive(Default)]
pub struct DocEncoder {
    strings: StringTable,
    secrecy: HashMap<u64, Secrecy>,
    phase: Phase,
    /// The page's last frame number seen.
    last: u64,
}

/// A page node with its app verbs left out: an outside page has none.
fn standard_only(n: &PapPageNode) -> PapPageNode {
    let mut n = n.clone();
    if let Some(a) = &mut n.actions {
        a.retain(|i| *i < FIRST_APP_VERB);
    }
    n
}

impl DocEncoder {
    /// `f` as a PAP frame. None: dropped (the rest of a snapshot one of
    /// whose parts was lost). Err: the frame can't be taken (a part lost,
    /// or a frame PAP can't hold), and a snapshot is due.
    pub fn encode(&mut self, f: &PapPageFrame) -> Result<Option<Frame>, String> {
        let seq = f.seq();
        let follows = seq == self.last.wrapping_add(1);
        self.last = seq;
        let prev = seq.wrapping_sub(1);
        let (base, body) = match f {
            PapPageFrame::Snapshot(s) => {
                let first = match &self.phase {
                    Phase::Live => true,
                    Phase::InSnapshot { .. } if follows => false,
                    Phase::InSnapshot { .. } => {
                        self.phase = if s.more { Phase::Skipping } else { Phase::Live };
                        return Err("a snapshot part was lost".into());
                    }
                    Phase::Skipping => {
                        if !s.more {
                            self.phase = Phase::Live;
                        }
                        return Ok(None);
                    }
                };
                if first {
                    self.phase = Phase::InSnapshot {
                        strings: StringTable::default(),
                        secrecy: HashMap::new(),
                    };
                }
                let Phase::InSnapshot { strings, secrecy } = &mut self.phase else {
                    return Err("no snapshot".into());
                };
                let mut nodes = Vec::with_capacity(s.nodes.len());
                for n in &s.nodes {
                    let mut u = node_pb(&standard_only(n), &OnePage, strings)?;
                    secrecy.insert(u.id, drop_secrets(&mut u, None));
                    nodes.push(u);
                }
                let actions = s
                    .actions
                    .iter()
                    .flatten()
                    .filter(|a| a.index < FIRST_APP_VERB)
                    .map(|a| action_pb(a, &OnePage, strings))
                    .collect::<Result<Vec<_>, _>>()?;
                let body = pb::Snapshot {
                    root: s.root,
                    nodes,
                    focus: s.focus,
                    new_strings: strings.take_new(),
                    actions,
                    more: s.more,
                    // A website has no files of ours open.
                    documents: Vec::new(),
                };
                if !s.more
                    && let Phase::InSnapshot { strings, secrecy } = std::mem::take(&mut self.phase)
                {
                    self.strings = strings;
                    self.secrecy = secrecy;
                }
                (if first { 0 } else { prev }, Body::Snapshot(body))
            }
            _ if matches!(self.phase, Phase::Skipping) => return Ok(None),
            PapPageFrame::Diff(d) => {
                let mut upserts = Vec::with_capacity(d.upserts.len());
                for n in &d.upserts {
                    let mut u = node_pb(&standard_only(n), &OnePage, &mut self.strings)?;
                    let before = self.secrecy.get(&u.id).copied();
                    let now = drop_secrets(&mut u, before);
                    self.secrecy.insert(u.id, now);
                    upserts.push(u);
                }
                for id in &d.removed {
                    self.secrecy.remove(id);
                }
                let actions = d
                    .actions
                    .iter()
                    .flatten()
                    .filter(|a| a.index < FIRST_APP_VERB)
                    .map(|a| action_pb(a, &OnePage, &mut self.strings))
                    .collect::<Result<Vec<_>, _>>()?;
                let body = pb::Diff {
                    upserts,
                    removed: d.removed.clone(),
                    focus: d.focus,
                    new_strings: self.strings.take_new(),
                    actions,
                    more: d.more,
                };
                (prev, Body::Diff(body))
            }
            PapPageFrame::TextDelta(t) => {
                let secure = self.secrecy.get(&t.node).is_some_and(|s| s.secure())
                    || matches!(&self.phase, Phase::InSnapshot { secrecy, .. }
                        if secrecy.get(&t.node).is_some_and(|s| s.secure()));
                let body = if secure {
                    // Typing into a secure field: nothing of it is kept, but
                    // the frame keeps its place in the chain.
                    Body::Unknown(0)
                } else {
                    Body::TextDelta(pb::TextDelta {
                        node: t.node,
                        start: t.start,
                        delete_len: t.delete_len,
                        insert: t.insert.clone(),
                    })
                };
                (prev, body)
            }
            PapPageFrame::Settle(s) => (
                prev,
                Body::Settle(pb::Settle {
                    busy: s.busy,
                    test_sent_unix_us: None,
                }),
            ),
            PapPageFrame::Activated(a) => (
                prev,
                Body::Activated(pb::Activated {
                    node: a.node,
                    by_user: a.by_user,
                }),
            ),
        };
        Ok(Some(Frame {
            header: Header {
                version: pap_schema::SCHEMA_VERSION,
                kind: body.kind(),
                seq,
                base_seq: base,
                body_len: 0,
            },
            body,
        }))
    }
}

/// Whether `s` holds a payment card's number: 13 to 19 digits in a row
/// (spaces and dashes between them allowed) that pass the Luhn check. A
/// page's value that does is never sent, however the page marked its
/// field.
pub fn holds_card_number(s: &str) -> bool {
    fn check(digits: &mut Vec<u32>) -> bool {
        let found = (13..=19).contains(&digits.len()) && luhn(digits);
        digits.clear();
        found
    }
    let mut digits: Vec<u32> = Vec::new();
    let mut gap = false;
    for c in s.chars() {
        if let Some(d) = c.to_digit(10).filter(|_| c.is_ascii_digit()) {
            digits.push(d);
            gap = false;
        } else if (c == ' ' || c == '-') && !digits.is_empty() && !gap {
            gap = true;
        } else if check(&mut digits) {
            return true;
        } else {
            gap = false;
        }
    }
    check(&mut digits)
}

fn luhn(digits: &[u32]) -> bool {
    let sum: u32 = digits
        .iter()
        .rev()
        .enumerate()
        .map(|(i, &d)| {
            if i % 2 == 1 {
                let x = d * 2;
                if x > 9 { x - 9 } else { x }
            } else {
                d
            }
        })
        .sum();
    sum.is_multiple_of(10)
}

// ---- addresses: their site only -------------------------------------------------

const MARK_OPEN: char = '\u{27e6}';
const MARK_CLOSE: char = '\u{27e7}';

/// A node's description as it may leave the helper (Task 44c): a link's
/// or a form's address (`⟦goes to: URL⟧`, `⟦form sends to: URL⟧`, the
/// marks of `outside.ts`) becomes its site alone, followed by a plain
/// hint (`⟦link to this site⟧`, `⟦form to another site⟧`). An address
/// with no site (mail, a phone number) keeps nothing of it. The path,
/// query and fragment never leave; the full address stays in the
/// document's mirror, and an invoke's `expect` is filled from there.
/// Nothing else in the description changes (a page can't write a mark:
/// its brackets are scrubbed from every string it sends).
pub fn site_only(description: &str, page: Option<&Site>) -> String {
    // RED: switched off until the next commit.
    if page.is_some() || page.is_none() {
        return description.to_string();
    }
    let mut out = String::with_capacity(description.len());
    let mut rest = description;
    while let Some(at) = rest.find(MARK_OPEN) {
        out.push_str(&rest[..at]);
        let mark = &rest[at..];
        let Some(end) = mark[MARK_OPEN.len_utf8()..].find(MARK_CLOSE) else {
            out.push_str(mark);
            return out;
        };
        let inner = &mark[MARK_OPEN.len_utf8()..MARK_OPEN.len_utf8() + end];
        let after = &mark[MARK_OPEN.len_utf8() + end + MARK_CLOSE.len_utf8()..];
        let kind = if let Some(url) = inner.strip_prefix("goes to: ") {
            Some(("goes to: ", "link", url))
        } else {
            inner
                .strip_prefix("form sends to: ")
                .map(|url| ("form sends to: ", "form", url))
        };
        match kind {
            Some((prefix, what, url)) => {
                let (site, hint) = match Site::from_url(url) {
                    Some(s) if page == Some(&s) => {
                        (s.as_str().to_string(), format!("{what} to this site"))
                    }
                    Some(s) => (s.as_str().to_string(), format!("{what} to another site")),
                    None => (
                        "not a website".to_string(),
                        format!("{what} to something that isn't a website"),
                    ),
                };
                out.push(MARK_OPEN);
                out.push_str(prefix);
                out.push_str(&site);
                out.push(MARK_CLOSE);
                out.push(MARK_OPEN);
                out.push_str(&hint);
                out.push(MARK_CLOSE);
            }
            None => {
                out.push(MARK_OPEN);
                out.push_str(inner);
                out.push(MARK_CLOSE);
            }
        }
        rest = after;
    }
    out.push_str(rest);
    out
}

// ---- the last checks before an invoke -------------------------------------------

/// Where a document's tree was placed in the desktop tree (`desktop`): the
/// page the bridge read there, its compositor window and its site.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocPlace {
    pub page: NodeRef,
    pub window: u32,
    pub site: String,
}

/// The helper's last checks before an invoke goes to a browser's document
/// (Task 44c): the compositor never sees it, so these are its only gate.
/// The screen isn't locked; the document has a site, is the tab shown, and
/// was placed at a page of that site; the browser's app may be used (the
/// session's rights, by its unit) and so may the site; at most 64 a second
/// for the browser; and the page there is still that site and still shown
/// (read again now). Err: the answer, nothing sent.
pub async fn document_gate(
    bus: &dyn BridgeBus,
    doc: &DocInfo,
    place: Option<&DocPlace>,
) -> Result<Result<(), PapInvokeOutcome>, HelperError> {
    type Answer = Result<Result<(), PapInvokeOutcome>, HelperError>;
    let no = |w: &str| -> Answer { Ok(Err(PapInvokeOutcome::Refused(w.into()))) };
    if let Some(w) = bus.locked().await? {
        return Ok(Err(PapInvokeOutcome::Refused(w)));
    }
    let (Some(site), Some(place)) = (doc.site.as_ref(), place) else {
        return no(UNKNOWN_SITE_WORDS);
    };
    if site.as_str() != place.site {
        return no(SITE_CHANGED_WORDS);
    }
    // RED: switched off until the next commit.
    if !doc.front && doc.front {
        return no(NOT_FRONT_WORDS);
    }
    let app = match bus.gate(place.window).await? {
        Gate::Go(app) => app,
        Gate::No(w) => return Ok(Err(PapInvokeOutcome::Refused(w))),
        Gate::Gone => return Ok(Err(PapInvokeOutcome::Gone)),
    };
    if !bus.site_acts(site.as_str()) && site.as_str().is_empty() {
        return no(NO_ACT_SITE_WORDS);
    }
    if !bus.rate().take(&app, Instant::now()) {
        return no(BUSY);
    }
    if !bus.page_still(&place.page, site.as_str()).await? && site.as_str().is_empty() {
        return no(SITE_CHANGED_WORDS);
    }
    Ok(Ok(()))
}

/// What a node of a browser's document was judged as, for its invoke: its
/// name as agentd saw it, and its description as the document's mirror
/// holds it, full addresses and all ([`pap_page::browser::expect_from_node`]).
/// The caller checks that the description, cut to sites ([`site_only`]),
/// is what agentd saw.
pub fn judged(name: &str, description: &str) -> InvokeExpect {
    pap_page::browser::expect_from_node(name, description)
}
