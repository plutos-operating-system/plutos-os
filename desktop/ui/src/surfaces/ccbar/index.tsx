// The computer-control bar: while Pikko uses the computer, one centred pill
// at the top of every screen says so, with what it is doing now and the
// buttons to pause, resume or stop it. The host shows this surface on the
// first `cc_bar` that isn't hidden and frees it when it is. The text is
// outside text (plain, short, text nodes only) and a polite live region.
// While paused the host gives this surface the keyboard exclusively, and
// Esc stops the session; Esc at any other time does nothing.
import { render } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import "@plutos/app/base.css";
import "./ccbar.css";
import { call, on } from "../../lib/bridge";
import { LogoMark } from "@plutos/app/components/Logo";
import type { Event } from "../../gen/Event";
import type { Rect } from "../../gen/Rect";

type BarData = Extract<Event, { event: "cc_bar" }>["data"];

function Bar() {
  const [bar, setBar] = useState<BarData | null>(null);
  const pill = useRef<HTMLDivElement>(null);
  const resume = useRef<HTMLButtonElement>(null);
  const kind = bar?.kind;

  useEffect(() => {
    const offs = [
      on("cc_bar", (d) => setBar(d)),
      on("a11y", (d) => {
        document.documentElement.classList.toggle("reduce-motion", d.reduce_motion);
        document.documentElement.classList.toggle("high-contrast", d.high_contrast);
      }),
    ];
    call({ call: "surface_ready" }).catch(() => undefined);
    return () => offs.forEach((off) => off());
  }, []);

  // Esc stops a paused session (the host holds the keyboard for us then).
  // The state is read when the key comes, so a bar that has just gone back
  // to working never stops anything.
  const current = useRef<string | undefined>(undefined);
  current.current = kind;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || current.current !== "paused") return;
      e.preventDefault();
      call({ call: "cc_stop" }).catch(() => undefined);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Paused or waiting for the user: Resume is where the keyboard starts.
  useEffect(() => {
    if (kind === "paused" || kind === "needs_you") resume.current?.focus();
  }, [kind]);

  // Clicks land only on the pill; the rest of the surface lets them through.
  useLayoutEffect(() => {
    const el = pill.current;
    if (!el) {
      call({ call: "surface_set_input_rects", args: { rects: [] } }).catch(() => undefined);
      return;
    }
    const send = () => {
      const b = el.getBoundingClientRect();
      const r: Rect = {
        x: Math.floor(b.left),
        y: Math.floor(b.top),
        width: Math.ceil(b.width),
        height: Math.ceil(b.height),
      };
      call({ call: "surface_set_input_rects", args: { rects: [r] } }).catch(() => undefined);
    };
    send();
    const ro = new ResizeObserver(send);
    ro.observe(el);
    return () => ro.disconnect();
  }, [bar !== null]);

  if (!bar) return null;
  const waiting = bar.kind === "needs_you";
  const paused = bar.kind === "paused";
  return (
    <div class="pill" ref={pill} data-kind={bar.kind} role="group" aria-label="Computer control">
      <span class="pulse" aria-hidden="true">
        <LogoMark size={20} thinking={!waiting && !paused} />
      </span>
      <div class="words" role="status" aria-live="polite" aria-atomic="true">
        <span class="headline">{bar.text}</span>
        {bar.step !== "" && <span class="step">{bar.step}</span>}
      </div>
      {waiting || paused ? (
        <button
          type="button"
          class="ccb go"
          ref={resume}
          onClick={() => void call({ call: "cc_resume" }).catch(() => undefined)}
        >
          Resume
        </button>
      ) : (
        <button type="button" class="ccb" onClick={() => void call({ call: "cc_pause" }).catch(() => undefined)}>
          Pause
        </button>
      )}
      <button type="button" class="ccb stop" onClick={() => void call({ call: "cc_stop" }).catch(() => undefined)}>
        Stop
      </button>
    </div>
  );
}

const root = document.getElementById("root");
if (root) {
  render(<Bar />, root);
}
