// Bluetooth: the adapter's switch, the devices nearby, the paired ones, and
// pairing. The page holds tokens the host issued for the list it just showed;
// it never sees an address. Pairing follows Secure Simple Pairing: the host
// raises a prompt (`bt_prompt`) and the page shows the 6 digit code and asks
// "does it match?", or the code to type on the device, or asks for a PIN.
// Device names come from outside and are drawn as text only. Looking for
// devices starts when the page opens (the host stops it after 30 seconds or
// when the page closes).
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { BtDeviceView } from "../../../gen/apps/BtDeviceView";
import type { BtKind } from "../../../gen/apps/BtKind";
import type { BtListReply } from "../../../gen/apps/BtListReply";
import type { BtPromptView } from "../../../gen/apps/BtPromptView";
import type { SettingsEvent } from "../../../gen/apps/SettingsEvent";
import { appCall, onHostEvent } from "@plutos/app/appbridge";
import "./wifi.css";
import "./bluetooth.css";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const KIND: Record<BtKind, string> = {
  phone: "Phone",
  computer: "Computer",
  headphones: "Headphones",
  speaker: "Speaker",
  keyboard: "Keyboard",
  mouse: "Mouse",
  gamepad: "Game controller",
  watch: "Watch",
  other: "Device",
};

/** `pap` is the switch's key for the agent (`settings.bluetooth.…`). */
function Switch({ on, label, pap, onChange }: { on: boolean; label: string; pap: string; onChange(v: boolean): void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} data-pap-key={pap} class="wifi-switch" onClick={() => onChange(!on)} />
  );
}

