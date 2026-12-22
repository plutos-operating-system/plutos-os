// First-run (SP3 Task 20, R18): one screen per step on a sunrise, a glass
// card with a counter ("2 of 4"), the step's content, a primary button
// (Continue, or Finish on the last screen), Skip (not on On-device model)
// and Back (not on the first screen). The host decides which steps exist
// and where the person is (`first_run`, sent whenever any of it changes);
// this page only draws that and calls Next, Back, Skip and the step's own
// choices. The cloud key is typed in the host's native field, never here.
//
// The tour is not a screen: after the last one the host takes this page
// away and the dock shows the chip.
//
// Esc does nothing: it asks nothing and keeps the state. Focus order is the
// title, the choices, the primary button, Skip, then Back. Every word from
// the host is shown as a text node.
import { render, type ComponentType } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import "@plutos/app/base.css";
import "./firstrun.css";
import type { FirstRunStep } from "../../gen/FirstRunStep";
import type { FirstRunView } from "../../gen/FirstRunView";
import { call, on } from "../../lib/bridge";
import { BringOver, BRING_OVER_TITLE } from "./steps/BringOver";
import { Key, KEY_TITLE } from "./steps/Key";
import { Model, MODEL_TITLE } from "./steps/Model";
import { Privacy, PRIVACY_TITLE } from "./steps/Privacy";
import { Logo } from "@plutos/app/components/Logo";
import type { StepProps } from "./steps/types";
import { Where, WHERE_TITLE } from "./steps/Where";

const SCREENS: Record<FirstRunStep, { title: string; Body: ComponentType<StepProps> }> = {
  where: { title: WHERE_TITLE, Body: Where },
  key: { title: KEY_TITLE, Body: Key },
  model: { title: MODEL_TITLE, Body: Model },
  privacy: { title: PRIVACY_TITLE, Body: Privacy },
  bring_over: { title: BRING_OVER_TITLE, Body: BringOver },
};

function FirstRun() {
  const [view, setView] = useState<FirstRunView | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const movingRef = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const offView = on("first_run", (d) => {
      setView(d);
      setRefused(null);
    });
    call({ call: "surface_ready" }).catch(() => undefined);
    return offView;
  }, []);

  // A new screen: the title takes the keyboard, so Tab reaches the choices next.
  useEffect(() => {
    title.current?.focus();
  }, [view?.step]);

  // Esc is kept from doing anything: nothing is asked, nothing changes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const run = (p: Promise<unknown>) => {
    p.catch((e: unknown) => setRefused(e instanceof Error ? e.message : String(e)));
  };

  /** Next, Skip or Back: one at a time, so a double press can't skip a screen. */
  const move = (c: "first_run_next" | "first_run_skip" | "first_run_back") => {
    if (movingRef.current) return;
    movingRef.current = true;
    setMoving(true);
    call({ call: c }).then(
      () => undefined,
      (e: unknown) => setRefused(e instanceof Error ? e.message : String(e)),
    ).finally(() => {
      movingRef.current = false;
      setMoving(false);
    });
  };

  if (!view) return <main class="firstrun" />;
  const screen = SCREENS[view.step];
  const last = view.index >= view.steps.length - 1;
  const error = refused ?? view.error;

  return (
    <main class="firstrun">
      <section class="panel" data-part="panel" data-step={view.step} aria-labelledby="title">
        <div class="brand" data-part="brand">
          <Logo size={32} wordmark play />
        </div>
        <p class="counter" data-part="counter">
          {`${view.index + 1} of ${view.steps.length}`}
        </p>
        <h1 id="title" class="title" data-part="title" tabIndex={-1} ref={title}>
          {screen.title}
        </h1>
        <div class="content" key={view.step}>
          <screen.Body view={view} run={run} />
        </div>
        <p class="error" data-part="error" role="alert">
          {error ?? ""}
        </p>
        <div class="actions">
          <button
            type="button"
            class="btn go"
            data-part="primary"
            aria-disabled={moving ? "true" : undefined}
            onClick={() => move("first_run_next")}
          >
            {last ? "Finish" : "Continue"}
          </button>
          {view.step !== "model" && (
            <button
              type="button"
              class="btn"
              data-part="skip"
              aria-disabled={moving ? "true" : undefined}
              onClick={() => move("first_run_skip")}
            >
              Skip
            </button>
          )}
          {view.index > 0 && (
            <button
              type="button"
              class="btn back"
              data-part="back"
              aria-disabled={moving ? "true" : undefined}
              onClick={() => move("first_run_back")}
            >
              Back
            </button>
          )}
        </div>
      </section>
    </main>
  );
}

const root = document.getElementById("root");
if (root) {
  render(<FirstRun />, root);
}
