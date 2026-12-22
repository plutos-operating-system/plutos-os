// Screen 3: the snapshot. Before the switch we only know whether this computer's
// disk can take one (the host's `snapshots`); the exact "was taken" words are
// shown once it exists (the Done and Failed screens, from ConvertStatus.snapshot).
import { Button } from "@plutos/app/components/Button";
import { Heading } from "./Heading";

export const SNAPSHOT_TAKEN = "A snapshot was taken";
export const NO_SNAPSHOTS = "This computer has no snapshots, so undo uses the saved list of changes";
const WILL_TAKE = "A snapshot will be taken first, before anything changes.";

/** What to say about the snapshot, from what is known now. */
export function snapshotWords(snapshot: string | null, canTake: boolean | null): string {
  if (snapshot !== null) return `${SNAPSHOT_TAKEN}.`;
  if (canTake === true) return WILL_TAKE;
  return `${NO_SNAPSHOTS}.`;
}

export function Snapshot({
  canTake,
  onNext,
  onBack,
}: {
  canTake: boolean;
  onNext: () => void;
  onBack: () => void;
}) {
  return (
    <section class="cv-screen">
      <Heading>Your safety net</Heading>
      <p class="cv-lead">{snapshotWords(null, canTake)}</p>
      <p>
        {canTake
          ? "If anything goes wrong, Plutos can put the computer back exactly as it was."
          : "Every change Plutos makes is written down, so Plutos can undo each one, in reverse order, if you want to go back or if something fails."}
      </p>
      <div class="cv-actions">
        <Button onClick={onBack}>Back</Button>
        <Button primary onClick={onNext}>
          Next
        </Button>
      </div>
    </section>
  );
}
