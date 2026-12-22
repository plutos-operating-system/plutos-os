// Displays: the screens that are plugged in, how they are arranged, the main
// display, each screen's resolution and size (scale), and the night light
// schedule. The page names a screen by the connector the host listed and a
// mode by the id it gave; it never sees a path or a command. Monitor names
// come from the monitor itself and are drawn as text only.
//
// The arrangement and the main display rows show only with two or more
// screens on. With two or more screens plugged in, each has a "Use as" list:
// extend the desktop, mirror the main display, or use only that screen (the
// same choices as the card shown when a monitor is first plugged in). A tile can be dragged, or moved from the keyboard: arrows move
// the selected tile 10 units, Home and End send it to the far left or right.
// The host snaps every position so the screens touch and never overlap.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { DisplayHeadView } from "../../../gen/apps/DisplayHeadView";
import type { DisplaysReply } from "../../../gen/apps/DisplaysReply";
import type { PrefKey } from "../../../gen/apps/PrefKey";
import type { PlugChoice } from "../../../gen/PlugChoice";
import type { PrefValue } from "../../../gen/apps/PrefValue";
import type { SettingsEvent } from "../../../gen/apps/SettingsEvent";
import { appCall, onHostEvent } from "@plutos/app/appbridge";
import "./displays.css";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** How far an arrow key moves a tile, in the desktop's own units. */
export const KEY_STEP = 10;
/** The scales a screen can have, in thousandths: 50% to 300% in quarters. */
export const SCALES: number[] = Array.from({ length: 11 }, (_, i) => 500 + i * 250);
const REFRESH_MS = 5000;
const FALLBACK_SIZE = { w: 560, h: 224 };

type Schedule = "manual" | "sunset" | "custom";

/** How a screen is used now, as the "Use as" list names it; "" while it is off. */
export function useOf(h: DisplayHeadView, heads: DisplayHeadView[]): PlugChoice | "" {
  if (!h.enabled) return "";
  if (h.mirroring) return "mirror";
  return heads.every((o) => o.name === h.name || !o.enabled) ? "only_monitor" : "extend";
}

interface Night {
  on: boolean;
  schedule: Schedule;
  from: string;
  to: string;
}

const hertz = (mhz: number): string => `${Math.round(mhz / 10) / 100} Hz`;

/** Where the tiles are drawn: a scale and an offset, held still while dragging. */
interface View {
  scale: number;
  ox: number;
  oy: number;
}

function viewOf(heads: DisplayHeadView[], w: number, h: number): View {
  const on = heads.filter((x) => x.enabled && !x.mirroring);
  if (on.length === 0) return { scale: 0.1, ox: 0, oy: 0 };
  const minX = Math.min(...on.map((x) => x.x));
  const minY = Math.min(...on.map((x) => x.y));
  const maxX = Math.max(...on.map((x) => x.x + x.width));
  const maxY = Math.max(...on.map((x) => x.y + x.height));
  const bw = maxX - minX;
  const bh = maxY - minY;
  // Room around the screens to drag one to the other side.
  const pad = Math.max(bw, bh) * 0.35;
  const scale = Math.min(w / (bw + 2 * pad), h / (bh + 2 * pad));
  return { scale, ox: (w - bw * scale) / 2 - minX * scale, oy: (h - bh * scale) / 2 - minY * scale };
}

/** `pap` is the switch's key for the agent (`settings.displays.…`). */
function Switch({ on, label, pap, onChange }: { on: boolean; label: string; pap: string; onChange(v: boolean): void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      data-pap-key={pap}
      class="displays-switch"
      onClick={() => onChange(!on)}
    />
  );
}

interface Drag {
  name: string;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  view: View;
}

