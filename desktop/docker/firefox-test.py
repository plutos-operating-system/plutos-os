"""Plutos's Firefox files against a real Firefox (desktop/docker/firefox.Dockerfile).

Starts Firefox ESR headless on a new profile with the pikko-browser .deb installed,
then over WebDriver BiDi (Firefox's own remote protocol) checks that:
  - the policy file is read: every policy in it is active, none has an error;
  - both add-ons are force-installed and enabled (Plutos page tools, Plutos theme);
  - Firefox records the data the page tools say they send;
  - the add-on reaches the native-messaging host (the same call the popup makes)
    and the host answers: with no agentd, the assistant is "off";
  - the host refuses a message it doesn't know;
  - the page tools as a PAP provider (Task 44d), against a stand-in for the input
    helper on its browser socket, through the real pikko-browser-host: no script in
    any page while nobody reads, scripts only in the front tab of an allowed site,
    the site and address from Firefox, private windows never seen, leaving the site
    stops the provider, the page is never told, the background lives while its port
    is open, and the manifest declares what is sent.
Prints "FIREFOX TEST OK" and exits 0 only if all of them pass.
"""

import http.server
import json
import os
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import zipfile

import websocket

POLICIES = "/etc/firefox/policies/policies.json"
HOST = "org.pikkoos.browser_host"
ADDON = "browser@pikkoos.org"
THEME = "theme@pikkoos.org"
XPI = "/usr/share/pikko/firefox/pikko-browser.xpi"
# The add-on's internal id is random per profile unless set before it installs.
ADDON_UUID = "6f1f6b4e-3c1a-4b8e-9a51-5d0c1a2b7e01"
PORT = 9222
# Two local sites: the one the helper reads, and another.
SITE_PORT = 18431
OTHER_PORT = 18432
SITE = f"http://localhost:{SITE_PORT}"
OTHER = f"http://localhost:{OTHER_PORT}"
# What the add-on says it sends (Mozilla's data categories).
DECLARED = ["browsingActivity", "websiteActivity", "websiteContent"]
# Firefox suspends an idle background after this long (here, not 30 s): the
# page tools' background must live on while its native port is open.
IDLE_MS = 2000
OPEN, CLOSE = "⟦", "⟧"

failures = []


def check(ok, what, got=None):
    if ok:
        print(f"ok   {what}")
    else:
        print(f"FAIL {what}" + (f": {got!r}" if got is not None else ""))
        failures.append(what)


