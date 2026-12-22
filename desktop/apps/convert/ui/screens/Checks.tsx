// Screen 2: the checks. Each refusal is Refusal::words() from the host, plain
// words that end with what to do, shown as text. Next stays disabled while any
// refusal exists (and while the checks have not run).
import type { PreflightReply } from "../src/gen/replies";
import { Button } from "@plutos/app/components/Button";
import { Heading } from "./Heading";

export type ChecksState = { kind: "running" } | { kind: "failed"; words: string } | { kind: "done"; reply: PreflightReply };

export function Checks({
  state,
  onRecheck,
  onNext,
  onBack,
}: {
  state: ChecksState;
  onRecheck: () => void;
  onNext: () => void;
  onBack: () => void;
}) {
  const refusals = state.kind === "done" ? state.reply.refusals : [];
  const clear = state.kind === "done" && state.reply.ok && refusals.length === 0;
  return (
    <section class="cv-screen">
      <Heading>Checking this computer</Heading>
      <div role="status" aria-live="polite" class="cv-status">
        {state.kind === "running" && <p>Looking at this computer…</p>}
        {state.kind === "failed" && <p class="cv-problem">{state.words}</p>}
        {clear && <p class="cv-good">Everything looks fine. Plutos can switch this computer.</p>}
      </div>
      {refusals.length > 0 && (
        <div class="cv-refusals">
          <p>Plutos cannot switch this computer yet:</p>
          <ul>
            {refusals.map((w) => (
              <li key={w} class="cv-problem">
                {w}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div class="cv-actions">
        <Button onClick={onBack}>Back</Button>
        <Button onClick={onRecheck} busy={state.kind === "running"}>
          Check again
        </Button>
        <Button primary onClick={onNext} busy={!clear}>
          Next
        </Button>
      </div>
    </section>
  );
}
