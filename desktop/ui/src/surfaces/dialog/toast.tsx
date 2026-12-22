// The unplug toast (design 9.2.12, board: Screens): after a screen is
// unplugged, "3 windows moved to the laptop screen" at the bottom of the
// main display, with Dismiss only (Undo and windows going back wait for
// pikko-labwc). The words come from the host; a monitor's model in them is
// outside text, shown as text only. The toast never has the keyboard: the
// host gives its surface none, so nothing here takes focus.
import type { RefObject } from "preact";
import { useRef } from "preact/hooks";
import { call } from "../../lib/bridge";
import { Button } from "@plutos/app/components/Button";

type Props = {
  text: string;
  cardRef: RefObject<HTMLDivElement | null>;
};

export function Toast({ text, cardRef }: Props) {
  // One close, however many clicks: the surface is going.
  const sent = useRef(false);
  const dismiss = () => {
    if (sent.current) return;
    sent.current = true;
    call({ call: "surface_close" }).catch(() => undefined);
  };
  return (
    <div class="toast" ref={cardRef} role="status" aria-labelledby="toast-text">
      <p class="toast-text" id="toast-text" dir="auto">
        {text}
      </p>
      <Button onClick={dismiss}>
        Dismiss
      </Button>
    </div>
  );
}
