// "Force quit an app…" (the Pikko menu): a small dialog listing the apps
// open now, one row each with its tile and name, and a Force quit button.
//
// - Pick a row (click, or Enter or Space on it; Up and Down move), press
//   Force quit, and the dialog asks once, in place: "Force quit {name}?",
//   with Cancel (focused) and Force quit. Only that second press sends the
//   host `power_force_quit`; nothing is sent before it.
// - App names are outside text and go in as text nodes only. The page names
//   an app by the id the host listed; the host looks up its units again and
//   never touches the shell, the session, agentd or the greeter.
// - Esc closes the dialog (the bar's own listener); Cancel on the question
//   goes back to the list.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, appIconKey } from "@plutos/app/components/AppIcon";

export interface QuitApp {
  id: string;
  name: string;
}

interface Props {
  apps: QuitApp[];
  /** The app picked when it opens, if it is in the list. */
  pick: string | null;
  /** The one confirmed answer: force quit the app with this id. */
  onQuit(id: string): void;
  onClose(): void;
}

export function ForceQuit({ apps, pick, onQuit, onClose }: Props) {
  const [picked, setPicked] = useState<string | null>(apps.some((a) => a.id === pick) ? pick : null);
  const [asking, setAsking] = useState(false);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const cancel = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const sent = useRef(false);
  const app = apps.find((a) => a.id === picked);

  // Focus goes in as soon as it is drawn: the first row, Cancel on the
  // question, Done when nothing is open.
  useLayoutEffect(() => {
    if (asking) cancel.current?.focus();
    else if (apps.length === 0) done.current?.focus();
    else if (picked !== null) rows.current[apps.findIndex((a) => a.id === picked)]?.focus();
    else first.current?.focus();
  }, [asking]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  const onRowKey = (e: KeyboardEvent, i: number) => {
    const n = apps.length;
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : null;
    if (to === null) return;
    e.preventDefault();
    rows.current[((to % n) + n) % n]?.focus();
  };

  const quit = () => {
    if (!app || sent.current) return;
    sent.current = true;
    onQuit(app.id);
  };

  if (asking && app) {
    return (
      <div class="forcequit" role="alertdialog" aria-label="Force quit" aria-describedby="forcequit-note" onKeyDown={onKeyDown}>
        <h2 class="fq-title" dir="auto">{`Force quit ${app.name}?`}</h2>
        <p class="fq-note" id="forcequit-note">
          Anything in it that isn't saved is lost.
        </p>
        <div class="fq-buttons">
          <button type="button" class="fq-button" ref={cancel} onClick={() => setAsking(false)}>
            Cancel
          </button>
          <button type="button" class="fq-button danger" onClick={quit}>
            Force quit
          </button>
        </div>
      </div>
    );
  }

  return (
    <div class="forcequit" role="dialog" aria-label="Force quit an app" onKeyDown={onKeyDown}>
      <h2 class="fq-title">Force quit an app</h2>
      {apps.length === 0 ? (
        <p class="fq-note" role="status">
          No apps are open.
        </p>
      ) : (
        <>
          <p class="fq-note">If an app stops responding, pick it and force it to quit.</p>
          <ul class="fq-list" aria-label="Open apps">
            {apps.map((a, i) => {
              return (
                <li key={a.id}>
                  <button
                    type="button"
                    class="fq-row"
                    data-app={a.id}
                    aria-pressed={picked === a.id ? "true" : "false"}
                    ref={(el) => {
                      rows.current[i] = el;
                      if (i === 0) first.current = el;
                    }}
                    onClick={() => setPicked(a.id)}
                    onKeyDown={(e: KeyboardEvent) => onRowKey(e, i)}
                  >
                    <AppIcon class="fq-icon" name={a.name} icon={appIconKey(a.id)} />
                    <span class="fq-name" dir="auto">
                      {a.name}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <div class="fq-buttons">
        <button type="button" class="fq-button" ref={done} onClick={onClose}>
          {apps.length === 0 ? "Done" : "Cancel"}
        </button>
        {apps.length > 0 && (
          <button type="button" class="fq-button danger" disabled={app === undefined} onClick={() => setAsking(true)}>
            Force quit
          </button>
        )}
      </div>
    </div>
  );
}
