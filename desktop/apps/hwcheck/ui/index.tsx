// The hardware check (design 9.6.2): fifteen parts of the computer, each with a
// plain verdict, "Works", "Works after a fix" or "Won't work yet". It opens once
// on the first live login and can be opened again from the app list.
//
// Everything stays on this computer: the page has no way to send anything
// anywhere. "Save results" asks the host to write a text file where the person
// chooses (the page sends no path), and "Test sleep and wake" asks first,
// because the computer goes to sleep for a few seconds.
import { useEffect, useRef, useState } from "preact/hooks";
import { startApp } from "@plutos/app";
import { onHostEvent } from "@plutos/app/appbridge";
import { Button } from "@plutos/app/components/Button";
import { hwCall } from "./src/bridge";
import type { RunReply, Row, SaveReply, VerdictKey } from "./src/replies";
import "./hwcheck.css";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A mark for each verdict, so colour is never the only difference. Read aloud as the word beside it. */
const MARK: Record<VerdictKey, string> = { works: "✓", works_after_fix: "!", wont_work_yet: "✕" };
const STYLE: Record<VerdictKey, string> = { works: "hw-works", works_after_fix: "hw-fix", wont_work_yet: "hw-wont" };

type Run = { kind: "running"; sleep: boolean; rows: Row[] } | { kind: "failed"; words: string } | { kind: "done"; rows: Row[] };

function Rows({ rows }: { rows: Row[] }) {
  return (
    <ul class="hw-list" aria-label="Parts of this computer">
      {rows.map((r) => (
        <li key={r.part} class="hw-row" data-verdict={r.verdict}>
          <span class="hw-part">{r.label}</span>
          <span class={`hw-verdict ${STYLE[r.verdict] ?? ""}`}>
            <span aria-hidden="true" class="hw-mark">
              {MARK[r.verdict] ?? ""}
            </span>
            {r.verdict_label}
          </span>
          <span class="hw-words">{r.words}</span>
        </li>
      ))}
    </ul>
  );
}

function HwCheck() {
  const [run, setRun] = useState<Run>({ kind: "running", sleep: false, rows: [] });
  const [asking, setAsking] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const notNow = useRef<HTMLButtonElement>(null);
  /** Only the newest check may fill the list. */
  const latest = useRef(0);

  const start = (sleep: boolean) => {
    const mine = ++latest.current;
    setRun({ kind: "running", sleep, rows: [] });
    setAsking(false);
    setSaved(null);
    setError(null);
    hwCall(sleep ? "run_sleep_test" : "run").then(
      (r) => {
        if (mine === latest.current) setRun({ kind: "done", rows: (r as RunReply).rows });
      },
      (e: unknown) => {
        if (mine === latest.current) setRun({ kind: "failed", words: words(e) });
      },
    );
  };

  useEffect(() => {
    heading.current?.focus();
    // Each part shows as soon as the host has looked at it.
    const stop = onHostEvent((e) => {
      const ev = e as { event?: string; data?: Row };
      if (ev.event !== "hw_row" || !ev.data) return;
      const row = ev.data;
      setRun((r) => (r.kind === "running" ? { ...r, rows: [...r.rows.filter((x) => x.part !== row.part), row] } : r));
    });
    start(false);
    return stop;
  }, []);

  // Asking first: focus lands on the safe answer.
  useEffect(() => {
    if (asking) notNow.current?.focus();
  }, [asking]);

  const save = () => {
    setSaved(null);
    setError(null);
    hwCall("save_results").then(
      (r) => setSaved((r as SaveReply).saved ? "Saved." : null),
      (e: unknown) => setError(words(e)),
    );
  };

  const running = run.kind === "running";
  const rows = run.kind === "done" ? run.rows : run.kind === "running" && run.rows.length > 0 ? run.rows : null;

  return (
    <section class="hw-screen" tabIndex={0}>
      <h1 ref={heading} tabIndex={-1} class="hw-h">
        Will Plutos work on this computer?
      </h1>
      <p class="hw-lead">Plutos has looked at each part of this computer and says what to expect.</p>
      <div role="status" aria-live="polite" class="hw-status">
        {run.kind === "running" && (
          <p>{run.sleep ? "Testing sleep and wake. The screen goes dark for a few seconds." : "Looking at this computer…"}</p>
        )}
        {run.kind === "failed" && <p class="hw-problem">{run.words}</p>}
        {saved !== null && <p class="hw-good">{saved}</p>}
      </div>
      {rows && <Rows rows={rows} />}
      <div role="alert" class="hw-status">
        {error !== null && <p class="hw-problem">{error}</p>}
      </div>
      {asking && (
        <div class="hw-ask" role="group" aria-labelledby="hw-ask-h">
          <p id="hw-ask-h">
            The computer will go to sleep for about ten seconds, then wake up. Save anything you have open first. Test it now?
          </p>
          <div class="hw-actions">
            <Button btnRef={notNow} onClick={() => setAsking(false)}>
              Not now
            </Button>
            <Button primary onClick={() => start(true)}>
              Test sleep and wake
            </Button>
          </div>
        </div>
      )}
      <div class="hw-actions">
        <Button onClick={() => start(false)} busy={running}>
          Check again
        </Button>
        <Button onClick={() => setAsking(true)} busy={running || asking}>
          Test sleep and wake
        </Button>
        <Button primary onClick={save} busy={run.kind !== "done"}>
          Save results
        </Button>
      </div>
      <p class="hw-note">Results stay on this computer.</p>
    </section>
  );
}

startApp(() => <HwCheck />);
