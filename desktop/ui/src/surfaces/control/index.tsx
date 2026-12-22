// The control centre (board: Control), a panel at the top right of its
// screen: tiles for Wi-Fi, Bluetooth, Focus and Night light; brightness and
// sound sliders (with the output choice); "Where the AI may run"; and the
// read-only "What the AI does without asking".
//
// Every switch and slider here is the user acting directly on their own
// computer: none of it goes to the assistant. Only "Where the AI may run"
// talks to agentd (agent_set_device_only), and the tier summary is read
// from it (agent_tiers).
//
// The surface covers its screen's free area; everything outside the panel
// is a click catcher that closes it, as Esc does. The host sends `control`
// when the panel opens (`opened`) and when something changes; on each open
// the page fetches its pull-only lists again (Wi-Fi networks, the tiers).
// Network and output names are outside text: text nodes only.
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import "@plutos/app/base.css";
import { startMotion } from "../../lib/motion";
import "./control.css";
import { call, on } from "../../lib/bridge";
import type { Call } from "../../gen/Call";
import type { Event } from "../../gen/Event";
import type { TierGroup } from "../../gen/TierGroup";
import type { WifiNet } from "../../gen/WifiNet";
import { Segmented } from "@plutos/app/components/Segmented";
import { Slider } from "@plutos/app/components/Slider";
import { Tile } from "@plutos/app/components/Tile";

type ControlData = Extract<Event, { event: "control" }>["data"];
type WifiData = Extract<Event, { event: "wifi" }>["data"];

/** The board's explanation under "Where the AI may run". */
export const NOTE_HYBRID = "System jobs stay on this device. Slides, documents and new tools are made in the cloud.";
export const NOTE_DEVICE_ONLY =
  "Everything stays on this device and works offline. Making slides and tools is slower and simpler.";
const NOTE_ASSISTANT_OFF = "Plutos's assistant isn't running, so this can't be changed now.";
const TIERS_UNAVAILABLE = "Plutos's assistant isn't running, so this can't be shown now.";

const EMPTY: ControlData = {
  opened: false,
  bluetooth: null,
  focus: false,
  night_light: false,
  brightness: null,
  volume: null,
  outputs: [],
  device_only: null,
};

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isWifi(v: unknown): v is WifiData {
  const w = v as WifiData | null;
  return typeof w === "object" && w !== null && typeof w.enabled === "boolean" && Array.isArray(w.networks);
}

function isTiers(v: unknown): v is TierGroup[] {
  return Array.isArray(v) && v.every((g: TierGroup) => typeof g?.label === "string" && Array.isArray(g.actions));
}

/**
 * Sends a slider's values: one call at a time, and while one is out only
 * the newest value waits (a drag never queues a backlog of stale values).
 */
function useLatest(send: (v: number) => Promise<unknown>, onError: (e: unknown) => void) {
  const busy = useRef(false);
  const pending = useRef<number | null>(null);
  const fns = useRef({ send, onError });
  fns.current = { send, onError };
  return (v: number) => {
    if (busy.current) {
      pending.current = v;
      return;
    }
    busy.current = true;
    const run = (value: number) => {
      fns.current
        .send(value)
        .catch((e: unknown) => fns.current.onError(e))
        .finally(() => {
          const next = pending.current;
          pending.current = null;
          if (next === null) busy.current = false;
          else run(next);
        });
    };
    run(v);
  };
}

