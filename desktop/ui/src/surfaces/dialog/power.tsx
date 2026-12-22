// The shut-down dialog (design 9.5.3, board: Updates), opened with
// `?kind=power`. First the question (design 9.2.8: Restart, Shut down and
// Log out ask first): "Shut down now?", with Cancel focused and Shut down
// armed a moment later; nothing is asked to close before it is answered.
// Then, 10 seconds after Shut down (or Restart, or Log out) asked every app
// to close, the apps still open (at most 8, then "and N more"), what holds the computer up
// ("Firefox is downloading"), with "Shut down anyway" and Cancel, and
// "Update and shut down" when an update is ready. App names and the busy
// lines are outside text, made plain by the host and shown as text only.
//
// Cancel has the keyboard's focus, so Enter or Space typed for another
// window can only cancel; Esc is Cancel too (the host sees it first). The
// buttons that go ahead are unavailable for a moment each time what the
// dialog shows changes, and a click on them counts only when it started on
// this dialog as shown. One answer is sent per dialog.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { call } from "../../lib/bridge";
import { Button } from "@plutos/app/components/Button";
import type { Call } from "../../gen/Call";
import type { PowerAction } from "../../gen/PowerAction";
import type { PowerView } from "../../gen/PowerView";

/** The going-ahead buttons take a click this long after a change. */
export const ARM_MS = 600;

const WORDS: Record<PowerAction, { verb: string; doing: string }> = {
  shut_down: { verb: "Shut down", doing: "shut down" },
  restart: { verb: "Restart", doing: "restart" },
  log_out: { verb: "Log out", doing: "log out" },
  lock: { verb: "Lock", doing: "lock" },
  sleep: { verb: "Sleep", doing: "sleep" },
  switch_user: { verb: "Switch user", doing: "switch user" },
};

export function powerTitle(v: PowerView): string {
  if (v.ask) return `${WORDS[v.action].verb} now?`;
  return v.apps.length > 0 ? "These apps are still open" : `Before you ${WORDS[v.action].doing}`;
}

/** What the question says below its title. */
export const ASK_NOTE = "Plutos asks each app to close first. Apps with unsaved work can ask you to save it.";

/** "Update and shut down" restarts to install first; it says so. */
function updateLabel(action: PowerAction): string {
  return action === "shut_down"
    ? "Update and shut down (restarts to install first)"
    : `Update and ${WORDS[action].doing}`;
}

type Props = {
  view: PowerView;
  cardRef: RefObject<HTMLDivElement | null>;
};

export function Power({ view, cardRef }: Props) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const sent = useRef(false);
  // What the dialog showed when a press started on it.
  const pressed = useRef<string | null>(null);
  const key = JSON.stringify(view);

  // Each change shows something new: the going-ahead buttons arm again.
  useLayoutEffect(() => {
    setArmed(false);
    const t = window.setTimeout(() => setArmed(true), ARM_MS);
    return () => window.clearTimeout(t);
  }, [key]);

  // Cancel has the focus when the dialog shows, and again when the
  // question turns into the list; a new stage takes a new answer.
  useLayoutEffect(() => {
    sent.current = false;
    setBusy(false);
    setError(null);
    cancelRef.current?.focus();
  }, [view.ask]);

  const send = (c: Call) => {
    if (sent.current) return;
    sent.current = true;
    setBusy(true);
    setError(null);
    call(c).catch((e: unknown) => {
      // Refused (too soon, out of date): it may be answered again.
      sent.current = false;
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    });
  };

  /** A going-ahead click: armed, and (for a pointer) pressed on this view. */
  const go = (e: MouseEvent, c: Call) => {
    if (!armed) return;
    if (e.detail > 0 && pressed.current !== key) return;
    send(c);
  };

  const { verb } = WORDS[view.action];
  const held = view.apps.length > 0 || view.busy.length > 0;
  const force = view.ask ? verb : held ? `${verb} anyway` : `${verb} without updating`;
  const title = powerTitle(view);
  return (
    <div
      class="card power"
      ref={cardRef}
      role="alertdialog"
      aria-modal="false"
      aria-labelledby="power-title"
      onPointerDown={() => {
        pressed.current = key;
      }}
    >
      <h1 class="title" id="power-title">
        {title}
      </h1>
      {view.ask && <p class="note">{ASK_NOTE}</p>}
      {view.apps.length > 0 && (
        <ul class="lines" aria-label="Apps still open">
          {view.apps.map((a, i) => (
            <li key={`a${i}`} dir="auto">
              {a}
            </li>
          ))}
          {view.more > 0 && <li class="more">{`and ${view.more} more`}</li>}
        </ul>
      )}
      {view.busy.length > 0 && (
        <ul class="lines busy" aria-label="Busy now">
          {view.busy.map((b, i) => (
            <li key={`b${i}`} dir="auto">
              {b}
            </li>
          ))}
        </ul>
      )}
      {view.update && <p class="note">An update is ready to install.</p>}
      <div class="actions">
        <Button btnRef={cancelRef} busy={busy} onClick={() => send({ call: "power_cancel" })}>
          Cancel
        </Button>
        <Button
          primary
          busy={busy || !armed}
          class={armed ? undefined : "arming"}
          onClick={(e) => go(e, { call: "power_confirm" })}
        >
          {force}
        </Button>
        {view.update && (
          <Button
            busy={busy || !armed}
            class={armed ? undefined : "arming"}
            onClick={(e) => go(e, { call: "power_update_and", args: { action: view.action } })}
          >
            {updateLabel(view.action)}
          </Button>
        )}
      </div>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