function Arrangement({
  heads,
  onMove,
}: {
  heads: DisplayHeadView[];
  onMove(head: string, x: number, y: number): void;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const size = () => ({
    w: canvas.current?.clientWidth || FALLBACK_SIZE.w,
    h: canvas.current?.clientHeight || FALLBACK_SIZE.h,
  });
  const view = drag ? drag.view : viewOf(heads, size().w, size().h);
  const shown = heads.filter((x) => x.enabled && !x.mirroring);

  const key = (e: KeyboardEvent, h: DisplayHeadView) => {
    let x = h.x;
    let y = h.y;
    const minX = Math.min(...shown.map((s) => s.x));
    const maxX = Math.max(...shown.map((s) => s.x + s.width));
    if (e.key === "ArrowLeft") x -= KEY_STEP;
    else if (e.key === "ArrowRight") x += KEY_STEP;
    else if (e.key === "ArrowUp") y -= KEY_STEP;
    else if (e.key === "ArrowDown") y += KEY_STEP;
    else if (e.key === "Home") x = minX - h.width - 1;
    else if (e.key === "End") x = maxX + 1;
    else return;
    e.preventDefault();
    onMove(h.name, x, y);
  };

  return (
    <div class="displays-canvas" ref={canvas} role="group" aria-label="Screen arrangement">
      {shown.map((h) => {
        const dragging = drag?.name === h.name;
        const x = h.x + (dragging ? drag.dx : 0);
        const y = h.y + (dragging ? drag.dy : 0);
        return (
          <div
            key={h.name}
            class="displays-tile"
            role="button"
            tabIndex={0}
            data-main={h.main}
            data-dragging={dragging}
            aria-label={`${h.label}${h.main ? ", main display" : ""}. Arrow keys move it, Home and End send it to the far left or right.`}
            style={{
              left: `${x * view.scale + view.ox}px`,
              top: `${y * view.scale + view.oy}px`,
              width: `${h.width * view.scale}px`,
              height: `${h.height * view.scale}px`,
            }}
            onKeyDown={(e) => key(e, h)}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              setDrag({ name: h.name, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0, view: viewOf(heads, size().w, size().h) });
            }}
            onPointerMove={(e) => {
              if (!drag || drag.name !== h.name) return;
              setDrag({
                ...drag,
                dx: Math.round((e.clientX - drag.startX) / drag.view.scale),
                dy: Math.round((e.clientY - drag.startY) / drag.view.scale),
              });
            }}
            onPointerUp={() => {
              if (!drag || drag.name !== h.name) return;
              const { dx, dy } = drag;
              setDrag(null);
              if (dx !== 0 || dy !== 0) onMove(h.name, h.x + dx, h.y + dy);
            }}
            onPointerCancel={() => setDrag(null)}
          >
            <span>{h.label}</span>
            <span>{`${h.width} × ${h.height}`}</span>
            {h.main ? <span>Main</span> : null}
          </div>
        );
      })}
    </div>
  );
}

const prefStr = (v: unknown): string | null => {
  const p = v as Partial<{ str: string }>;
  return typeof p?.str === "string" ? p.str : null;
};
const prefBool = (v: unknown): boolean | null => {
  const p = v as Partial<{ bool: boolean }>;
  return typeof p?.bool === "boolean" ? p.bool : null;
};

const isSchedule = (s: string | null): s is Schedule => s === "manual" || s === "sunset" || s === "custom";

