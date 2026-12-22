// The lock screen's page, one per output: the date and time, the "While you
// slept" card (only when there is something to say), the place where the host
// draws its native password field (the page never has a password input), the
// ask box ("Ask without unlocking") and the status line.
//
// Everything shown is the host's own text, as text nodes only. Notification
// text never reaches this page: the shell holds it back and the lock gets a
// count sentence. An ask goes to the host (`lock_ask`); the answer comes back
// as `lock_reply` (Working, Done or Refused), in a polite live region. There
// is no cloud tag and no approval card: while locked agentd allows neither.
//
// Tab from the ask box goes to the password field: it is a native widget, so
// the page asks the host to move the keyboard there (`lock_focus_password`).
// Tab from there brings the keyboard to this page, and the first thing to press
// takes it.
//
// While an alarm or a timer rings the screen is blue, with Stop and Snooze
// above the password field, which stays in its place and keeps the keyboard.
// What can wait steps aside until it is answered (Ring.tsx).
import { render } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import "@plutos/app/base.css";
import "./lock.css";
import type { LockAuthState } from "../../gen/LockAuthState";
import type { LockCard } from "../../gen/LockCard";
import type { RingingView } from "../../gen/RingingView";
import type { SleptCardView } from "../../gen/SleptCardView";
import { call, on } from "../../lib/bridge";
import { Button } from "@plutos/app/components/Button";
import { Logo } from "@plutos/app/components/Logo";
import { Missed, Planet, Ring } from "./Ring";

// Mirrors pikko-signin-core's words.rs.
const WORDS = {
  wrong: "That password didn't work. Try again.",
  tooManyTries: "Too many tries. Wait a few minutes and try again.",
  needsNewPassword: "Your password has expired. Ask an administrator to reset it.",
  unavailable: "Plutos can't check passwords right now.",
  caps: "Caps Lock is on.",
};
const PLACEHOLDER = "Ask without unlocking: “pause the music”";
// The board's camera sentence waits for face sign-in (phase 3).
const STATUS = "Locked: you can ask for music, alarms and timers here. Weather is coming.";
const MIC = "Voice is coming soon";
const SLOT_WIDTH = 440;
/** While it rings: as wide as Stop and Snooze. */
const RING_WIDTH = 320;
const SLOT_HEIGHT = 48;
const MAX_ASK = 500;

function say(s: LockAuthState): string {
  switch (s.kind) {
    case "wrong":
      return WORDS.wrong;
    case "too_many_tries":
      return WORDS.tooManyTries;
    case "needs_new_password":
      return WORDS.needsNewPassword;
    case "unavailable":
      return WORDS.unavailable;
    case "checking":
      return "Checking…";
    default:
      return "";
  }
}

function replyText(c: LockCard | null): string {
  if (!c) return "";
  return c.kind === "working" ? "Working…" : c.message;
}

interface View {
  time: string;
  date: string;
  cards: SleptCardView[];
  held: string | null;
}

