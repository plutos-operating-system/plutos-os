// Screen 5: progress, from the helper's Progress lines (done of total, and the
// words for the step just finished).
import type { Progress } from "../src/gen/replies";
import { Button } from "@plutos/app/components/Button";
import { Heading } from "./Heading";

export function ProgressScreen({
  progress,
  slow,
  onTryAgain,
}: {
  progress: Progress | null;
  /** Nothing has happened for a while: probably the password window was closed. */
  slow: boolean;
  onTryAgain: () => void;
}) {
  const total = progress?.total ?? 0;
  const done = progress?.done ?? 0;
  return (
    <section class="cv-screen">
      <Heading>Switching to Plutos</Heading>
      {progress === null ? (
        <p class="cv-lead" role="status">
          Waiting for Ubuntu's password window…
        </p>
      ) : (
        <>
          <progress class="cv-bar" max={total} value={done} aria-label="Switching to Plutos">
            {done} of {total}
          </progress>
          <p class="cv-lead" role="status" aria-live="polite">
            {progress.words} ({done} of {total})
          </p>
        </>
      )}
      <p>Please keep the computer plugged in and switched on.</p>
      {slow && progress === null && (
        <div class="cv-actions">
          <p>If you closed the password window, ask again.</p>
          <Button onClick={onTryAgain}>Try again</Button>
        </div>
      )}
    </section>
  );
}
