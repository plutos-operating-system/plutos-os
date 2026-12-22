// The restart toast (design 9.5.2, board: Updates), opened with
// `?kind=restart` while an update needs a restart: "Restart to finish
// updating", with Now (the Restart flow: apps are asked to close first)
// and Remind me (hidden for 4 hours). It never restarts anything by
// itself and never has the keyboard: nothing here takes focus. "Tonight at
// 1 AM" waits for scheduling (sub-project 6). Now takes a click only a
// moment after the toast shows; one answer is sent.
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { call } from "../../lib/bridge";
import { Button } from "@plutos/app/components/Button";
import type { ToastChoice } from "../../gen/ToastChoice";
import { ARM_MS } from "./power";

export const RESTART_TEXT = "Restart to finish updating";

type Props = {
  cardRef: RefObject<HTMLDivElement | null>;
};

export function Restart({ cardRef }: Props) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const sent = useRef(false);

  useEffect(() => {
    const t = window.setTimeout(() => setArmed(true), ARM_MS);
    return () => window.clearTimeout(t);
  }, []);

  const answer = (choice: ToastChoice) => {
    if (sent.current || (choice === "now" && !armed)) return;
    sent.current = true;
    setBusy(true);
    call({ call: "power_restart_toast", args: { choice } }).catch(() => {
      sent.current = false;
      setBusy(false);
    });
  };

  return (
    <div class="toast top" ref={cardRef} role="status" aria-labelledby="restart-text">
      <p class="toast-text" id="restart-text">
        {RESTART_TEXT}
      </p>
      <Button
        primary
        busy={busy || !armed}
        class={armed ? undefined : "arming"}
        onClick={() => answer("now")}
      >
        Now
      </Button>
      <Button busy={busy} onClick={() => answer("remind_me")}>
        Remind me
      </Button>
    </div>
  );
}
