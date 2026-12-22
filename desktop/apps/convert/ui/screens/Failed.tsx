// The failure screen: what went wrong, and what was undone. The helper undoes
// what it did when a step fails; the journal state says whether that finished.
import type { ConvertStatus } from "../src/gen/ConvertStatus";
import { Button } from "@plutos/app/components/Button";
import { Heading } from "./Heading";

/** The words about what was put back, from the journal's state. */
export function undoneWords(status: ConvertStatus | null): string {
  if (status === null) {
    return "Plutos could not read what it had changed. Your files were not touched.";
  }
  switch (status.state) {
    case "Undone":
      return "Everything Plutos changed was undone. This computer is as it was before, and your files were not touched.";
    case "Undoing":
    case "Applying":
      return "Putting things back did not finish. Your files were not touched. Press Undo to finish putting things back.";
    default:
      return "Some changes were kept. Your files were not touched. Press Undo to put everything back.";
  }
}

export function Failed({
  words,
  status,
  error,
  onUndo,
  onBack,
}: {
  words: string;
  status: ConvertStatus | null;
  error: string | null;
  onUndo: () => void;
  onBack: () => void;
}) {
  const finished = status?.state === "Undone";
  return (
    <section class="cv-screen">
      <Heading>The switch did not finish</Heading>
      <p class="cv-problem">{words}</p>
      <p class="cv-lead">{undoneWords(status)}</p>
      <div role="alert" class="cv-status">
        {error !== null && <p class="cv-problem">{error}</p>}
      </div>
      <div class="cv-actions">
        {finished ? (
          <Button primary onClick={onBack}>
            Start again
          </Button>
        ) : (
          <Button primary onClick={onUndo}>
            Undo
          </Button>
        )}
      </div>
    </section>
  );
}
