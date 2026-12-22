// Wi-Fi & network: Wi-Fi and its networks, wired links, the hotspot, VPNs, the
// proxy and the metered switch. The page holds tokens the host issued for the
// list it just showed; it never sees a path, a command or a password.
//
// Joining a secured network asks nothing here: NetworkManager asks the
// desktop's own password prompt. The hotspot's password is asked in the
// host's own window. There is no password field anywhere on this page.
// Network names come from outside and are drawn as text only.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { LinkView } from "../../../gen/apps/LinkView";
import type { ProxyMode } from "../../../gen/apps/ProxyMode";
import type { SettingsEvent } from "../../../gen/apps/SettingsEvent";
import type { HiddenSecurity } from "../../../gen/apps/HiddenSecurity";
import type { WifiListReply } from "../../../gen/apps/WifiListReply";
import { appCall, onHostEvent } from "@plutos/app/appbridge";
import "./wifi.css";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

type ProxyKind = "none" | "manual" | "auto";

interface ProxyForm {
  kind: ProxyKind;
  http_host: string;
  http_port: string;
  https_host: string;
  https_port: string;
  socks_host: string;
  socks_port: string;
  pac: string;
}

const emptyProxy: ProxyForm = {
  kind: "none",
  http_host: "",
  http_port: "",
  https_host: "",
  https_port: "",
  socks_host: "",
  socks_port: "",
  pac: "",
};

function formOf(m: ProxyMode): ProxyForm {
  if (m === "none") return emptyProxy;
  if ("auto" in m) return { ...emptyProxy, kind: "auto", pac: m.auto.pac_config };
  const x = m.manual;
  const p = (n: number) => (n === 0 ? "" : String(n));
  return {
    kind: "manual",
    http_host: x.http_host,
    http_port: p(x.http_port),
    https_host: x.https_host,
    https_port: p(x.https_port),
    socks_host: x.socks_host,
    socks_port: p(x.socks_port),
    pac: "",
  };
}

/** A port as typed: empty is 0 (not used); anything else must be whole digits. */
function portOf(s: string): number {
  const t = s.trim();
  return /^\d{1,6}$/.test(t) ? Number(t) : Number.NaN;
}

function modeOf(f: ProxyForm): ProxyMode | string {
  if (f.kind === "none") return "none";
  if (f.kind === "auto") return { auto: { pac_config: f.pac.trim() } };
  const port = (p: string) => (p.trim() === "" ? 0 : portOf(p));
  const http = port(f.http_port);
  const https = port(f.https_port);
  const socks = port(f.socks_port);
  if ([http, https, socks].some((p) => Number.isNaN(p))) return "A port is a whole number from 1 to 65535.";
  return {
    manual: {
      http_host: f.http_host.trim(),
      http_port: http,
      https_host: f.https_host.trim(),
      https_port: https,
      socks_host: f.socks_host.trim(),
      socks_port: socks,
    },
  };
}

/** `pap` is the switch's key for the agent (`settings.wifi.…`). */
function Switch({ on, label, pap, onChange }: { on: boolean; label: string; pap: string; onChange(v: boolean): void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} data-pap-key={pap} class="wifi-switch" onClick={() => onChange(!on)} />
  );
}