function ControlCentre() {
  const [state, setState] = useState<ControlData>(EMPTY);
  const [wifi, setWifi] = useState<WifiData | null>(null);
  /** The last Wi-Fi list was refused (no network service): nothing to switch. */
  const [wifiFailed, setWifiFailed] = useState(false);
  const [tiers, setTiers] = useState<TierGroup[] | null>(null);
  const [tiersFailed, setTiersFailed] = useState(false);
  const [networksOpen, setNetworksOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const panelRef = useRef<HTMLElement>(null);
  const firstTile = useRef<HTMLButtonElement>(null);

  const say = (e: unknown) => setNotice(message(e));

  const fetchWifi = () =>
    call({ call: "net_wifi_list" }).then(
      (v) => {
        if (isWifi(v)) setWifi(v);
        setWifiFailed(!isWifi(v));
      },
      () => {
        setWifi(null);
        setWifiFailed(true);
      },
    );
  const fetchTiers = () =>
    call({ call: "agent_tiers" }).then(
      (v) => {
        setTiers(isTiers(v) ? v : null);
        setTiersFailed(!isTiers(v));
      },
      () => {
        setTiers(null);
        setTiersFailed(true);
      },
    );

  useEffect(() => {
    const offs = [
      on("control", (d) => {
        setState(d);
        if (d.opened) {
          setNotice("");
          setNetworksOpen(false);
          void fetchWifi();
          void fetchTiers();
          firstTile.current?.focus();
        }
      }),
      on("wifi", (d) => {
        setWifi(d);
        setWifiFailed(false);
      }),
    ];
    call({ call: "surface_ready" }).catch(() => undefined);
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        void call({ call: "surface_close" }).catch(() => undefined);
      }
    };
    document.addEventListener("keydown", escape);
    return () => {
      offs.forEach((off) => off());
      document.removeEventListener("keydown", escape);
    };
  }, []);

  /** Shows `key` as `value` at once; puts it back and says why if refused. */
  const toggle = <K extends "bluetooth" | "focus" | "night_light">(key: K, value: boolean, c: Call) => {
    const before = state[key];
    setState((s) => ({ ...s, [key]: value }));
    setNotice("");
    call(c).catch((e: unknown) => {
      setState((s) => ({ ...s, [key]: before }));
      say(e);
    });
  };

  const wifiToggle = () => {
    if (!wifi) {
      void fetchWifi();
      return;
    }
    const on = !wifi.enabled;
    setWifi({ ...wifi, enabled: on });
    setNotice("");
    call({ call: "net_wifi_set_enabled", args: { on } })
      .catch((e: unknown) => say(e))
      .finally(() => void fetchWifi());
  };

  const join = (n: WifiNet) => {
    setNotice("");
    call({ call: "net_wifi_connect", args: { ap_token: n.token } }).then(
      () => {
        // Joining returns once it has started: the list is fetched again
        // while the connection comes up.
        for (const ms of [2000, 6000]) window.setTimeout(() => void fetchWifi(), ms);
      },
      (e: unknown) => {
        say(e);
        // A list that went out of date is fetched again.
        void fetchWifi();
      },
    );
  };

  const setBrightness = useLatest((percent) => call({ call: "display_set_brightness", args: { percent } }), say);
  const setVolume = useLatest((percent) => call({ call: "sound_set_volume", args: { percent } }), say);

  const setOutput = (node: number) => {
    const before = state.outputs;
    setState((s) => ({ ...s, outputs: s.outputs.map((o) => ({ ...o, default: o.node === node })) }));
    setNotice("");
    call({ call: "sound_set_output", args: { node } }).catch((e: unknown) => {
      setState((s) => ({ ...s, outputs: before }));
      say(e);
    });
  };

  const setDeviceOnly = (on: boolean) => {
    if (state.device_only === null) return;
    const before = state.device_only;
    setState((s) => ({ ...s, device_only: on }));
    setNotice("");
    call({ call: "agent_set_device_only", args: { on } }).catch((e: unknown) => {
      setState((s) => ({ ...s, device_only: before }));
      say(e);
    });
  };

  const close = () => void call({ call: "surface_close" }).catch(() => undefined);

  const active = wifi?.networks.find((n) => n.active);
  const noAdapter = wifi?.available === false;
  const switchedOff = wifi?.switched_off === true;
  const wifiDetail = !wifi
    ? wifiFailed
      ? "Not available"
      : "…"
    : noAdapter
      ? "No Wi-Fi on this computer"
      : switchedOff
        ? "Switched off"
        : !wifi.enabled
          ? "Off"
          : active
            ? active.ssid || "Hidden network"
            : "On";
  const where = state.device_only === null ? null : state.device_only ? "device" : "cloud";
  const defaultOutput = state.outputs.find((o) => o.default)?.node ?? null;

  return (
    <>
      <div
        class="catcher"
        aria-hidden="true"
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      />
      <section class="panel" ref={panelRef} aria-label="Control centre">
        <div class="tiles">
          <Tile
            name="Wi-Fi"
            detail={wifiDetail}
            on={wifi?.enabled ?? false}
            unavailable={(!wifi && wifiFailed) || noAdapter || switchedOff}
            onToggle={wifiToggle}
            btnRef={firstTile}
          >
            <button
              type="button"
              class="tile-more"
              aria-label="Choose a Wi-Fi network"
              aria-expanded={networksOpen ? "true" : "false"}
              aria-controls={networksOpen ? "networks" : undefined}
              onClick={() => {
                const open = !networksOpen;
                setNetworksOpen(open);
                if (open) {
                  void fetchWifi();
                  // The first list may be NetworkManager's cache; a scan
                  // was asked for, so look again shortly.
                  window.setTimeout(() => void fetchWifi(), 3000);
                }
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d={networksOpen ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"} />
              </svg>
            </button>
          </Tile>
          <Tile
            name="Bluetooth"
            detail={state.bluetooth === null ? "Not available" : state.bluetooth ? "On" : "Off"}
            on={state.bluetooth ?? false}
            unavailable={state.bluetooth === null}
            onToggle={() => toggle("bluetooth", !state.bluetooth, { call: "bt_set_powered", args: { on: !state.bluetooth } })}
          />
          <Tile
            name="Focus"
            detail={state.focus ? "Notifications held" : "Off"}
            on={state.focus}
            onToggle={() => toggle("focus", !state.focus, { call: "focus_set", args: { on: !state.focus } })}
          />
          <Tile
            name="Night light"
            detail={state.night_light ? "Warmer screen" : "Off"}
            on={state.night_light}
            onToggle={() =>
              toggle("night_light", !state.night_light, { call: "display_night_light", args: { on: !state.night_light } })
            }
          />
        </div>

        {networksOpen && (
          <div class="box networks" id="networks">
            {wifi && wifi.enabled && wifi.networks.length > 0 ? (
              <ul class="network-list" aria-label="Wi-Fi networks">
                {wifi.networks.map((n) => (
                  <li key={n.token}>
                    <button type="button" class="network" aria-current={n.active ? "true" : undefined} onClick={() => join(n)}>
                      <span class="network-name" dir="auto">
                        {n.ssid || "Hidden network"}
                      </span>
                      <span class="network-detail">
                        {[n.active ? "Connected" : null, n.secure ? "Secured" : "Open", `${n.strength}%`]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p class="muted">
                {noAdapter
                  ? "No Wi-Fi on this computer."
                  : switchedOff
                    ? "Wi-Fi is switched off by a key or switch on this computer."
                    : wifi && !wifi.enabled
                      ? "Wi-Fi is off."
                      : "No networks found."}
              </p>
            )}
          </div>
        )}

        <div class="box sliders">
          {state.brightness !== null && (
            <div class="slider-row">
              <span class="slider-label" aria-hidden="true">
                Brightness
              </span>
              <Slider label="Brightness" value={state.brightness} onChange={setBrightness} />
            </div>
          )}
          {state.volume !== null ? (
            <div class="slider-row">
              <span class="slider-label" aria-hidden="true">
                Sound
              </span>
              <Slider label="Sound" value={state.volume} onChange={setVolume} />
            </div>
          ) : (
            <p class="muted">No sound output.</p>
          )}
          {state.outputs.length > 1 && (
            <Segmented
              label="Sound output"
              vertical
              options={state.outputs.map((o) => ({ value: o.node, label: o.name }))}
              value={defaultOutput}
              onChange={setOutput}
            />
          )}
        </div>

        <div class="box where">
          <h2 class="box-title" id="where-title">
            Where the AI may run
          </h2>
          <Segmented
            label="Where the AI may run"
            options={[
              { value: "device", label: "This device only" },
              { value: "cloud", label: "Device + cloud" },
            ]}
            value={where}
            disabled={where === null}
            onChange={(v) => setDeviceOnly(v === "device")}
          />
          <p class="note">{where === null ? NOTE_ASSISTANT_OFF : where === "device" ? NOTE_DEVICE_ONLY : NOTE_HYBRID}</p>
        </div>

        <section class="box tiers" aria-labelledby="tiers-title">
          <h2 class="box-title" id="tiers-title">
            What the AI does without asking
          </h2>
          {tiers ? (
            <ul class="tier-list">
              {tiers.map((g) => (
                <li key={g.kind} class="tier-row">
                  <span class="tier-actions">{g.actions.length > 0 ? g.actions.join(", ") : "Nothing"}</span>
                  <span class={`tier-label ${g.kind}`}>{g.label}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p class="muted">{tiersFailed ? TIERS_UNAVAILABLE : "…"}</p>
          )}
        </section>

        <p class="notice" role="status">
          {notice}
        </p>
      </section>
    </>
  );
}

// Opens and closes with the host: see lib/motion.ts.
startMotion();
const root = document.getElementById("root");
if (root) {
  render(<ControlCentre />, root);
}