export function Displays() {
  const [reply, setReply] = useState<DisplaysReply | null>(null);
  const [night, setNight] = useState<Night>({ on: false, schedule: "manual", from: "21:00", to: "07:00" });
  const [error, setError] = useState<string | null>(null);
  const fail = useCallback((e: unknown) => setError(words(e)), []);

  const load = useCallback(
    () => appCall({ call: "displays_list" }).then((r) => setReply(r as DisplaysReply), fail),
    [fail],
  );

  const loadPref = useCallback((pref: PrefKey) => appCall({ call: "prefs_get", args: { pref } }), []);

  useEffect(() => {
    void load();
    void Promise.all([
      loadPref("night_light"),
      loadPref("night_light_schedule"),
      loadPref("night_light_from"),
      loadPref("night_light_to"),
    ]).then(([on, schedule, from, to]) => {
      setNight((n) => ({
        on: prefBool(on) ?? n.on,
        schedule: isSchedule(prefStr(schedule)) ? (prefStr(schedule) as Schedule) : n.schedule,
        from: prefStr(from) ?? n.from,
        to: prefStr(to) ?? n.to,
      }));
    }, fail);
    const stop = onHostEvent((e) => {
      const ev = e as Partial<SettingsEvent>;
      if (ev.event === "displays") {
        const d = (ev as Extract<SettingsEvent, { event: "displays" }>).data;
        setReply({ heads: d.heads, main: d.main, arrangeable: d.heads.filter((h) => h.enabled && !h.mirroring).length >= 2 });
      } else if (ev.event === "pref") {
        const { key, value } = (ev as Extract<SettingsEvent, { event: "pref" }>).data;
        if (key === "night_light") setNight((n) => ({ ...n, on: prefBool(value) ?? n.on }));
        else if (key === "night_light_schedule") {
          const s = prefStr(value);
          if (isSchedule(s)) setNight((n) => ({ ...n, schedule: s }));
        } else if (key === "night_light_from") setNight((n) => ({ ...n, from: prefStr(value) ?? n.from }));
        else if (key === "night_light_to") setNight((n) => ({ ...n, to: prefStr(value) ?? n.to }));
      }
    });
    // A monitor plugged in or out while the page is open.
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    const focus = () => void load();
    window.addEventListener("focus", focus);
    return () => {
      stop();
      window.clearInterval(poll);
      window.removeEventListener("focus", focus);
    };
  }, [load, loadPref, fail]);

  const change = (p: Promise<unknown>) => {
    setError(null);
    p.then((r) => setReply(r as DisplaysReply), fail);
  };

  const setPref = (pref: PrefKey, value: PrefValue, then: () => void) => {
    setError(null);
    appCall({ call: "prefs_set", args: { pref, value } }).then(then, fail);
  };

  const heads = reply?.heads ?? [];

  return (
    <main class="displays" aria-label="Displays">
      {error ? (
        <p class="displays-error" role="alert">
          {error}
        </p>
      ) : null}

      <section aria-labelledby="displays-h">
        <h2 id="displays-h">Displays</h2>
        {reply && heads.length === 0 ? <p class="displays-note">No screen found.</p> : null}
        {reply?.arrangeable ? (
          <>
            <p class="displays-note">Drag a screen to where it sits on your desk.</p>
            <Arrangement
              heads={heads}
              onMove={(head, x, y) => change(appCall({ call: "displays_set_layout", args: { head, x, y } }))}
            />
          </>
        ) : null}
      </section>

      {heads.map((h) => (
        <section key={h.name} aria-label={h.label}>
          <h3 title={h.label}>{h.label}</h3>
          {h.mirroring ? <p class="displays-note">This screen shows a copy of the main display.</p> : null}
          {heads.length >= 2 ? (
            <div class="displays-row">
              <label class="displays-name" for={`use-${h.name}`}>
                Use as
              </label>
              <select
                id={`use-${h.name}`}
                value={useOf(h, heads)}
                onChange={(e) =>
                  change(
                    appCall({
                      call: "displays_set_use",
                      args: { head: h.name, choice: (e.target as HTMLSelectElement).value as PlugChoice },
                    }),
                  )
                }
              >
                {h.enabled ? null : (
                  <option value="" disabled>
                    Off
                  </option>
                )}
                <option value="extend">Extend the desktop</option>
                <option value="mirror" disabled={h.main && h.enabled}>
                  {h.main && h.enabled ? "Mirror (choose this on the other screen)" : "Mirror the main display"}
                </option>
                <option value="only_monitor">Use only this screen</option>
              </select>
            </div>
          ) : null}
          <div class="displays-row">
            <label class="displays-name" for={`mode-${h.name}`}>
              Resolution
            </label>
            <select
              id={`mode-${h.name}`}
              value={h.mode_id}
              onChange={(e) =>
                change(
                  appCall({
                    call: "displays_set_mode",
                    args: { head: h.name, mode_id: (e.target as HTMLSelectElement).value },
                  }),
                )
              }
            >
              {h.mode_id === "" ? <option value="">Automatic</option> : null}
              {h.modes.map((m) => (
                <option key={m.id} value={m.id}>
                  {`${m.width} × ${m.height} · ${hertz(m.refresh_mhz)}${m.preferred ? " (recommended)" : ""}`}
                </option>
              ))}
            </select>
          </div>
          <div class="displays-row">
            <label class="displays-name" for={`scale-${h.name}`}>
              Size of text and things
            </label>
            <select
              id={`scale-${h.name}`}
              value={String(h.scale_milli)}
              onChange={(e) =>
                change(
                  appCall({
                    call: "displays_set_scale",
                    args: { head: h.name, scale_milli: Number((e.target as HTMLSelectElement).value) },
                  }),
                )
              }
            >
              {(SCALES.includes(h.scale_milli) ? SCALES : [...SCALES, h.scale_milli].sort((a, b) => a - b)).map((s) => (
                <option key={s} value={String(s)}>
                  {`${s / 10}%${s === h.suggested_scale_milli ? " (recommended)" : ""}`}
                </option>
              ))}
            </select>
          </div>
          {reply?.arrangeable && h.enabled && !h.mirroring ? (
            <div class="displays-row">
              <span class="displays-name">{h.main ? "This is the main display." : "Main display"}</span>
              {h.main ? null : (
                <button
                  type="button"
                  class="displays-small"
                  aria-label={`Make ${h.label} the main display`}
                  onClick={() => change(appCall({ call: "displays_make_main", args: { head: h.name } }))}
                >
                  Make main display
                </button>
              )}
            </div>
          ) : null}
        </section>
      ))}

      <section aria-labelledby="night-h">
        <h2 id="night-h">Night light</h2>
        <div class="displays-row">
          <span class="displays-name">Warmer colours now</span>
          <Switch
            on={night.on}
            label="Night light"
            pap="settings.displays.night_light"
            onChange={(on) => setPref("night_light", { bool: on }, () => setNight((n) => ({ ...n, on })))}
          />
        </div>
        <div role="radiogroup" aria-label="Night light schedule" class="displays-row">
          {(
            [
              ["manual", "Only when switched on"],
              ["sunset", "Sunset to sunrise"],
              ["custom", "Set times"],
            ] as [Schedule, string][]
          ).map(([k, label]) => (
            <label key={k}>
              <input
                type="radio"
                name="night-schedule"
                checked={night.schedule === k}
                onChange={() => setPref("night_light_schedule", { str: k }, () => setNight((n) => ({ ...n, schedule: k })))}
              />{" "}
              {label}
            </label>
          ))}
        </div>
        {night.schedule === "custom" ? (
          <div class="displays-row">
            <label for="night-from">From</label>
            <input
              id="night-from"
              type="time"
              value={night.from}
              onChange={(e) => {
                const v = (e.target as HTMLInputElement).value;
                if (v) setPref("night_light_from", { str: v }, () => setNight((n) => ({ ...n, from: v })));
              }}
            />
            <label for="night-to">Until</label>
            <input
              id="night-to"
              type="time"
              value={night.to}
              onChange={(e) => {
                const v = (e.target as HTMLInputElement).value;
                if (v) setPref("night_light_to", { str: v }, () => setNight((n) => ({ ...n, to: v })));
              }}
            />
          </div>
        ) : null}
        {night.schedule === "sunset" ? (
          <p class="displays-note">Uses sunrise and sunset for this computer's time zone. Nothing is sent anywhere.</p>
        ) : null}
      </section>
    </main>
  );
}
