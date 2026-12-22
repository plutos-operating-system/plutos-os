// The test app (test-hooks builds only, never packaged): a page that holds a
// counter, so the rig can see what survives an app being hidden. The counter
// starts at a random number; it is kept with the window on every change and
// shown in the window's title ("Count N"), which the rig reads. A restored
// page takes the kept number back instead of starting a new one. Ctrl+N adds
// ten, so that the rig sees a shortcut reach the page. As every app's page, it
// gives the assistant its tree (PAP) while it is read.
//
// In Clock's place it says which alarm it was asked to show ("Alarm N"), with
// its launch or by the event `open_alarm`.
//
// F9 starts the flicker (t_pap_frames.sh): the page changes 400 times (F8: 100
// times, for a slow machine) and then stays as it is. It does so at uneven
// moments, and each change is both a colour over the whole window and
// the number it stands for, in the page's tree. A tree that says a number the
// window doesn't show yet was sent with the wrong picture. A few thousand
// spots change colour with it, so that a picture takes a while to paint.
import { useEffect, useState } from "preact/hooks";
import { onHostEvent } from "@plutos/app/appbridge";
import { Button } from "@plutos/app/components/Button";
import { type AppApi, startApp } from "@plutos/app";
import { startPap } from "@plutos/app/frame/pap";

const CHANGES: Record<string, number> = { F8: 100, F9: 400 };
const SPOTS = 3000;

/** The colour of change `n`: 6 bits of it in each of red and green, spread
 * out so that no rounding on the way to the screen changes them. */
const colour = (n: number) => `rgb(${(n & 63) * 4}, ${((n >> 6) & 63) * 4}, 128)`;

function Flicker() {
  const [n, setN] = useState(0);
  const [last, setLast] = useState(0);
  useEffect(() => {
    const start = (e: KeyboardEvent) => {
      const changes = CHANGES[e.key];
      if (changes === undefined || n !== 0) return;
      setLast(changes);
      setN(1);
    };
    document.addEventListener("keydown", start);
    return () => document.removeEventListener("keydown", start);
  }, [n]);
  useEffect(() => {
    if (n === 0 || n >= last) return;
    // 4 to 67 ms: several in one frame, and frames with none.
    const t = setTimeout(() => setN(n + 1), 4 + ((n * 37) % 64));
    return () => clearTimeout(t);
  }, [n, last]);
  if (n === 0) return <p data-pap-key="flicker">flicker 0</p>;
  return (
    <>
      <p data-pap-key="flicker">flicker {n}</p>
      <div data-pap-omit style={`position:fixed;inset:0;overflow:hidden;pointer-events:none;background:${colour(n)}`}>
        {Array.from({ length: SPOTS }, (_, i) => (
          <i
            key={i}
            style={`position:absolute;left:${(i * 17) % 400}px;top:${(i * 7) % 60}px;width:9px;height:9px;border-radius:50%;opacity:.5;background:${colour(n + i)}`}
          />
        ))}
      </div>
    </>
  );
}

function Counter({ app }: { app: AppApi }) {
  const [count, setCount] = useState(() => {
    const kept = Number.parseInt(app.restored ?? "", 10);
    return Number.isSafeInteger(kept) ? kept : 100000 + Math.floor(Math.random() * 900000);
  });
  const [alarm, setAlarm] = useState((app.launch as { alarm?: number | null } | null)?.alarm ?? null);
  useEffect(
    () =>
      onHostEvent((e) => {
        const ev = e as { event?: string; data?: { id?: number } };
        if (ev.event === "open_alarm") setAlarm(ev.data?.id ?? null);
      }),
    [],
  );
  useEffect(() => {
    app.saveState(String(count));
    app.setTitle(alarm === null ? `Count ${count}` : `Alarm ${alarm}`);
  }, [app, count, alarm]);
  useEffect(() => {
    startPap();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey || e.key.toLowerCase() !== "n") return;
      e.preventDefault();
      setCount((n) => n + 10);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <main>
      <p>Count {count}</p>
      <Button primary onClick={() => setCount((n) => n + 1)}>
        Add one
      </Button>
      <Flicker />
    </main>
  );
}

startApp((app) => <Counter app={app} />);
