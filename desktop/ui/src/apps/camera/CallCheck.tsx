// Check before a call: your picture above, a microphone level, and a hint when the picture is
// dark. Nothing is recorded, saved or sent; real calls happen in the browser, which asks for the
// camera itself. There is no link or open button here.
import { useEffect, useState } from "preact/hooks";
import { onHostEvent } from "@plutos/app/appbridge";

export function CallCheck({ ready }: { ready: boolean }) {
  const [level, setLevel] = useState(0);
  const [dark, setDark] = useState(false);

  useEffect(
    () =>
      onHostEvent((e) => {
        const ev = e as { event?: string; data?: { v?: number; dark?: boolean } };
        if (ev.event === "mic_level" && typeof ev.data?.v === "number") setLevel(ev.data.v);
        if (ev.event === "picture" && typeof ev.data?.dark === "boolean") setDark(ev.data.dark);
      }),
    [],
  );

  const percent = Math.round(Math.min(1, Math.max(0, level)) * 100);
  return (
    <div class="cam-call">
      <div class="cam-meter-row">
        <span id="cam-mic-label">Microphone</span>
        <div
          class="cam-meter"
          role="meter"
          aria-labelledby="cam-mic-label"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={`${percent} percent`}
        >
          <div class="cam-meter-fill" style={{ translate: `${percent - 100}% 0` }} />
        </div>
      </div>
      <p class="cam-hint" role="status">
        {!ready
          ? "Waiting for the camera."
          : dark
            ? "Your picture is dark. Turn on a light or face a window."
            : "Say something to see the microphone move."}
      </p>
    </div>
  );
}