function Prompt({ p, onAnswer }: { p: BtPromptView; onAnswer(accept: boolean, code?: string): void }) {
  const [typed, setTyped] = useState("");
  const first = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    (input.current ?? first.current)?.focus();
  }, []);
  const asks = p.kind === "ask_pin" || p.kind === "ask_code";
  const title =
    p.kind === "confirm_code"
      ? `Does this code match the one on ${p.device}?`
      : p.kind === "show_code" || p.kind === "show_pin"
        ? `Type this ${p.kind === "show_pin" ? "PIN" : "code"} on ${p.device}`
        : asks
          ? `Type the ${p.kind === "ask_pin" ? "PIN" : "code"} for ${p.device}`
          : `${p.device} wants to connect. Allow it?`;
  return (
    <div class="bt-prompt" role="alertdialog" aria-modal="false" aria-labelledby="bt-prompt-h" data-part="bt-prompt">
      <h2 id="bt-prompt-h">{title}</h2>
      {p.code ? (
        <p class="bt-code" aria-label={`Code ${p.code.split("").join(" ")}`} data-part="bt-code">
          {p.code}
        </p>
      ) : null}
      {asks ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim()) onAnswer(true, typed.trim());
          }}
        >
          <label class="wifi-note" for="bt-typed">
            {p.kind === "ask_pin" ? "PIN" : "6 digit code"}
          </label>
          <input
            id="bt-typed"
            ref={input}
            data-pap-secure=""
            type="text"
            inputMode={p.kind === "ask_code" ? "numeric" : "text"}
            maxLength={p.kind === "ask_code" ? 6 : 16}
            autocomplete="off"
            value={typed}
            onInput={(e) => setTyped((e.target as HTMLInputElement).value)}
          />
          <div class="bt-buttons">
            <button type="submit" class="wifi-small" disabled={!typed.trim()}>
              Pair
            </button>
            <button type="button" class="wifi-small" onClick={() => onAnswer(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : p.kind === "show_code" || p.kind === "show_pin" ? (
        <div class="bt-buttons">
          <button type="button" class="wifi-small" ref={first} onClick={() => onAnswer(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <div class="bt-buttons">
          <button type="button" class="wifi-small" ref={first} onClick={() => onAnswer(true)}>
            {p.kind === "confirm_code" ? "Yes, it matches" : "Allow"}
          </button>
          <button type="button" class="wifi-small" onClick={() => onAnswer(false)}>
            {p.kind === "confirm_code" ? "No" : "Don't allow"}
          </button>
        </div>
      )}
    </div>
  );
}

export function Bluetooth() {
  const [list, setList] = useState<BtListReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [prompts, setPrompts] = useState<BtPromptView[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const scanned = useRef(false);

  const fail = useCallback((e: unknown) => setError(words(e)), []);
  const load = useCallback(
    () => appCall({ call: "bt_list" }).then((r) => setList(r as BtListReply), fail),
    [fail],
  );

  useEffect(() => {
    void load();
    const stop = onHostEvent((e) => {
      const ev = e as Partial<SettingsEvent>;
      if (ev.event === "bt") {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => void load(), 250);
      } else if (ev.event === "bt_prompt") {
        const p = (ev as Extract<SettingsEvent, { event: "bt_prompt" }>).data;
        setPrompts((cur) => [...cur.filter((x) => x.id !== p.id), p]);
      } else if (ev.event === "bt_prompt_end") {
        const id = (ev as Extract<SettingsEvent, { event: "bt_prompt_end" }>).data.id;
        setPrompts((cur) => cur.filter((x) => x.id !== id));
      }
    });
    return () => {
      stop();
      window.clearTimeout(timer.current);
      void appCall({ call: "bt_scan", args: { on: false } }).catch(() => undefined);
    };
  }, [load]);

  // Look for devices once, when the page first finds Bluetooth on.
  useEffect(() => {
    if (list?.powered && !scanned.current) {
      scanned.current = true;
      void appCall({ call: "bt_scan", args: { on: true } }).catch(fail);
    }
  }, [list?.powered, fail]);

  const run = (p: Promise<unknown>, doing?: string) => {
    setError(null);
    setNotice(doing ?? null);
    p.then(() => {
      setNotice(null);
      void load();
    }, (e) => {
      setNotice(null);
      fail(e);
    });
  };

  const answer = (id: number, accept: boolean, code?: string) =>
    appCall({ call: "bt_answer", args: { id, accept, code: code ?? null } }).then(
      () => setPrompts((cur) => cur.filter((x) => x.id !== id)),
      fail,
    );

  const nearby = (list?.devices ?? []).filter((d) => !d.paired);
  const paired = (list?.devices ?? []).filter((d) => d.paired);
  const token = (d: BtDeviceView) => ({ token: d.token });

  return (
    <main class="wifi bt" aria-label="Bluetooth">
      {error ? (
        <p class="wifi-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p class="wifi-note" role="status">
          {notice}
        </p>
      ) : null}
      {prompts.map((p) => (
        <Prompt key={p.id} p={p} onAnswer={(accept, code) => void answer(p.id, accept, code)} />
      ))}

      <section aria-labelledby="bt-h">
        <h2 id="bt-h">Bluetooth</h2>
        {list && !list.has_adapter ? <p class="wifi-note">No Bluetooth found on this computer.</p> : null}
        {list?.has_adapter ? (
          <div class="wifi-row">
            <span class="wifi-name">Bluetooth</span>
            <Switch
              on={list.powered}
              label="Bluetooth"
              pap="settings.bluetooth.powered"
              onChange={(on) => {
                scanned.current = false;
                run(appCall({ call: "bt_set_powered", args: { on } }));
              }}
            />
          </div>
        ) : null}
        {list?.has_adapter && !list.powered ? <p class="wifi-note">Bluetooth is off.</p> : null}
      </section>

      {list?.has_adapter && list.powered ? (
        <>
          <section aria-labelledby="bt-paired-h">
            <h2 id="bt-paired-h">My devices</h2>
            {paired.length === 0 ? <p class="wifi-note">No paired devices.</p> : null}
            <ul role="list" aria-label="Paired devices" style="list-style:none;margin:0;padding:0">
              {paired.map((d) => (
                <li key={d.token} class="wifi-row">
                  <span class="wifi-name" title={d.name}>
                    {d.name}
                  </span>
                  <span class="wifi-note">
                    {KIND[d.kind]}
                    {d.connected ? " · Connected" : ""}
                    {d.battery !== null ? ` · ${d.battery}%` : ""}
                  </span>
                  {d.connected ? (
                    <button
                      type="button"
                      class="wifi-small"
                      aria-label={`Disconnect ${d.name}`}
                      onClick={() => run(appCall({ call: "bt_disconnect", args: token(d) }))}
                    >
                      Disconnect
                    </button>
                  ) : (
                    <button
                      type="button"
                      class="wifi-small"
                      aria-label={`Connect ${d.name}`}
                      onClick={() => run(appCall({ call: "bt_connect", args: token(d) }), `Connecting to ${d.name}.`)}
                    >
                      Connect
                    </button>
                  )}
                  <label class="wifi-note">
                    Trusted{" "}
                    <Switch
                      on={d.trusted}
                      label={`Trust ${d.name}`}
                      pap={`settings.bluetooth.trust.${d.token}`}
                      onChange={(on) => run(appCall({ call: "bt_trust", args: { token: d.token, on } }))}
                    />
                  </label>
                  <button
                    type="button"
                    class="wifi-small"
                    aria-label={`Remove ${d.name}`}
                    onClick={() => run(appCall({ call: "bt_remove", args: token(d) }))}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="bt-near-h">
            <h2 id="bt-near-h">Nearby devices</h2>
            <div class="wifi-row">
              <span class="wifi-name">{list.scanning ? "Looking for devices…" : "Not looking"}</span>
              <button
                type="button"
                class="wifi-small"
                onClick={() => run(appCall({ call: "bt_scan", args: { on: !list.scanning } }))}
              >
                {list.scanning ? "Stop" : "Look again"}
              </button>
            </div>
            <ul role="list" aria-label="Nearby devices" style="list-style:none;margin:0;padding:0">
              {nearby.map((d) => (
                <li key={d.token} class="wifi-row">
                  <span class="wifi-name" title={d.name}>
                    {d.name}
                  </span>
                  <span class="wifi-note">{KIND[d.kind]}</span>
                  <button
                    type="button"
                    class="wifi-small"
                    aria-label={`Pair with ${d.name}`}
                    onClick={() => run(appCall({ call: "bt_pair", args: token(d) }), `Pairing with ${d.name}.`)}
                  >
                    Pair
                  </button>
                </li>
              ))}
            </ul>
            {list.scanning && nearby.length === 0 ? (
              <p class="wifi-note">Make sure the device is on and in pairing mode.</p>
            ) : null}
          </section>
        </>
      ) : null}
    </main>
  );
}
