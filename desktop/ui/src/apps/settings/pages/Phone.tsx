// "Control from your phone": a switch, a QR to pair another phone, the Allow
// prompt (the phone's name and a four digit code to compare), the list of
// paired phones with Remove, and "Remove all phones".
//
// The page works nothing out. The host answers every call with the whole
// state (`phone_info`'s shape) and the page asks again every second or two
// while it is shown. A phone's name is outside text: it is only ever put in
// as a text node. Until a relay and a phone page are set up the card says so
// and offers nothing.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { PhoneInfoReply } from "../../../gen/apps/PhoneInfoReply";
import type { PhoneLevel } from "../../../gen/apps/PhoneLevel";
import type { PhoneQrReply } from "../../../gen/apps/PhoneQrReply";
import { appCall } from "@plutos/app/appbridge";
import { QUIET, clock, qrPath } from "./phoneQr";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const POLL_MS = 1500;
export const NOT_AVAILABLE_LINE = "Phone control isn't available yet.";
export const STARTING_LINE = "Starting…";

export const LEVEL_LABEL: Record<PhoneLevel, string> = {
  view_only: "View only",
  view_and_approve: "View and approve",
};

function Qr({ rows }: { rows: string[] }) {
  const size = rows.length + QUIET * 2;
  return (
    <svg
      class="phone-qr"
      role="img"
      aria-label="QR code to scan with your phone"
      viewBox={`0 0 ${size} ${size}`}
      shape-rendering="crispEdges"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={qrPath(rows)} fill="#000" />
    </svg>
  );
}

