// The dialog surface: small cards the shell shows by itself. The first-plug
// card (`first_plug`, firstplug.tsx), centred on a monitor plugged in for
// the first time; opened with `?kind=toast`, the unplug toast (`toast`,
// toast.tsx) at the bottom of the main display; with `?kind=power`, the
// shut-down dialog (`power`, power.tsx), centred on the main display; with
// `?kind=restart`, the restart toast (restart.tsx) at its top. Only the
// part of the surface the card covers takes clicks; Esc closes the card or
// cancels the shut-down dialog (the host sees Esc first too). The toasts
// never have the keyboard.
import { render } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import "@plutos/app/base.css";
import { startMotion } from "../../lib/motion";
import "./dialog.css";
import { call, on } from "../../lib/bridge";
import type { FirstPlugView } from "../../gen/FirstPlugView";
import type { PowerView } from "../../gen/PowerView";
import { FirstPlug } from "./firstplug";
import { Power } from "./power";
import { Restart } from "./restart";
import { Toast } from "./toast";

const KIND = new URLSearchParams(location.search).get("kind");
const IS_TOAST = KIND === "toast";
const IS_POWER = KIND === "power";
const IS_RESTART = KIND === "restart";

function Dialog() {
  const [plug, setPlug] = useState<FirstPlugView | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [power, setPower] = useState<PowerView | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const last = useRef("");

  useEffect(() => {
    const offs = [
      on("first_plug", (d) => {
        if (KIND === null) setPlug(d);
      }),
      on("toast", (d) => {
        if (IS_TOAST) setToast(d.text);
      }),
      on("power", (d) => {
        if (IS_POWER) setPower(d);
      }),
    ];
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || IS_TOAST || IS_RESTART) return;
      e.preventDefault();
      const c = IS_POWER ? ({ call: "power_cancel" } as const) : ({ call: "surface_close" } as const);
      call(c).catch(() => undefined);
    };
    window.addEventListener("keydown", onKey);
    call({ call: "surface_set_input_rects", args: { rects: [] } }).catch(() => undefined);
    call({ call: "surface_ready" }).catch(() => undefined);
    return () => {
      offs.forEach((off) => off());
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // Clicks land on the card only, wherever it is and however tall.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const report = () => {
      const r = card.getBoundingClientRect();
      const rects = [
        {
          x: Math.floor(r.left),
          y: Math.floor(r.top),
          width: Math.ceil(r.width),
          height: Math.ceil(r.height),
        },
      ];
      const key = JSON.stringify(rects);
      if (key === last.current) return;
      last.current = key;
      call({ call: "surface_set_input_rects", args: { rects } }).catch(() => undefined);
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(card);
    return () => ro.disconnect();
  }, [plug !== null, toast !== null, power !== null]);

  if (IS_RESTART) return <Restart cardRef={cardRef} />;
  if (IS_TOAST) return toast === null ? null : <Toast text={toast} cardRef={cardRef} />;
  if (IS_POWER) return power === null ? null : <Power view={power} cardRef={cardRef} />;
  if (!plug) return null;
  return <FirstPlug view={plug} cardRef={cardRef} />;
}

// Opens and closes with the host: see lib/motion.ts.
startMotion();
const root = document.getElementById("root");
if (root) {
  render(<Dialog />, root);
}