function LockPage() {
  const [auth, setAuth] = useState<LockAuthState>({ kind: "idle" });
  const [caps, setCaps] = useState(false);
  const [view, setView] = useState<View>({ time: "", date: "", cards: [], held: null });
  const [reply, setReply] = useState<LockCard | null>(null);
  const [text, setText] = useState("");
  const [{ rings, missed }, setRinging] = useState<RingingView>({ rings: [], missed: [] });
  const ring = rings[0];
  const quiet = missed.at(-1);
  const slot = useRef<HTMLDivElement>(null);
  const placed = useRef("");

  useEffect(() => {
    const offAuth = on("lock_auth", (d) => setAuth(d.state));
    const offCaps = on("lock_caps", (d) => setCaps(d.on));
    const offView = on("lock_view", (d) => setView(d));
    const offReply = on("lock_reply", (d) => setReply(d));
    const offRinging = on("ringing", (d) => setRinging(d));
    const place = () => {
      const el = slot.current;
      if (!el) return;
      // Not laid out yet (the window is still being sized): the resize event
      // comes later, and the host's own default spot holds the field until then.
      if (window.innerWidth < SLOT_WIDTH + 40 || window.innerHeight < 400) return;
      const r = el.getBoundingClientRect();
      const rect = {
        x: Math.round(r.x),
        y: Math.round(r.y),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
      const key = JSON.stringify(rect);
      if (key === placed.current) return;
      placed.current = key;
      call({ call: "surface_set_native_slot", args: { slot: "password", rect } }).catch(() => {
        placed.current = "";
      });
    };
    call({ call: "surface_ready" }).then(place, () => undefined);
    window.addEventListener("resize", place);
    const comes = () => {
      if (document.activeElement !== document.body) return;
      document.querySelector<HTMLElement>(".ring button, .missed button, .ask")?.focus();
    };
    // So that Tab, then Enter, always stops it, and never snoozes.
    const goes = () => (document.activeElement as HTMLElement | null)?.blur();
    window.addEventListener("focus", comes);
    window.addEventListener("blur", goes);
    const ro = new ResizeObserver(place);
    ro.observe(document.body);
    if (slot.current) ro.observe(slot.current);
    return () => {
      offAuth();
      offCaps();
      offView();
      offReply();
      offRinging();
      window.removeEventListener("resize", place);
      window.removeEventListener("focus", comes);
      window.removeEventListener("blur", goes);
      ro.disconnect();
    };
  }, []);

  const focusPassword = () => {
    call({ call: "lock_focus_password" }).catch(() => undefined);
  };
  // The button that had the keyboard is gone, or the ask box stepped aside with it: the password
  // field takes it.
  const answerable = `${ring?.id} ${quiet?.id}`;
  const before = useRef(answerable);
  useLayoutEffect(() => {
    if (before.current === answerable) return;
    before.current = answerable;
    const at = document.activeElement;
    const lost = at === document.body || (ring && at?.closest('[data-part="ask-box"]'));
    if (document.hasFocus() && lost) focusPassword();
  }, [answerable]);
  const submit = () => {
    const t = text.trim();
    if (!t) return;
    setText("");
    setReply(null);
    call({ call: "lock_ask", args: { text: t } }).catch(() => undefined);
  };

  return (
    <main
      class={ring ? "lock ringing" : "lock"}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('[data-part="ask-box"]')) focusPassword();
      }}
    >
      {ring && <Planet />}
      <h1 class="sr-only">Locked</h1>
      {/* Both are there before anything is said, so a screen reader hears the change. */}
      <p class="sr-only" role="alert">
        {ring && `${ring.label}, ${ring.time}. Press Tab, then Enter, to stop it.`}
      </p>
      <p class="sr-only" role="status">
        {!ring && quiet && `${quiet.text} Press Tab, then Enter, to close this.`}
      </p>
      <div class="brand" data-part="brand">
        <Logo size={32} wordmark />
      </div>
      <header class="clock">
        <p class="date" data-part="date">
          {ring?.kind === "timer" ? ring.label : view.date}
        </p>
        <p class="time" data-part="time">
          {view.time}
        </p>
      </header>

      <div class="zone">
        {ring ? (
          <Ring ring={ring} toPassword={focusPassword} />
        ) : (
          <>
            <Missed missed={missed} />
            {view.cards.length > 0 && (
              <section class="slept glass" data-part="slept" aria-labelledby="slept-label">
                <h2 class="label" id="slept-label">
                  While you slept
                </h2>
                {view.cards.map((c, i) => (
                  <p class="slept-card" data-part="slept-card" data-kind={c.kind} key={`${c.kind}-${i}`}>
                    {c.text}
                  </p>
                ))}
              </section>
            )}
            {view.held && (
              <p class="held" data-part="held">
                {view.held}
              </p>
            )}
          </>
        )}
      </div>

      <div
        class="pw-slot glass"
        data-part="password-slot"
        ref={slot}
        style={{ width: `${ring ? RING_WIDTH : SLOT_WIDTH}px`, height: `${SLOT_HEIGHT}px` }}
      />
      <p class="say" data-part="auth-say" role="status">
        {say(auth)}
      </p>
      <p class="caps" data-part="caps">
        {caps ? WORDS.caps : ""}
      </p>

      <div class="ask-box glass" data-part="ask-box">
        <input
          type="text"
          class="ask"
          aria-label="Ask without unlocking"
          placeholder={PLACEHOLDER}
          maxLength={MAX_ASK}
          autocomplete="off"
          spellcheck={false}
          value={text}
          onInput={(e) => setText((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            } else if (e.key === "Tab") {
              // The password field is native: the host moves the keyboard there.
              e.preventDefault();
              focusPassword();
            }
          }}
        />
        <Button class="mic" busy tabIndex={-1} aria-label={MIC} title={MIC}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
            <rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke="currentColor" stroke-width="1.8" />
            <path
              d="M5 11a7 7 0 0 0 14 0M12 18v3"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
            />
          </svg>
        </Button>
      </div>
      <p class="reply" data-part="reply" aria-live="polite" dir="auto">
        {replyText(reply)}
      </p>

      <p class="status" data-part="status">
        {STATUS}
      </p>
    </main>
  );
}

const root = document.getElementById("root");
if (root) {
  render(<LockPage />, root);
}
