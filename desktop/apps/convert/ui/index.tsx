// "Make Pikko your desktop" (design 9.6.7): six screens in order, what changes
// and what stays, checks, snapshot, Convert, progress, done with "Restart into
// Pikko"; and a failure screen that says what was undone.
//
// The page keeps no secret and has no password field anywhere: Convert asks the
// host to start the helper, and Ubuntu's own window asks for the password. The
// page then reads the helper's progress (Status, once a second). Everything the
// host says is shown as text, never as markup.
import { useEffect, useRef, useState } from "preact/hooks";
import { startApp } from "@plutos/app";
import { convertCall } from "./src/bridge";
import type { ConvertStatus } from "./src/gen/ConvertStatus";
import type { PreflightReply, Progress, StatusReply } from "./src/gen/replies";
import { Changes } from "./screens/Changes";
import { Checks, type ChecksState } from "./screens/Checks";
import { Convert } from "./screens/Convert";
import { Done } from "./screens/Done";
import { Failed } from "./screens/Failed";
import { ProgressScreen } from "./screens/ProgressScreen";
import { Snapshot } from "./screens/Snapshot";
import "./convert.css";

/** How often progress is read, in milliseconds. */
export const POLL_MS = 1000;
/** After this long with no progress, offer to ask for the password again. */
export const SLOW_MS = 20_000;

type Screen = "changes" | "checks" | "snapshot" | "convert" | "progress" | "done" | "failed";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function Convertor() {
  const [screen, setScreen] = useState<Screen>("changes");
  const [checks, setChecks] = useState<ChecksState>({ kind: "running" });
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [slow, setSlow] = useState(false);
  const [status, setStatus] = useState<ConvertStatus | null>(null);
  const [failedWords, setFailedWords] = useState("");
  /** The progress line that was already there before Convert was pressed (an earlier run's). */
  const baseline = useRef<string | null>(null);
  /** The progress screen is waiting for an undo to finish, not a switch. */
  const undoing = useRef(false);

  const reply = checks.kind === "done" ? checks.reply : null;
  const blocked = reply === null || !reply.ok || reply.refusals.length > 0;

  const runChecks = () => {
    setChecks({ kind: "running" });
    convertCall("preflight").then(
      (r) => setChecks({ kind: "done", reply: r as PreflightReply }),
      (e: unknown) => setChecks({ kind: "failed", words: words(e) }),
    );
  };

  useEffect(runChecks, []);

  const readStatus = async (): Promise<StatusReply | null> => {
    try {
      return (await convertCall("status")) as StatusReply;
    } catch (e) {
      setError(words(e));
      return null;
    }
  };

  const start = async () => {
    if (blocked || starting) return;
    setStarting(true);
    setError(null);
    const before = await readStatus();
    baseline.current = before?.progress ? JSON.stringify(before.progress) : null;
    try {
      await convertCall("start");
      setProgress(null);
      setSlow(false);
      setScreen("progress");
    } catch (e) {
      setError(words(e));
    } finally {
      setStarting(false);
    }
  };

  // While the progress screen shows: read progress and the journal until it ends.
  useEffect(() => {
    if (screen !== "progress") return;
    const began = Date.now();
    let stopped = false;
    const tick = async () => {
      const r = await readStatus();
      if (stopped || r === null) return;
      setStatus(r.status);
      if (undoing.current) {
        if (r.status.state === "Undone") {
          undoing.current = false;
          setScreen("failed");
        }
        return;
      }
      // The helper empties the progress file when it starts, so once the old line
      // is gone (or changed) any line that comes back is this run's.
      const line = r.progress === null ? null : JSON.stringify(r.progress);
      if (line !== baseline.current) baseline.current = null;
      const fresh = r.progress !== null && baseline.current === null;
      if (fresh && r.progress) {
        setProgress(r.progress);
        if (r.progress.failed) {
          setFailedWords(r.progress.words);
          setScreen("failed");
          return;
        }
      }
      if (fresh && r.status.state === "Applied") {
        setScreen("done");
        return;
      }
      if (!fresh && Date.now() - began > SLOW_MS) setSlow(true);
    };
    const timer = window.setInterval(() => void tick(), POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [screen]);

  const restart = () => {
    setError(null);
    convertCall("restart").catch((e: unknown) => setError(words(e)));
  };

  const undo = () => {
    setError(null);
    convertCall("undo").then(
      () => {
        // The helper undoes with its own password prompt; wait for the record to say so.
        undoing.current = true;
        setProgress(null);
        setSlow(false);
        setScreen("progress");
      },
      (e: unknown) => setError(words(e)),
    );
  };

  const again = () => {
    setProgress(null);
    setStatus(null);
    setError(null);
    setScreen("changes");
    runChecks();
  };

  switch (screen) {
    case "changes":
      return <Changes onNext={() => setScreen("checks")} />;
    case "checks":
      return (
        <Checks state={checks} onRecheck={runChecks} onNext={() => setScreen("snapshot")} onBack={() => setScreen("changes")} />
      );
    case "snapshot":
      return <Snapshot canTake={reply?.snapshots === true} onNext={() => setScreen("convert")} onBack={() => setScreen("checks")} />;
    case "convert":
      return (
        <Convert blocked={blocked} starting={starting} error={error} onConvert={() => void start()} onBack={() => setScreen("snapshot")} />
      );
    case "progress":
      return <ProgressScreen progress={progress} slow={slow} onTryAgain={() => (undoing.current ? undo() : void start())} />;
    case "done":
      return <Done snapshot={status?.snapshot ?? null} error={error} onRestart={restart} />;
    case "failed":
      return <Failed words={failedWords} status={status} error={error} onUndo={undo} onBack={again} />;
  }
}

startApp(() => <Convertor />);