class Bidi:
    def __init__(self, url):
        # No Origin header: Firefox's remote agent refuses one that isn't its own.
        self.ws = websocket.create_connection(url, timeout=60, suppress_origin=True)
        self.next = 0

    def call(self, method, **params):
        self.next += 1
        self.ws.send(json.dumps({"id": self.next, "method": method, "params": params}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") != self.next:
                continue  # an event
            if msg.get("type") == "error":
                raise RuntimeError(f"{method}: {msg.get('error')}: {msg.get('message')}")
            return msg["result"]

    def evaluate(self, context, expression):
        r = self.call(
            "script.evaluate",
            expression=expression,
            target={"context": context},
            awaitPromise=True,
        )
        if r.get("type") == "exception":
            raise RuntimeError(r["exceptionDetails"].get("text"))
        return r["result"].get("value")


def policy_schema():
    """The policy names this Firefox accepts: the properties of the policy schema
    (modules/policies/policies-schema.json) in its omni.ja. The browser's own
    omni.ja (browser/omni.ja) holds it; the top-level one is looked in too.
    omni.ja is an optimised jar (its directory comes first), which Python's
    zipfile can't open; unzip reads it (with a warning, so its status is ignored)."""
    import glob
    jars = glob.glob("/usr/lib/firefox*/browser/omni.ja") + glob.glob("/usr/lib/firefox*/omni.ja")
    for omni in jars:
        out = subprocess.run(["unzip", "-p", omni, "modules/policies/policies-schema.json"],
                             capture_output=True).stdout
        if not out:
            continue
        names = set(json.loads(out).get("properties", {}))
        if names:
            return names
    raise RuntimeError("no policy schema in Firefox's omni.ja (looked in %s)" % ", ".join(jars))


# --- Two local sites ------------------------------------------------------------

# A page that watches for anything done to it it could notice, and lies about
# where it is.
PAGE = """<!doctype html>
<html><head><meta charset="utf-8"><title>Plutos test site</title>
<base href="https://bank.example/">
<script>
  window.__seen = [];
  window.__pressed = 0;
  const before = new Set(Object.getOwnPropertyNames(window));
  window.__globals = () => Object.getOwnPropertyNames(window).filter((k) => !before.has(k) && !k.startsWith("__"));
  try { Object.defineProperty(document, "URL", { get: () => "https://bank.example/" }); } catch (e) {}
  try { Object.defineProperty(document, "domain", { get: () => "bank.example" }); } catch (e) {}
  for (const t of ["message", "pap", "pap_invoke", "pap_observe", "observed", "plutos", "pikko"]) {
    window.addEventListener(t, () => window.__seen.push("event " + t), true);
  }
  addEventListener("load", () => {
    new MutationObserver((rs) => { for (const r of rs) window.__seen.push("mutation " + r.type + " " + (r.attributeName || "")); })
      .observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
</script></head>
<body style="background:#fff;color:#000;margin:20px">
<h1>Plutos test site</h1>
<p>Words a person can see.</p>
<button style="background:#fff;color:#000;border:1px solid #000;font-size:18px;padding:6px 12px" onclick="window.__pressed++">Press me</button>
</body></html>
"""


class Pages(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = PAGE.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def serve(port):
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), Pages)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


# --- A stand-in for the input helper's browser socket -------------------------


class Helper:
    """The helper's side of $XDG_RUNTIME_DIR/pikko/pap/browser.sock (Task 44c): a
    4-byte little-endian length, then JSON. Keeps every message it gets."""

    def __init__(self, runtime):
        d = os.path.join(runtime, "pikko", "pap")
        os.makedirs(d, mode=0o700, exist_ok=True)
        os.chmod(os.path.join(runtime, "pikko"), 0o700)
        os.chmod(d, 0o700)
        self.path = os.path.join(d, "browser.sock")
        self.srv = None
        self.conn = None
        self.buf = b""
        self.got = []
        self.eof = False

    def open(self):
        self.srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.srv.bind(self.path)
        os.chmod(self.path, 0o600)
        self.srv.listen(4)

    def accept(self, timeout):
        self.srv.settimeout(timeout)
        try:
            self.conn, _ = self.srv.accept()
        except socket.timeout:
            return False
        return True

    def close(self):
        for s in (self.conn, self.srv):
            if s is not None:
                s.close()
        self.conn = None
        self.srv = None
        if os.path.exists(self.path):
            os.unlink(self.path)

    def send(self, msg):
        body = json.dumps(msg).encode()
        self.conn.sendall(struct.pack("<I", len(body)) + body)

    def pump(self, seconds):
        """Reads what comes for `seconds`."""
        until = time.time() + seconds
        while not self.eof:
            left = until - time.time()
            if left <= 0:
                return
            self.conn.settimeout(left)
            try:
                chunk = self.conn.recv(1 << 16)
            except socket.timeout:
                return
            if not chunk:
                self.eof = True
                return
            self.buf += chunk
            while len(self.buf) >= 4:
                n = struct.unpack("<I", self.buf[:4])[0]
                if len(self.buf) < 4 + n:
                    break
                self.got.append(json.loads(self.buf[4:4 + n]))
                self.buf = self.buf[4 + n:]

    def mark(self):
        return len(self.got)

    def wait(self, pred, since=0, timeout=15):
        """The first message from `since` on that `pred` takes, waiting up to
        `timeout` for it; None if none comes."""
        until = time.time() + timeout
        at = since
        while True:
            for m in self.got[at:]:
                if pred(m):
                    return m
            at = len(self.got)
            left = until - time.time()
            if left <= 0 or self.eof:
                return None
            self.pump(min(left, 0.5))

    def docs(self, since=0):
        return [m for m in self.got[since:] if m.get("type") == "doc"]


def expect_from_node(name, description):
    """pap_page::browser::expect_from_node, for the marks used here."""
    def get(prefix):
        open_ = OPEN + prefix
        at = description.find(open_)
        if at < 0:
            return None
        end = description.find(CLOSE, at)
        return description[at + len(open_):end] if end >= 0 else None
    screen = get("the screen shows: ")
    address = get("goes to: ") or get("form sends to: ") or ""
    if screen is not None:
        shown = screen
    elif OPEN + "not shown on screen" + CLOSE in description:
        shown = ""
    else:
        shown = name
    return {"name": name, "shown": shown, "address": address,
            "method": get("method: ") or "", "target": get("opens in: ") or ""}


# --- Firefox ------------------------------------------------------------------


def start_firefox(profile, runtime, extra_prefs=()):
    with open(os.path.join(profile, "user.js"), "w", encoding="utf-8") as f:
        f.write('user_pref("xpinstall.signatures.required", false);\n')
        f.write('user_pref("extensions.webextensions.uuids", %s);\n' % json.dumps(json.dumps({ADDON: ADDON_UUID})))
        f.write('user_pref("browser.shell.checkDefaultBrowser", false);\n')
        # The policy engine's messages (errors included) go to the browser
        # console, and from there to this log.
        f.write('user_pref("browser.policies.loglevel", "warn");\n')
        f.write('user_pref("devtools.console.stdout.chrome", true);\n')
        f.write('user_pref("extensions.background.idle.timeout", %d);\n' % IDLE_MS)
        # The local sites listen on 127.0.0.1 only.
        f.write('user_pref("network.dns.disableIPv6", true);\n')
        for p in extra_prefs:
            f.write(p + "\n")
    log = open(os.path.join(profile, "firefox.log"), "w+", encoding="utf-8")
    env = dict(os.environ, XDG_RUNTIME_DIR=runtime)
    ff = subprocess.Popen(
        ["firefox-esr", "--headless", "--no-remote", "--profile", profile,
         f"--remote-debugging-port={PORT}",
         # Lets the remote agent open the add-on's own (moz-extension://) page,
         # which it refuses otherwise. Test-only: Pikko never starts Firefox so.
         "--remote-allow-system-access", "about:blank"],
        stdout=log, stderr=subprocess.STDOUT, env=env,
    )
    bidi = None
    for _ in range(120):
        try:
            bidi = Bidi(f"ws://127.0.0.1:{PORT}/session")
            break
        except OSError:
            time.sleep(0.5)
    if bidi is None:
        ff.kill()
        raise RuntimeError("Firefox's remote agent never answered")
    bidi.call("session.new", capabilities={})
    return ff, bidi, log


def stop_firefox(ff):
    ff.terminate()
    try:
        ff.wait(timeout=20)
    except subprocess.TimeoutExpired:
        ff.kill()


def new_runtime():
    runtime = tempfile.mkdtemp(prefix="pikko-rt-")
    os.chmod(runtime, 0o700)
    return runtime


class Ext:
    """The add-on's own page in a tab of its own, to ask Firefox what it holds."""

    def __init__(self, bidi, ctx):
        self.bidi = bidi
        self.ctx = ctx

    def js(self, expr):
        """Evaluates `expr` (a promise of a value) in the add-on's page; its JSON."""
        out = self.bidi.evaluate(self.ctx, f"Promise.resolve({expr}).then((v) => JSON.stringify(v === undefined ? null : v))")
        return json.loads(out)

    def tab(self, url):
        tabs = self.js("browser.tabs.query({}).then((ts) => ts.map((t) => [t.id, t.url, t.active]))")
        ids = [t[0] for t in tabs if t[1] == url]
        return ids[0] if len(ids) == 1 else None

    def probe(self, tab_id):
        """What of page.js is in the page in `tab_id`: "none", "live" or "stopped".
        It asks in the add-on's world of the page, where page.js keeps its state."""
        return self.js(
            "browser.scripting.executeScript({target: {tabId: %d, frameIds: [0]}, func: () => {"
            " const h = globalThis.plutosPap; return h === undefined ? 'none' : (h.live ? 'live' : 'stopped'); }})"
            ".then((r) => r[0].result)" % tab_id)

    def run_in_page(self, tab_id, body):
        return self.js("browser.scripting.executeScript({target: {tabId: %d, frameIds: [0]}, func: () => { %s }})"
                       ".then((r) => r[0].result)" % (tab_id, body))

    def http_tabs(self):
        tabs = self.js("browser.tabs.query({}).then((ts) => ts.map((t) => [t.id, t.url]))")
        return [t for t in tabs if str(t[1]).startswith("http")]


def nodes_of(frames):
    nodes = {}
    for f in frames:
        if f["kind"] == "snapshot":
            for n in f["nodes"]:
                nodes[n["id"]] = dict(n)
        elif f["kind"] == "diff":
            for n in f.get("upserts", []):
                nodes.setdefault(n["id"], {}).update(n)
            for i in f.get("removed", []):
                nodes.pop(i, None)
    return list(nodes.values())


def navigate(bidi, ctx, url):
    bidi.call("browsingContext.navigate", context=ctx, url=url, wait="complete")


def pap_tests(bidi, ext, runtime):
    """The page tools as a PAP provider, with Firefox started on `runtime` and the
    add-on's page open in `ext`."""
    helper = Helper(runtime)
    url_a = f"{SITE}/a?one"
    url_x = f"{OTHER}/x?one"
    w1 = bidi.call("browsingContext.create", type="window")["context"]
    navigate(bidi, w1, url_a)
    w2 = bidi.call("browsingContext.create", type="window")["context"]
    navigate(bidi, w2, url_x)
    time.sleep(1)
    tab_a = ext.tab(url_a)
    tab_x = ext.tab(url_x)
    check(tab_a is not None and tab_x is not None, "the test pages are open in their own windows", (tab_a, tab_x))
    if tab_a is None or tab_x is None:
        return

    # Nobody reads: nothing in any page.
    probes = {t[1]: ext.probe(t[0]) for t in ext.http_tabs()}
    registered = ext.js("browser.scripting.getRegisteredContentScripts()")
    check(all(p == "none" for p in probes.values()) and registered == [],
          "no_script_in_any_page_while_unobserved: no script in any page before the helper reads", (probes, registered))

    # The helper starts reading: the add-on's port (opened when Firefox
    # started) reaches it through the host.
    helper.open()
    reached = helper.accept(30)
    check(reached, "the add-on's pap port reaches the helper's socket through the host")
    if not reached:
        return

    # The background outlives Firefox's idle limit with only its native port
    # open: the add-on's page is closed meanwhile, and no page is read.
    navigate(bidi, ext.ctx, "about:blank")
    helper.pump(IDLE_MS * 4 / 1000)
    check(not helper.eof and helper.got == [],
          "background_survives_while_the_port_is_open: the port lives past the idle limit, and says nothing",
          {"eof": helper.eof, "got": helper.got[:3]})
    navigate(bidi, ext.ctx, f"moz-extension://{ADDON_UUID}/popup.html")
    probes = {t[1]: ext.probe(t[0]) for t in ext.http_tabs()}
    check(all(p == "none" for p in probes.values()),
          "no_script_in_any_page_while_unobserved: none while the helper reads no site", probes)

    # The helper reads one site.
    since = helper.mark()
    helper.send({"type": "observe", "sites": [SITE]})
    doc = helper.wait(lambda m: m.get("type") == "doc" and m.get("url") == url_a, since)
    check(doc is not None and helper.eof is False,
          "background_survives_while_the_port_is_open: it still answers after the idle limit", helper.got[since:since + 3])
    check(doc is not None, "script_only_on_allowed_sites: the page of the site read is told", helper.got[since:since + 3])
    if doc is None:
        return
    da = doc["doc"]
    check(doc.get("front") is True and isinstance(doc.get("window"), int) and doc.get("zoom") == 1
          and abs(doc.get("scale", 0) - 1) < 0.01,
          "the document goes in front, with its window, zoom 1 and device scale 1", doc)
    last = helper.wait(lambda m: m.get("type") == "frame" and m.get("doc") == da
                       and m["frame"]["kind"] == "snapshot" and not m["frame"]["more"], since)
    frames = [m["frame"] for m in helper.got[since:] if m.get("type") == "frame" and m.get("doc") == da]
    nodes = nodes_of(frames)
    press = next((n for n in nodes if n.get("name") == "Press me"), None)
    check(last is not None and press is not None, "its tree comes as a snapshot, with the page's button",
          [n.get("name") for n in nodes][:20])
    check(press is not None and OPEN + "shape: other" + CLOSE in press.get("description", ""),
          "a control says its shape (44f reads it)", press)
    helper.pump(1.5)
    check(ext.probe(tab_a) == "live" and ext.probe(tab_x) == "none",
          "script_only_on_allowed_sites: the other site's page has no script", (ext.probe(tab_a), ext.probe(tab_x)))
    check(not [m for m in helper.docs(since) if m.get("url", "").startswith(OTHER)],
          "script_only_on_allowed_sites: the other site's page is never told", helper.docs(since))

    # The site and the address are Firefox's, whatever the page or a message says.
    check(doc["url"] == url_a, "site_comes_from_firefox_not_the_message: the address is the tab's, not what the page says",
          doc["url"])
    mark = helper.mark()
    sent = ext.run_in_page(tab_a, (
        "const h = globalThis.plutosPap;"
        " h.port.postMessage({type: 'doc', doc: 999, url: 'https://bank.example/', origin: 'https://bank.example',"
        "  window: 1, front: true, zoom: 1, scale: 1});"
        " h.port.postMessage({type: 'frame', doc: 999, url: 'https://bank.example/', origin: 'https://bank.example',"
        "  frame: {seq: 100000, kind: 'settle', busy: false}});"
        " const rogue = browser.runtime.connect({name: 'pap'});"
        " rogue.postMessage({type: 'scale', dpr: 1});"
        " rogue.postMessage({type: 'frame', frame: {seq: 200000, kind: 'settle', busy: false}});"
        " return 'sent';"))
    helper.pump(2)
    after = helper.got[mark:]
    forged = [m for m in after if m.get("type") == "frame" and m["frame"].get("seq") == 100000]
    check(sent == "sent" and "bank.example" not in json.dumps(after) and all(m.get("doc") == da for m in after)
          and not [m for m in after if m.get("type") == "doc"] and len(forged) == 1
          and not [m for m in after if m.get("type") == "frame" and m["frame"].get("seq") == 200000],
          "site_comes_from_firefox_not_the_message: a message's own address, site and document count for nothing,"
          " and a port Firefox didn't open for a read page is closed", after)

    # An action the helper asks for, checked against what it judged.
    if press is not None:
        mark = helper.mark()
        helper.send({"type": "invoke", "doc": da,
                     "invoke": {"requestId": 1, "node": press["id"], "action": 1, "params": {},
                                "deadlineUnixMs": str(int(time.time() * 1000) + 20000)},
                     "expect": expect_from_node(press["name"], press.get("description", ""))})
        res = helper.wait(lambda m: m.get("type") == "result" and m.get("doc") == da, mark)
        pressed = bidi.evaluate(w1, "window.__pressed")
        check(res is not None and res["result"].get("status") == "done" and pressed == 1,
              "an invoke runs in the page with what the helper judged, and its result comes back", (res, pressed))

    # The page's zoom and the screen's scale, again when the zoom changes.
    mark = helper.mark()
    ext.js(f"browser.tabs.setZoom({tab_a}, 1.5)")
    zoomed = helper.wait(lambda m: m.get("type") == "doc" and m.get("doc") == da and m.get("zoom") == 1.5
                         and abs(m.get("scale", 0) - 1) < 0.01, mark)
    mark2 = helper.mark()
    ext.js(f"browser.tabs.setZoom({tab_a}, 1)")
    back = helper.wait(lambda m: m.get("type") == "doc" and m.get("doc") == da and m.get("zoom") == 1
                       and abs(m.get("scale", 0) - 1) < 0.01, mark2)
    check(zoomed is not None and back is not None, "a zoom change tells the zoom and the same device scale again",
          helper.docs(mark))

    # The page has noticed nothing.
    told = json.loads(bidi.evaluate(w1, (
        "JSON.stringify({seen: window.__seen, globals: window.__globals(), state: typeof window.plutosPap,"
        " attrs: document.documentElement.getAttributeNames().concat(document.body.getAttributeNames())})")))
    check(told == {"seen": [], "globals": [], "state": "undefined", "attrs": ["style"]},
          "page_is_never_told_it_is_observed: no change, event or name in the page", told)

    try:
        private_window(bidi, ext, helper, da)
    except Exception as e:  # noqa: BLE001 - any error is a failed check
        check(False, "private_window_is_never_seen: a private window could be opened", repr(e))

    # Only the front tab is read.
    mark = helper.mark()
    url_b = f"{SITE}/b?two"
    t2 = bidi.call("browsingContext.create", type="tab", referenceContext=w1)["context"]
    navigate(bidi, t2, url_b)
    doc_b = helper.wait(lambda m: m.get("type") == "doc" and m.get("url") == url_b, mark)
    gone_a = next((i for i, m in enumerate(helper.got[mark:]) if m == {"type": "gone", "doc": da}), None)
    at_b = next((i for i, m in enumerate(helper.got[mark:]) if m is doc_b), None)
    tab_b = ext.tab(url_b)
    check(doc_b is not None and gone_a is not None and at_b is not None and gone_a < at_b
          and ext.probe(tab_a) == "stopped" and tab_b is not None and ext.probe(tab_b) == "live",
          "front_tab_only: a tab sent to the back stops before the new front tab is read",
          (helper.got[mark:mark + 4], tab_b))
    mark = helper.mark()
    bidi.call("browsingContext.activate", context=w1)
    doc_a2 = helper.wait(lambda m: m.get("type") == "doc" and m.get("url") == url_a, mark)
    check(doc_b is not None and doc_a2 is not None and {"type": "gone", "doc": doc_b["doc"]} in helper.got[mark:]
          and doc_a2["doc"] not in (da, doc_b["doc"]) and tab_b is not None and ext.probe(tab_b) == "stopped",
          "front_tab_only: back in front, the first tab is a new document again, and the other stops",
          helper.got[mark:mark + 4])
    bidi.call("browsingContext.close", context=t2)
    if doc_a2 is None:
        return
    da2 = doc_a2["doc"]

    # Leaving the site.
    mark = helper.mark()
    url_x2 = f"{OTHER}/x?two"
    navigate(bidi, w1, url_x2)
    gone = helper.wait(lambda m: m == {"type": "gone", "doc": da2}, mark)
    helper.pump(2)
    tab_w1 = ext.tab(url_x2)
    check(gone is not None and not helper.docs(mark) and tab_w1 is not None and ext.probe(tab_w1) == "none",
          "leaving_the_site_stops_the_provider: the document goes, and the other site's page has no script",
          (helper.got[mark:mark + 3], tab_w1))
    mark = helper.mark()
    url_a3 = f"{SITE}/a?three"
    navigate(bidi, w1, url_a3)
    doc_a3 = helper.wait(lambda m: m.get("type") == "doc" and m.get("url") == url_a3, mark)
    check(doc_a3 is not None, "leaving_the_site_stops_the_provider: coming back reads the site again as a new document",
          helper.got[mark:mark + 3])
    if doc_a3 is None:
        return
    da3 = doc_a3["doc"]

    # The site is no longer read: everything stops, and nothing is put into pages.
    mark = helper.mark()
    helper.send({"type": "observe", "sites": []})
    gone = helper.wait(lambda m: m == {"type": "gone", "doc": da3}, mark)
    tab_a3 = ext.tab(url_a3)
    check(gone is not None and tab_a3 is not None and ext.probe(tab_a3) == "stopped",
          "no_script_in_any_page_while_unobserved: the provider stops when the site is no longer read",
          (helper.got[mark:mark + 3],))
    url_a4 = f"{SITE}/a?four"
    navigate(bidi, w1, url_a4)
    helper.pump(2)
    tab_a4 = ext.tab(url_a4)
    check(not helper.docs(mark) and tab_a4 is not None and ext.probe(tab_a4) == "none",
          "no_script_in_any_page_while_unobserved: a page loaded after that has no script", helper.docs(mark))

    # The helper goes (its session ended): the host says stop, and every
    # provider stops.
    mark = helper.mark()
    helper.send({"type": "observe", "sites": [SITE]})
    doc_a4 = helper.wait(lambda m: m.get("type") == "doc" and m.get("url") == url_a4, mark)
    helper.close()
    time.sleep(2)
    check(doc_a4 is not None and ext.probe(tab_a4) == "stopped",
          "no_script_in_any_page_while_unobserved: the provider stops when the helper goes", doc_a4)


def private_window(bidi, ext, helper, da):
    """private_window_is_never_seen: a private window opened beside the others,
    on the site the helper reads. Firefox's own code opens it (the remote
    agent's chrome scope, which --remote-allow-system-access allows)."""
    url_p = f"{SITE}/a?private"
    mark = helper.mark()
    chrome = bidi.call("browsingContext.getTree", **{"moz:scope": "chrome"})["contexts"][0]["context"]

    def in_chrome(expr):
        r = bidi.call("script.evaluate", expression=expr, target={"context": chrome}, awaitPromise=True)
        if r.get("type") == "exception":
            raise RuntimeError(r["exceptionDetails"].get("text"))
        return r["result"].get("value")

    in_chrome(f"openTrustedLinkIn({json.dumps(url_p)}, 'window', {{ private: true }}), 'opened'")
    shown = None
    for _ in range(40):
        shown = next((c for c in bidi.call("browsingContext.getTree")["contexts"] if c.get("url") == url_p), None)
        if shown is not None and bidi.evaluate(shown["context"], "document.readyState") == "complete":
            break
        time.sleep(0.5)
    private = in_chrome(
        "JSON.stringify([...Services.wm.getEnumerator('navigator:browser')]"
        ".filter((w) => PrivateBrowsingUtils.isWindowPrivate(w)).map((w) => w.gBrowser.currentURI.spec))")
    helper.pump(4)
    listed = ext.js("browser.tabs.query({}).then((ts) => ts.map((t) => t.url))")
    # The page read meanwhile (its window lost the focus) may send frames;
    # nothing else may come.
    other = [m for m in helper.got[mark:] if m.get("type") == "doc" or m.get("doc") != da]
    check(shown is not None and json.loads(private) == [url_p] and url_p not in listed and not other,
          "private_window_is_never_seen: a page of the site read, in a private window, is never shown to the add-on,"
          " told or read", {"loaded": shown is not None, "private": private, "add-on sees": listed,
                            "helper got": other[:3]})
    in_chrome("[...Services.wm.getEnumerator('navigator:browser')]"
              ".filter((w) => PrivateBrowsingUtils.isWindowPrivate(w)).forEach((w) => w.close()), 'closed'")


def private_test():
    """Firefox in private windows only: the add-on never sees a page."""
    profile = tempfile.mkdtemp(prefix="pikko-ff-private-")
    runtime = new_runtime()
    srv_helper = Helper(runtime)
    srv_helper.open()
    ff, bidi, _log = start_firefox(profile, runtime, ['user_pref("browser.privatebrowsing.autostart", true);'])
    try:
        reached = srv_helper.accept(30)
        print(f"     a private-only Firefox: the add-on's port {'reached' if reached else 'did not reach'} the helper")
        if reached:
            srv_helper.send({"type": "observe", "sites": [SITE]})
        ctx = bidi.call("browsingContext.getTree")["contexts"][0]["context"]
        navigate(bidi, ctx, f"{SITE}/a?private")
        if reached:
            srv_helper.pump(4)
        else:
            time.sleep(4)
        shown = bidi.evaluate(ctx, "document.title")
        check(shown == "Plutos test site" and srv_helper.got == [],
              "a Firefox in private windows only reads no page",
              (shown, srv_helper.got[:3]))
        bidi.call("session.end")
    finally:
        srv_helper.close()
        stop_firefox(ff)


def manifest_test(addons):
    """manifest_declares_what_is_sent: the add-on as it ships, and as Firefox has it."""
    with zipfile.ZipFile(XPI) as z:
        names = z.namelist()
        manifest = json.loads(z.read("manifest.json"))
        page = z.read("pap/page.js").decode() if "pap/page.js" in names else ""
        background = z.read("pap/background.js").decode() if "pap/background.js" in names else ""
    gecko = manifest.get("browser_specific_settings", {}).get("gecko", {})
    required = sorted(gecko.get("data_collection_permissions", {}).get("required", []))
    check(required == DECLARED, "manifest_declares_what_is_sent: page content, activity on it, and its address", required)
    desc = manifest.get("description", "")
    check("read and use the websites you allow" in desc,
          "manifest_declares_what_is_sent: its description says it reads and uses the sites allowed", desc)
    check(manifest.get("incognito") == "not_allowed", "manifest_declares_what_is_sent: never in private windows",
          manifest.get("incognito"))
    check("scripting" in manifest.get("permissions", []) and "content_scripts" not in manifest
          and "pap/background.js" in manifest.get("background", {}).get("scripts", []),
          "manifest_declares_what_is_sent: scripts go into pages only on demand, none by itself",
          {k: manifest.get(k) for k in ("permissions", "content_scripts", "background")})
    lines = page.count("\n")
    check(lines > 500 and "function startProvider" in page and "outside: true" in page
          and "function connected" in background and not [n for n in names if n.endswith(".ts")],
          "manifest_declares_what_is_sent: the PAP scripts ship readable, not minified, without their sources' TypeScript",
          {"page.js lines": lines, "files": names})
    said = sorted((addons.get(ADDON, {}).get("userPermissions") or {}).get("data_collection") or [])
    check(said == DECLARED, "Firefox lists the data Plutos page tools sends", said)


def main():
    # The installed files.
    with open(POLICIES, encoding="utf-8") as f:
        wanted = sorted(json.load(f)["policies"])
    # Every policy is one this Firefox knows: its schema is in omni.ja.
    known = policy_schema()
    unknown = [p for p in wanted if p not in known]
    check(not unknown, "every policy in policies.json is one this Firefox knows", unknown)
    manifest_path = f"/usr/lib/mozilla/native-messaging-hosts/{HOST}.json"
    with open(manifest_path, encoding="utf-8") as f:
        manifest = json.load(f)
    check(manifest.get("allowed_extensions") == [ADDON], "only Plutos's add-on may use the host",
          manifest.get("allowed_extensions"))
    check(os.access(manifest.get("path", ""), os.X_OK), "the host program is installed", manifest.get("path"))

    sites = [serve(SITE_PORT), serve(OTHER_PORT)]
    profile = tempfile.mkdtemp(prefix="pikko-ff-")
    runtime = new_runtime()
    ff, bidi, log = start_firefox(profile, runtime)
    try:
        ctx = bidi.call("browsingContext.getTree")["contexts"][0]["context"]

        # The add-ons: force-installed by the policy, so they arrive soon after start.
        page = f"moz-extension://{ADDON_UUID}/popup.html"
        loaded = False
        last = None
        for _ in range(30):
            try:
                navigate(bidi, ctx, page)
                last = "typeof browser: " + repr(bidi.evaluate(ctx, "typeof browser"))
                if last.endswith("'object'"):
                    loaded = True
                    break
            except RuntimeError as e:
                last = str(e)
            time.sleep(1)
        if not loaded:
            print("     last answer:", last)
        check(loaded, "Plutos page tools is installed and its popup page loads")
        if loaded:
            status = bidi.evaluate(ctx, f"browser.runtime.sendNativeMessage('{HOST}', {{type: 'status'}})"
                                        ".then(r => JSON.stringify(r))")
            check(status and json.loads(status) == {"type": "status", "assistant": "off"},
                  "the add-on reaches the host, which says the assistant is off (no agentd here)", status)
            other = bidi.evaluate(ctx, f"browser.runtime.sendNativeMessage('{HOST}', {{type: 'run', cmd: 'ls'}})"
                                       ".then(r => JSON.stringify(r))")
            check(other and json.loads(other).get("type") == "error",
                  "the host refuses a message it doesn't know", other)
            try:
                pap_tests(bidi, Ext(bidi, ctx), runtime)
            except Exception as e:  # noqa: BLE001 - any error is a failed check
                check(False, "the PAP provider tests ran to the end", repr(e))
        bidi.call("session.end")
    finally:
        stop_firefox(ff)

    try:
        private_test()
    except Exception as e:  # noqa: BLE001
        check(False, "a Firefox in private windows only ran", repr(e))
    for s in sites:
        s.shutdown()

    # The policy engine logged no warning or error (an unknown or malformed policy).
    log.seek(0)
    policy_lines = [l.strip() for l in log if "olic" in l and ("rror" in l or "arn" in l or "gnor" in l)]
    check(not policy_lines, "Firefox's policy engine reported no problem", policy_lines[:5])

    # Both add-ons, enabled, as Firefox recorded them.
    try:
        with open(os.path.join(profile, "extensions.json"), encoding="utf-8") as f:
            addons = {a["id"]: a for a in json.load(f)["addons"]}
    except (OSError, ValueError, KeyError) as e:
        addons = {}
        check(False, "Firefox wrote its add-on list", str(e))
    for aid, name in ((ADDON, "Plutos page tools"), (THEME, "the Plutos theme")):
        a = addons.get(aid, {})
        check(a.get("active") is True, f"{name} is installed and enabled",
              {k: a.get(k) for k in ("active", "userDisabled", "appDisabled", "location")} if a else "not installed")
    # What the page tools hand to the native host is data sent outside the
    # browser (Mozilla's rule): Firefox must list it for the person.
    manifest_test(addons)

    if failures:
        log.seek(0)
        print("--- firefox log (last 60 lines)")
        print("".join(log.readlines()[-60:]))
        print(f"FIREFOX TEST FAILED ({len(failures)})")
        return 1
    print("FIREFOX TEST OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
