// Screen 6: done. Restart into Pikko.
import { Button } from "@plutos/app/components/Button";
import { Heading } from "./Heading";
import { snapshotWords } from "./Snapshot";

export function Done({
  snapshot,
  error,
  onRestart,
}: {
  snapshot: string | null;
  error: string | null;
  onRestart: () => void;
}) {
  return (
    <section class="cv-screen">
      <Heading>Plutos is now your desktop</Heading>
      <p class="cv-lead">Restart to start it.</p>
      <p>{snapshotWords(snapshot, snapshot !== null)}</p>
      <p>To go back to the Ubuntu desktop, open Settings and choose Updates and recovery.</p>
      <div role="alert" class="cv-status">
        {error !== null && <p class="cv-problem">{error}</p>}
      </div>
      <div class="cv-actions">
        <Button primary onClick={onRestart}>
          Restart into Plutos
        </Button>
      </div>
    </section>
  );
}
