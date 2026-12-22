// A 0–100 slider (role "slider"): the arrow keys move it in 5% steps
// (a value off that grid snaps to it), Page Up/Down by 10, Home and End to
// the ends; a pointer drags it. It shows the value it was given until the
// user moves it, and reports each new value through `onChange`.
import { useEffect, useRef, useState } from "preact/hooks";

const STEP = 5;
const PAGE = 10;

interface Props {
  label: string;
  value: number;
  onChange(value: number): void;
}

const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)));

/** The next value on the 5% grid above (`dir` 1) or below (-1) `v`. */
export function step(v: number, dir: 1 | -1): number {
  return clamp(dir > 0 ? Math.floor(v / STEP) * STEP + STEP : Math.ceil(v / STEP) * STEP - STEP);
}

export function Slider({ label, value, onChange }: Props) {
  const [shown, setShown] = useState(clamp(value));
  // The value as last shown, for events that arrive before a redraw.
  const latest = useRef(shown);
  const dragging = useRef(false);
  const track = useRef<HTMLDivElement>(null);

  // The host's value wins, except while the user drags.
  useEffect(() => {
    if (!dragging.current) {
      latest.current = clamp(value);
      setShown(latest.current);
    }
  }, [value]);

  const move = (v: number) => {
    const next = clamp(v);
    if (next === latest.current) return;
    latest.current = next;
    setShown(next);
    onChange(next);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    let next: number | null = null;
    switch (e.key) {
      case "ArrowRight":
      case "ArrowUp":
        next = step(latest.current, 1);
        break;
      case "ArrowLeft":
      case "ArrowDown":
        next = step(latest.current, -1);
        break;
      case "PageUp":
        next = latest.current + PAGE;
        break;
      case "PageDown":
        next = latest.current - PAGE;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = 100;
        break;
    }
    if (next !== null) {
      e.preventDefault();
      move(next);
    }
  };

  const fromPointer = (e: PointerEvent) => {
    const r = track.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return;
    move(((e.clientX - r.left) / r.width) * 100);
  };

  return (
    <div
      class="slider"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={shown}
      aria-valuetext={`${shown}%`}
      aria-orientation="horizontal"
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        dragging.current = true;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        fromPointer(e);
      }}
      onPointerMove={(e) => {
        if (dragging.current) fromPointer(e);
      }}
      onPointerUp={() => {
        dragging.current = false;
      }}
      onPointerCancel={() => {
        dragging.current = false;
      }}
    >
      <div class="slider-track" ref={track}>
        <div class="slider-fill" style={{ width: `${shown}%` }} />
        <div class="slider-thumb" style={{ left: `${shown}%` }} />
      </div>
    </div>
  );
}