export function PhoneControl() {
  const [info, setInfo] = useState<PhoneInfoReply | null>(null);
  const [qr, setQr] = useState<PhoneQrReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [left, setLeft] = useState(0);
  const live = useRef(true);

  const show = useCallback((r: unknown) => {
    if (live.current) setInfo(r as PhoneInfoReply);
  }, []);

  const load = useCallback(() => {
    appCall({ call: "phone_info" }).then(show, (e) => live.current && setError(words(e)));
  }, [show]);

  useEffect(() => {
    live.current = true;
    load();
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, POLL_MS);
    return () => {
      live.current = false;
      window.clearInterval(poll);
    };
  }, [load]);

  // The QR goes with its pairing: when the host says nobody is waiting on it
  // (used, cancelled, expired), it is gone.
  const waiting = info?.pairing.state === "waiting";
  useEffect(() => {
    if (info && !waiting) setQr(null);
  }, [info, waiting]);

  // The countdown is the host's seconds, counted down here between answers.
  const secs = info && (info.pairing.state === "waiting" || info.pairing.state === "request") ? info.pairing.expires_in : 0;
  useEffect(() => {
    setLeft(secs);
    if (secs === 0) return;
    const t = window.setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => window.clearInterval(t);
  }, [secs, info?.pairing.state]);

  /** One change: the host's words on a refusal, then the card as it is now. */
  const act = (c: Parameters<typeof appCall>[0]): Promise<unknown> => {
    setError(null);
    setBusy(true);
    return appCall(c).then(
      (r) => {
        if (live.current) setBusy(false);
        return r;
      },
      (e) => {
        if (live.current) {
          setBusy(false);
          setError(words(e));
          load();
        }
        throw e;
      },
    );
  };
  const change = (c: Parameters<typeof appCall>[0]) => void act(c).then(show, () => {});

  const pair = () =>
    void act({ call: "phone_pair_start" }).then(
      (r) => {
        if (live.current) setQr(r as PhoneQrReply);
        load();
      },
      () => {},
    );

  if (!info) {
    return (
      <section class="phone" aria-labelledby="phone-h">
        <h2 id="phone-h">Control from your phone</h2>
        {error ? (
          <p class="ai-error" role="alert">
            {error}
          </p>
        ) : (
          <p class="ai-note">Looking…</p>
        )}
      </section>
    );
  }

  const request = info.pairing.state === "request" ? info.pairing : null;
  const usable = info.available && info.on && info.running;

  return (
    <section class="phone" aria-labelledby="phone-h">
      <h2 id="phone-h">Control from your phone</h2>
      {error ? (
        <p class="ai-error" role="alert">
          {error}
        </p>
      ) : null}
      <div class="ai-row">
        <label class="ai-name" for="phone-on">
          Control from your phone
          <span class="ai-note-inline">Send tasks and answer questions from anywhere</span>
        </label>
        <input
          id="phone-on"
          type="checkbox"
          role="switch"
          data-pap-key="settings.ai.phone_control"
          disabled={!info.available || busy}
          checked={info.on}
          onChange={(e) => change({ call: "phone_set_on", args: { on: (e.target as HTMLInputElement).checked } })}
        />
      </div>
      {!info.available ? <p class="ai-note phone-unavailable">{NOT_AVAILABLE_LINE}</p> : null}
      {info.available && info.on && !info.running ? (
        <p class="ai-note" role="status">
          {STARTING_LINE}
        </p>
      ) : null}
      {info.available && !info.on ? (
        <p class="ai-note">Off. Your paired phones stay paired and can't reach this computer until you turn it on.</p>
      ) : null}

      {request ? (
        <div class="phone-allow" role="alertdialog" aria-labelledby="phone-allow-h" aria-describedby="phone-allow-d">
          <p id="phone-allow-h" class="phone-allow-h">
            <span class="phone-name">{request.name}</span> wants to control this computer.
          </p>
          <p id="phone-allow-d" class="phone-allow-d">
            Check this code: <strong class="phone-code" data-pap-secure="">{request.code}</strong>
          </p>
          <p class="ai-note">
            It must be the same on your phone. It will be able to view and approve, not more. Allow only if you just
            scanned the code yourself. {`Forgotten in ${clock(left)}.`}
          </p>
          <div class="phone-actions">
            <button type="button" class="ai-small" disabled={busy} onClick={() => change({ call: "phone_allow", args: { code: request.code } })}>
              Allow
            </button>
            <button type="button" class="ai-small" disabled={busy} onClick={() => change({ call: "phone_deny" })}>
              Deny
            </button>
          </div>
        </div>
      ) : null}

      {usable && qr && waiting ? (
        <div class="phone-qr-box">
          <Qr rows={qr.rows} />
          <p class="ai-note" id="phone-qr-note">
            Scan this with your phone's camera. It's good for 5 minutes and works once.
            <span class="phone-left" role="timer">{` ${clock(left)} left`}</span>
          </p>
          <button type="button" class="ai-small" onClick={() => change({ call: "phone_pair_cancel" })}>
            Cancel
          </button>
        </div>
      ) : null}

      {usable && !qr && !request ? (
        <div class="ai-row">
          <span class="ai-name">{info.phones.length > 0 ? "Pair another phone" : "Pair a phone"}</span>
          <button type="button" class="ai-small" disabled={busy} onClick={pair}>
            Show code…
          </button>
        </div>
      ) : null}

      {usable ? (
        info.phones.length === 0 ? (
          <p class="ai-note">No phones are paired.</p>
        ) : (
          <ul class="phone-list" aria-label="Paired phones">
            {info.phones.map((p) => (
              <li class="ai-row" key={p.id}>
                <span class="ai-name">
                  <span class="phone-name">{p.name}</span>
                  <span class="ai-note-inline">
                    {LEVEL_LABEL[p.level]}
                    {p.connected ? " · Connected now" : ""}
                  </span>
                </span>
                <button
                  type="button"
                  class="ai-small"
                  disabled={busy}
                  aria-label={`Remove ${p.name}`}
                  onClick={() => change({ call: "phone_remove", args: { id: p.id } })}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}

      {usable && info.phones.length > 0 ? (
        <div class="ai-row">
          {confirmAll ? (
            <>
              <span class="ai-name">Remove every phone and start over with a new key?</span>
              <button
                type="button"
                class="ai-small"
                disabled={busy}
                onClick={() => {
                  setConfirmAll(false);
                  change({ call: "phone_remove_all" });
                }}
              >
                Remove all
              </button>
              <button type="button" class="ai-small" onClick={() => setConfirmAll(false)}>
                Keep them
              </button>
            </>
          ) : (
            <>
              <span class="ai-name">Lost a phone, or not sure?</span>
              <button type="button" class="ai-small" onClick={() => setConfirmAll(true)}>
                Remove all phones
              </button>
            </>
          )}
        </div>
      ) : null}
      {info.available ? (
        <p class="ai-note">The relay passes your messages along but can't read them. It can see when this computer is online and how much is sent.</p>
      ) : null}
    </section>
  );
}
