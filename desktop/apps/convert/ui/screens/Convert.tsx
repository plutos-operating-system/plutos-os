// Screen 4: Convert. Pressing it asks the host to start the helper; Ubuntu's own
// window then asks for the password. This page never has a password field.
import { Button } from "@plutos/app/components/Button";
import { Heading } from "./Heading";

export function Convert({
  blocked,
  starting,
  error,
  onConvert,
  onBack,
}: {
  /** A check refused: Convert does nothing. */
  blocked: boolean;
  starting: boolean;
  error: string | null;
  onConvert: () => void;
  onBack: () => void;
}) {
  return (
    <section class="cv-screen">
      <Heading>Ready to switch</Heading>
      <p class="cv-lead">
        When you press Convert, Ubuntu asks for your password in its own window. Plutos never sees it.
      </p>
      <p>Your files are not touched. It takes a few minutes. Keep the computer plugged in.</p>
      <div role="alert" class="cv-status">
        {error !== null && <p class="cv-problem">{error}</p>}
      </div>
      <div class="cv-actions">
        <Button onClick={onBack}>Back</Button>
        <Button primary onClick={onConvert} busy={blocked || starting}>
          Convert
        </Button>
      </div>
    </section>
  );
}
