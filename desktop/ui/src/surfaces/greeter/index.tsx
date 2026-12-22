// The greeter page (SP3 Task 15): wallpaper clock and date, the people as a
// keyboard listbox of round tiles, the host's native password field under the
// picked tile (this page has no password input), Back, "Forgot your
// password?", status, an accessibility menu and Sleep / Restart / Shut down.
// Everything shown is the host's text, as text nodes only.
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import "@plutos/app/base.css";
import "./greeter.css";
import type { AccessSetting } from "../../gen/AccessSetting";
import type { GreeterPowerAction } from "../../gen/GreeterPowerAction";
import type { GreeterState } from "../../gen/GreeterState";
import type { LockAuthState } from "../../gen/LockAuthState";
import { call, on } from "../../lib/bridge";
import { Button } from "@plutos/app/components/Button";
import { Logo } from "@plutos/app/components/Logo";

// Mirrors pikko-signin-core's words.rs.
const WRONG = "That password didn't work. Try again.";
const LAYOUT_HINT = "Alt+Shift changes the keyboard layout";
const SLOT_WIDTH = 320;
const SLOT_HEIGHT = 44;

const EMPTY: GreeterState = {
  users: [],
  selected: null,
  auth: { kind: "idle" },
  notice: null,
  wifi: null,
  battery: null,
  access: { screen_reader: false, bigger_text: false, high_contrast: false },
  forgot_steps: null,
  layout: null,
  layout_count: 0,
};

function say(s: LockAuthState): string {
  switch (s.kind) {
    case "wrong":
      return WRONG;
    case "too_many_tries":
      return "Too many tries. Wait a few minutes and try again.";
    case "needs_new_password":
      return "Your password has expired. Ask an administrator to reset it.";
    case "unavailable":
      return "Plutos can't check passwords right now.";
    case "checking":
      return "Checking…";
    default:
      return "";
  }
}

const ACCESS: { setting: AccessSetting; label: string }[] = [
  { setting: "screen_reader", label: "Screen reader" },
  { setting: "bigger_text", label: "Bigger text" },
  { setting: "high_contrast", label: "High contrast" },
];
const POWER: { action: GreeterPowerAction; label: string }[] = [
  { action: "sleep", label: "Sleep" },
  { action: "restart", label: "Restart" },
  { action: "shut_down", label: "Shut down" },
];

const ignore = () => undefined;

/** The time and date from the clock, in the person's language where the browser knows it. */
function clock(now: Date): { time: string; date: string } {
  const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  const parts = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { time, date: `${get("weekday")} ${get("day")} ${get("month")}`.trim() };
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(id);
  }, []);
  const c = clock(now);
  return (
    <div class="clock">
      <p class="date" data-part="date">
        {c.date}
      </p>
      <p class="time" data-part="time">
        {c.time}
      </p>
    </div>
  );
}

function Avatar({ name, src }: { name: string; src: string | null }) {
  if (src) return <img class="avatar" src={src} alt="" width="96" height="96" />;
  const initial = Array.from(name.trim())[0] ?? "";
  return (
    <span class="avatar blank" aria-hidden="true">
      {initial}
    </span>
  );
}