export function Wifi() {
  const [wifi, setWifi] = useState<WifiListReply | null>(null);
  const [wired, setWired] = useState<LinkView[]>([]);
  const [vpns, setVpns] = useState<LinkView[]>([]);
  const [proxy, setProxy] = useState<ProxyForm>(emptyProxy);
  const [proxyNote, setProxyNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [hiddenName, setHiddenName] = useState("");
  const [hiddenSecurity, setHiddenSecurity] = useState<HiddenSecurity>("wpa");
  const [hotspotName, setHotspotName] = useState("Plutos hotspot");
  const timer = useRef<number | undefined>(undefined);

  const fail = useCallback((e: unknown) => setError(words(e)), []);

  const loadWifi = useCallback(
    () => appCall({ call: "net_wifi_list" }).then((r) => setWifi(r as WifiListReply), fail),
    [fail],
  );
  const loadWired = useCallback(
    () => appCall({ call: "net_wired_list" }).then((r) => setWired(r as LinkView[]), fail),
    [fail],
  );
  const loadVpn = useCallback(
    () => appCall({ call: "net_vpn_list" }).then((r) => setVpns(r as LinkView[]), fail),
    [fail],
  );
  const loadProxy = useCallback(
    () => appCall({ call: "net_proxy_get" }).then((r) => setProxy(formOf(r as ProxyMode)), fail),
    [fail],
  );

  useEffect(() => {
    void loadWifi();
    void loadWired();
    void loadVpn();
    void loadProxy();
    // A burst of changes (a scan finds many networks) becomes one refresh.
    const stop = onHostEvent((e) => {
      const ev = e as Partial<SettingsEvent>;
      const which = ev.event;
      if (which !== "wifi" && which !== "wired" && which !== "vpn" && which !== "proxy") return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        if (which === "wifi") void loadWifi();
        else if (which === "wired") void loadWired();
        else if (which === "vpn") void loadVpn();
        else void loadProxy();
      }, 250);
    });
    return () => {
      stop();
      window.clearTimeout(timer.current);
    };
  }, [loadWifi, loadWired, loadVpn, loadProxy]);

  const run = (p: Promise<unknown>, then?: () => void) => {
    setError(null);
    p.then(() => then?.(), fail);
  };

  const setEnabled = (on: boolean) =>
    run(appCall({ call: "net_wifi_set_enabled", args: { on } }), () => void loadWifi());

  const join = (token: string, name: string, secure: boolean) => {
    setNotice(secure ? `Joining ${name}. If it needs a password, Plutos will ask.` : `Joining ${name}.`);
    run(appCall({ call: "net_wifi_connect", args: { token } }));
  };

  const saveProxy = (next: ProxyForm) => {
    setProxy(next);
    const mode = modeOf(next);
    if (typeof mode === "string" && mode !== "none") {
      setProxyNote(mode);
      return;
    }
    setProxyNote(null);
    appCall({ call: "net_proxy_set", args: { mode: mode as ProxyMode } }).then(
      () => setProxyNote(null),
      (e: unknown) => setProxyNote(words(e)),
    );
  };

  const hasWifi = wifi?.has_wifi ?? true;

  return (
    <main class="wifi" aria-label="Wi-Fi and network">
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

      <section aria-labelledby="wifi-h">
        <h2 id="wifi-h">Wi-Fi</h2>
        {wifi && !wifi.has_wifi ? <p class="wifi-note">No Wi-Fi found on this computer.</p> : null}
        {wifi?.has_wifi ? (
          <div class="wifi-row">
            <span class="wifi-name">Wi-Fi</span>
            <Switch on={wifi.enabled} label="Wi-Fi" pap="settings.wifi.enabled" onChange={setEnabled} />
          </div>
        ) : null}
        {wifi?.has_wifi && wifi.switched_off ? (
          <p class="wifi-note">Wi-Fi is switched off by a key or switch on this computer.</p>
        ) : wifi?.has_wifi && !wifi.enabled ? (
          <p class="wifi-note">Wi-Fi is off.</p>
        ) : null}
        {wifi?.has_wifi && wifi.enabled ? (
          <ul role="list" aria-label="Wi-Fi networks" style="list-style:none;margin:0;padding:0">
            {wifi.networks.map((n) => (
              <li key={n.token} class="wifi-row">
                <button type="button" class="wifi-name" title={n.ssid} onClick={() => join(n.token, n.ssid, n.secure)}>
                  {n.ssid}
                </button>
                <span class="wifi-note">
                  {n.active ? "Connected" : n.saved ? "Saved" : ""}
                  {n.secure ? " · Secured" : ""}
                  {` · ${n.strength}%`}
                </span>
                {n.saved ? (
                  <>
                    <label class="wifi-note">
                      Metered{" "}
                      <Switch
                        on={n.metered}
                        label={`Metered connection for ${n.ssid}`}
                        pap={`settings.wifi.metered.${n.token}`}
                        onChange={(on) =>
                          run(appCall({ call: "net_metered_set", args: { token: n.token, on } }), () => void loadWifi())
                        }
                      />
                    </label>
                    <button
                      type="button"
                      class="wifi-small"
                      aria-label={`Forget ${n.ssid}`}
                      onClick={() =>
                        run(appCall({ call: "net_wifi_forget", args: { token: n.token } }), () => void loadWifi())
                      }
                    >
                      Forget
                    </button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {wifi?.has_wifi && wifi.saved.length > 0 ? (
        <section aria-labelledby="saved-h">
          <h2 id="saved-h">Saved networks</h2>
          <p class="wifi-note">Networks this computer joined before that aren't nearby now.</p>
          <ul role="list" aria-label="Saved networks" style="list-style:none;margin:0;padding:0">
            {wifi.saved.map((n) => (
              <li key={n.token} class="wifi-row">
                <span class="wifi-name" title={n.name}>
                  {n.name}
                </span>
                <button
                  type="button"
                  class="wifi-small"
                  aria-label={`Forget ${n.name}`}
                  onClick={() =>
                    run(appCall({ call: "net_wifi_forget", args: { token: n.token } }), () => {
                      setNotice(`Forgot ${n.name}.`);
                      void loadWifi();
                    })
                  }
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {hasWifi && wifi?.enabled && !wifi.switched_off ? (
        <section aria-labelledby="hidden-h">
          <h2 id="hidden-h">Join a hidden network</h2>
          <div class="wifi-field">
            <label for="hidden-name">Network name</label>
            <input
              id="hidden-name"
              type="text"
              maxLength={32}
              value={hiddenName}
              onInput={(e) => setHiddenName((e.target as HTMLInputElement).value)}
            />
          </div>
          <div class="wifi-field">
            <label for="hidden-security">Security</label>
            <select
              id="hidden-security"
              value={hiddenSecurity}
              onChange={(e) => setHiddenSecurity((e.target as HTMLSelectElement).value as HiddenSecurity)}
            >
              <option value="wpa">Password (Plutos will ask for it)</option>
              <option value="wpa3">Password, WPA3 only (Plutos will ask for it)</option>
              <option value="none">No password</option>
            </select>
          </div>{" "}
          <button
            type="button"
            class="wifi-small"
            onClick={() =>
              run(
                appCall({
                  call: "net_wifi_hidden",
                  args: { ssid: hiddenName, security: hiddenSecurity },
                }),
                () => setNotice("Joining. If it needs a password, Plutos will ask."),
              )
            }
          >
            Join
          </button>
        </section>
      ) : null}

      <section aria-labelledby="wired-h">
        <h2 id="wired-h">Wired</h2>
        {wired.length === 0 ? <p class="wifi-note">No wired connection saved.</p> : null}
        {wired.map((w) => (
          <div key={w.token} class="wifi-row">
            <span class="wifi-name" title={w.name}>
              {w.name}
            </span>
            <span class="wifi-note">{w.on ? "Connected" : "Not connected"}</span>
            <label class="wifi-note">
              Metered{" "}
              <Switch
                on={w.metered}
                label={`Metered connection for ${w.name}`}
                pap={`settings.wifi.wired_metered.${w.token}`}
                onChange={(on) =>
                  run(appCall({ call: "net_metered_set", args: { token: w.token, on } }), () => void loadWired())
                }
              />
            </label>
          </div>
        ))}
      </section>

      {hasWifi ? (
        <section aria-labelledby="hot-h">
          <h2 id="hot-h">Hotspot</h2>
          <div class="wifi-field">
            <label for="hot-name">Hotspot name</label>
            <input
              id="hot-name"
              type="text"
              maxLength={32}
              value={hotspotName}
              onInput={(e) => setHotspotName((e.target as HTMLInputElement).value)}
            />
          </div>
          <div class="wifi-row">
            <span class="wifi-name">Share this computer's connection</span>
            <Switch
              on={wifi?.hotspot_on ?? false}
              label="Hotspot"
              pap="settings.wifi.hotspot"
              onChange={(on) =>
                run(appCall({ call: "net_hotspot_set", args: { on, ssid: hotspotName } }), () => void loadWifi())
              }
            />
          </div>
          <p class="wifi-note">Plutos asks for the hotspot's password in its own window.</p>
        </section>
      ) : null}

      <section aria-labelledby="vpn-h">
        <h2 id="vpn-h">VPN</h2>
        {vpns.length === 0 ? <p class="wifi-note">No VPN saved.</p> : null}
        {vpns.map((v) => (
          <div key={v.token} class="wifi-row">
            <span class="wifi-name" title={v.name}>
              {v.name}
            </span>
            <Switch
              on={v.on}
              label={v.name}
              pap={`settings.wifi.vpn.${v.token}`}
              onChange={(on) =>
                run(appCall({ call: "net_vpn_set", args: { token: v.token, on } }), () => void loadVpn())
              }
            />
          </div>
        ))}
      </section>

      <section aria-labelledby="proxy-h">
        <h2 id="proxy-h">Proxy</h2>
        <div role="radiogroup" aria-label="Proxy" class="wifi-field">
          {(
            [
              ["none", "None"],
              ["manual", "Manual"],
              ["auto", "Automatic (config address)"],
            ] as [ProxyKind, string][]
          ).map(([k, label]) => (
            <label key={k}>
              <input
                type="radio"
                name="proxy"
                checked={proxy.kind === k}
                onChange={() => saveProxy({ ...proxy, kind: k })}
              />{" "}
              {label}
            </label>
          ))}
        </div>
        {proxy.kind === "manual"
          ? (["http", "https", "socks"] as const).map((k) => (
              <div key={k} class="wifi-field">
                <label for={`proxy-${k}-host`}>{k.toUpperCase()} proxy address and port</label>
                <div class="wifi-row">
                  <input
                    id={`proxy-${k}-host`}
                    type="text"
                    value={proxy[`${k}_host`]}
                    onChange={(e) => saveProxy({ ...proxy, [`${k}_host`]: (e.target as HTMLInputElement).value })}
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    size={6}
                    aria-label={`${k.toUpperCase()} proxy port`}
                    value={proxy[`${k}_port`]}
                    onChange={(e) => saveProxy({ ...proxy, [`${k}_port`]: (e.target as HTMLInputElement).value })}
                  />
                </div>
              </div>
            ))
          : null}
        {proxy.kind === "auto" ? (
          <div class="wifi-field">
            <label for="proxy-pac">Config address (http:// or https://)</label>
            <input
              id="proxy-pac"
              type="text"
              maxLength={300}
              value={proxy.pac}
              onChange={(e) => saveProxy({ ...proxy, pac: (e.target as HTMLInputElement).value })}
            />
            <span class="wifi-note">Plutos keeps this address and does not fetch it.</span>
          </div>
        ) : null}
        {proxyNote ? (
          <p class="wifi-error" role="alert">
            {proxyNote}
          </p>
        ) : null}
      </section>
    </main>
  );
}
