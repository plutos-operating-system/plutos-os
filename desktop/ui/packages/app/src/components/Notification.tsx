// One notification, as a banner or in the history panel. Everything in it
// is outside text (the app's name, summary, body and button labels), made
// plain and short by the host and shown here as text nodes only: markup
// in it stays those characters, and nothing in it is loaded. The body
// keeps its line breaks (white-space: pre-line). None of it is ever sent
// to the assistant.
//
// A notification with a `default` action is a button (a click on it is
// its app's default action); its other actions are buttons below it. Each
// one can be dismissed.
import { useId } from "preact/hooks";
import type { NotificationView } from "../../../../src/gen/NotificationView";
import { Icon } from "./Icon";

type Props = {
  n: NotificationView;
  /** Show the app's name (banners; history groups by it instead). */
  showApp?: boolean;
  /** The card is a protected element (banners): computer control never
   * touches it. */
  protect?: boolean;
  /** The card has just been dropped and is fading out. */
  leaving?: boolean;
  onAction: (id: number, action: string) => void;
  onDismiss: (id: number) => void;
};

export function Notification({ n, showApp, protect, leaving, onAction, onDismiss }: Props) {
  const summaryId = useId();
  const text = (
    <>
      <span class="summary" id={summaryId} dir="auto">
        {n.summary}
      </span>
      {n.body !== "" && (
        <span class="body" dir="auto">
          {n.body}
        </span>
      )}
    </>
  );
  return (
    <article
      class={`${showApp ? "note with-app" : "note"}${leaving ? " leaving" : ""}`}
      aria-labelledby={summaryId}
      data-pikko-protected={protect ? "" : undefined}
    >
      {showApp && (
        <span class="note-app" dir="auto">
          {n.app}
        </span>
      )}
      {n.clickable ? (
        <button type="button" class="note-open" onClick={() => onAction(n.id, "default")}>
          {text}
        </button>
      ) : (
        <div class="note-text">{text}</div>
      )}
      <button
        type="button"
        class="note-dismiss"
        aria-label={`Dismiss ${n.summary}`}
        title="Dismiss"
        onClick={() => onDismiss(n.id)}
      >
        <Icon name="close" size={14} />
      </button>
      {n.actions.length > 0 && (
        <div class="note-actions">
          {/* An app may repeat a key: the place keeps each button apart. */}
          {n.actions.map((a, i) => (
            <button key={`${i}:${a.action}`} type="button" class="note-action" onClick={() => onAction(n.id, a.action)}>
              <span dir="auto">{a.label}</span>
            </button>
          ))}
        </div>
      )}
    </article>
  );
}