function AccessMenu({ s }: { s: GreeterState }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (open) items.current[0]?.focus();
  }, [open]);

  const close = () => {
    setOpen(false);
    btn.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const n = ACCESS.length;
    const at = items.current.findIndex((r) => r === document.activeElement);
    let next = -1;
    if (e.key === "ArrowDown") next = (at + 1) % n;
    else if (e.key === "ArrowUp") next = (at - 1 + n) % n;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
    items.current[next]?.focus();
  };

  return (
    <div class="access">
      <Button
        btnRef={btn}
        data-part="access"
        aria-haspopup="menu"
        aria-expanded={open ? "true" : "false"}
        aria-controls="access-menu"
        onClick={() => (open ? close() : setOpen(true))}
      >
        Accessibility
      </Button>
      {open && (
        <div class="menu" role="menu" id="access-menu" aria-label="Accessibility" onKeyDown={onKeyDown}>
          {ACCESS.map((a, i) => {
            const on_ = s.access[a.setting];
            return (
              <button
                key={a.setting}
                type="button"
                role="menuitemcheckbox"
                class="menu-item"
                aria-checked={on_ ? "true" : "false"}
                tabIndex={-1}
                ref={(el) => {
                  items.current[i] = el;
                }}
                onClick={() => call({ call: "greeter_access", args: { setting: a.setting, on: !on_ } }).catch(ignore)}
              >
                <span class="check" aria-hidden="true">
                  {on_ ? "✓" : ""}
                </span>
                {a.label}
              </button>
            );
          })}
          {s.layout && (
            <p class="menu-note" data-part="layout">
              {`Keyboard layout: ${s.layout}`}
            </p>
          )}
          {s.layout && s.layout_count >= 2 && (
            <p class="menu-note" data-part="layout-hint">
              {LAYOUT_HINT}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function GreeterPage() {
  const [s, setS] = useState<GreeterState>(EMPTY);
  const slot = useRef<HTMLDivElement>(null);
  const placed = useRef("");
  const tiles = useRef<(HTMLLIElement | null)[]>([]);
  const [active, setActive] = useState(0);
  const canBackNow = useRef(false);

  const selected = s.users.find((u) => u.uid === s.selected) ?? null;
  const shown = selected ? [selected] : s.users;
  const canBack = selected !== null && s.users.length > 1;

  useEffect(() => {
    const offState = on("greeter", (d) => setS(d));
    const offA11y = on("a11y", (d) => {
      const root = document.documentElement;
      root.style.fontSize = `${Math.round(d.text_scale * 100)}%`;
      root.dataset.contrast = d.high_contrast ? "high" : "normal";
    });
    call({ call: "surface_ready" }).catch(ignore);
    return () => {
      offState();
      offA11y();
    };
  }, []);

  // Where the host's password field goes: under the picked tile.
  useEffect(() => {
    placed.current = "";
    const place = () => {
      const el = slot.current;
      if (!el) return;
      if (window.innerWidth < SLOT_WIDTH + 40 || window.innerHeight < 400) return;
      const r = el.getBoundingClientRect();
      const rect = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
      const key = JSON.stringify(rect);
      if (key === placed.current) return;
      placed.current = key;
      call({ call: "surface_set_native_slot", args: { slot: "password", rect } }).catch(() => {
        placed.current = "";
      });
    };
    place();
    window.addEventListener("resize", place);
    const ro = new ResizeObserver(place);
    ro.observe(document.body);
    if (slot.current) ro.observe(slot.current);
    return () => {
      window.removeEventListener("resize", place);
      ro.disconnect();
    };
  }, [selected !== null]);

  // The tiles take the keyboard while nobody is picked.
  useEffect(() => {
    if (selected === null && s.users.length > 0) {
      const i = Math.min(active, s.users.length - 1);
      tiles.current[i]?.focus();
    }
  }, [selected === null, s.users.length]);

  // Escape goes back from the password step. The flag is set while drawing,
  // so a key pressed right after the state arrives already sees it.
  canBackNow.current = canBack;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && canBackNow.current) {
        e.preventDefault();
        call({ call: "greeter_back" }).catch(ignore);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pick = (uid: number) => call({ call: "greeter_select", args: { uid } }).catch(ignore);
  const onTileKey = (e: KeyboardEvent, i: number, uid: number) => {
    const n = shown.length;
    let next = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (i + 1) % n;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (i - 1 + n) % n;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      void pick(uid);
      return;
    } else return;
    e.preventDefault();
    setActive(next);
    tiles.current[next]?.focus();
  };

  return (
    <main class="greeter">
      <h1 class="sr-only">Sign in</h1>
      <div class="brand" data-part="brand">
        <Logo size={36} wordmark play />
      </div>
      <header class="top">
        <span class="status" data-part="status">
          {s.wifi ? `Wi-Fi: ${s.wifi.ssid}` : ""}
          {s.wifi && s.battery ? " · " : ""}
          {s.battery ? `Battery ${s.battery.percent}%${s.battery.charging ? " (charging)" : ""}` : ""}
        </span>
        <AccessMenu s={s} />
      </header>

      <Clock />

      <p class="notice" data-part="notice" role="status" aria-live="polite">
        {s.notice ?? ""}
      </p>

      <ul class="people" role="listbox" aria-label="People" data-part="people">
        {shown.map((u, i) => (
          <li
            key={u.uid}
            role="option"
            class="person"
            data-part="person"
            aria-label={u.signed_in ? `${u.display} (Signed in)` : u.display}
            aria-selected={u.uid === s.selected ? "true" : "false"}
            tabIndex={selected ? -1 : i === Math.min(active, shown.length - 1) ? 0 : -1}
            ref={(el) => {
              tiles.current[i] = el;
            }}
            onClick={() => (selected ? undefined : void pick(u.uid))}
            onKeyDown={(e) => (selected ? undefined : onTileKey(e, i, u.uid))}
            onFocus={() => setActive(i)}
          >
            <span class="face">
              <Avatar name={u.display} src={u.avatar} />
              {u.signed_in && <span class="dot" role="img" aria-label="Signed in" data-part="signed-in-dot" />}
            </span>
            <span class="name" data-part="name">
              {u.display}
            </span>
          </li>
        ))}
      </ul>

      {selected && (
        <section class="password" data-part="password" aria-label={`Password for ${selected.display}`}>
          <div class="pw-slot" data-part="password-slot" ref={slot} style={{ width: `${SLOT_WIDTH}px`, height: `${SLOT_HEIGHT}px` }} />
          <p class="say" data-part="auth-say" role="status" aria-live="polite">
            {say(s.auth)}
          </p>
          <div class="row">
            {canBack && (
              <Button data-part="back" onClick={() => call({ call: "greeter_back" }).catch(ignore)}>
                Back
              </Button>
            )}
            <button
              type="button"
              class="link"
              data-part="forgot"
              aria-expanded={s.forgot_steps ? "true" : "false"}
              onClick={() => call({ call: "greeter_forgot", args: { open: s.forgot_steps === null } }).catch(ignore)}
            >
              Forgot your password?
            </button>
          </div>
          {s.forgot_steps && (
            <ol class="forgot" data-part="forgot-steps">
              {s.forgot_steps.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ol>
          )}
        </section>
      )}

      <footer class="power" data-part="power">
        {POWER.map((p) => (
          <Button key={p.action} onClick={() => call({ call: "greeter_power", args: { action: p.action } }).catch(ignore)}>
            {p.label}
          </Button>
        ))}
      </footer>
    </main>
  );
}

const root = document.getElementById("root");
if (root) {
  render(<GreeterPage />, root);
}
