// About: the system's name, the computer's hardware, how memory is used now
// and the disk. Every line is plain text from the computer; nothing is shown
// as markup. Memory is looked at again every 5 seconds while the page is open.
import { useCallback, useEffect, useState } from "preact/hooks";
import type { AboutInfoReply } from "../../../gen/apps/AboutInfoReply";
import { appCall } from "@plutos/app/appbridge";
import "./small.css";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const POLL_MS = 5000;

function Line({ name, value }: { name: string; value: string }) {
  return (
    <div class="small-row">
      <span class="small-name">{name}</span>
      <span class="small-value">{value}</span>
    </div>
  );
}

export function About() {
  const [info, setInfo] = useState<AboutInfoReply | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      appCall({ call: "about_info" }).then(
        (r) => {
          setInfo(r as AboutInfoReply);
          setError(null);
        },
        (e: unknown) => setError(words(e)),
      ),
    [],
  );

  useEffect(() => {
    void load();
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    const focus = () => void load();
    window.addEventListener("focus", focus);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener("focus", focus);
    };
  }, [load]);

  return (
    <main class="small" aria-label="About this computer">
      {error ? (
        <p class="small-error" role="alert">
          {error}
        </p>
      ) : null}
      {info ? (
        <>
          <section aria-labelledby="about-system-h">
            <h2 id="about-system-h">{info.title}</h2>
            {info.model ? <Line name="Computer" value={info.model} /> : null}
            {info.cpu ? <Line name="Processor" value={info.cpu} /> : null}
            {info.memory ? <Line name="Memory" value={info.memory} /> : null}
            {info.disk ? <Line name="Disk" value={info.disk} /> : null}
          </section>
          <section aria-labelledby="about-mem-h">
            <h2 id="about-mem-h">Memory use</h2>
            <p class="small-note" role="status" aria-live="off">
              {info.memory_words}
            </p>
          </section>
        </>
      ) : null}
    </main>
  );
}
