// The first-plug card (design 9.2.12, board: Screens): on a monitor plugged
// in for the first time, "Extend, mirror or use only the monitor?". The
// screens are already extended to the right (the default), so closing the
// card (Esc) keeps that. After Extend, the card offers "Monitor is on the
// left/right" and "Make monitor the main display", then Done. The
// monitor's name is outside text (its EDID), shown as text only.
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { call } from "../../lib/bridge";
import { Button } from "@plutos/app/components/Button";
import { Segmented } from "@plutos/app/components/Segmented";
import type { Call } from "../../gen/Call";
import type { FirstPlugView } from "../../gen/FirstPlugView";
import type { PlugChoice } from "../../gen/PlugChoice";
import type { Side } from "../../gen/Side";

export const QUESTION = "Extend, mirror or use only the monitor?";

const CHOICES: { choice: PlugChoice; label: string }[] = [
  { choice: "extend", label: "Extend" },
  { choice: "mirror", label: "Mirror" },
  { choice: "only_monitor", label: "Use only the monitor" },
];

const SIDES: { value: Side; label: string }[] = [
  { value: "left", label: "Monitor is on the left" },
  { value: "right", label: "Monitor is on the right" },
];

type Props = {
  view: FirstPlugView;
  cardRef: RefObject<HTMLDivElement | null>;
};

export function FirstPlug({ view, cardRef }: Props) {
  const [extended, setExtended] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // The heading takes focus when the card (or its second step) arrives,
  // never a button: a key typed for another window can't answer it.
  useEffect(() => {
    headingRef.current?.focus();
  }, [extended]);

  const send = async (c: Call, then?: () => void) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await call(c);
      then?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const head = view.head;
  return (
    <div class="card" ref={cardRef} role="dialog" aria-labelledby="plug-title" aria-describedby="plug-name">
      <p class="name" id="plug-name" dir="auto">
        {view.label}
      </p>
      {!extended ? (
        <>
          <h1 class="title" id="plug-title" ref={headingRef} tabIndex={-1}>
            {QUESTION}
          </h1>
          <p class="note">It extends your desktop until you choose.</p>
          <div class="actions">
            {CHOICES.map((c) => (
              <Button
                key={c.choice}
                primary={c.choice === "extend"}
                busy={busy}
                onClick={() =>
                  void send({ call: "displays_choose", args: { head, choice: c.choice } }, () => {
                    if (c.choice === "extend") setExtended(true);
                  })
                }
              >
                {c.label}
              </Button>
            ))}
          </div>
        </>
      ) : (
        <>
          <h1 class="title" id="plug-title" ref={headingRef} tabIndex={-1}>
            Your desktop now extends to the monitor.
          </h1>
          <Segmented
            label="Where the monitor is"
            options={SIDES}
            value={view.side}
            disabled={busy}
            onChange={(side) => void send({ call: "displays_side", args: { head, side } })}
          />
          <div class="actions">
            {view.main ? (
              <p class="main" role="status">
                Main display
              </p>
            ) : (
              <Button busy={busy} onClick={() => void send({ call: "displays_make_main", args: { head } })}>
                Make monitor the main display
              </Button>
            )}
            <Button primary busy={busy} onClick={() => void send({ call: "surface_close" })}>
              Done
            </Button>
          </div>
        </>
      )}
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
