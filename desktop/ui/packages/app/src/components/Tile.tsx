// A control centre tile (board: Control): one toggle button with its name
// and a line of detail, light when on. `unavailable` keeps it readable and
// focusable but inert (aria-disabled), for things this computer lacks.
// `children` sits beside the toggle, inside the tile (Wi-Fi's networks
// button), never inside the toggle itself.
import type { ComponentChildren, Ref } from "preact";

interface Props {
  name: string;
  detail: string;
  on: boolean;
  unavailable?: boolean;
  onToggle(): void;
  btnRef?: Ref<HTMLButtonElement>;
  children?: ComponentChildren;
}

export function Tile({ name, detail, on, unavailable, onToggle, btnRef, children }: Props) {
  return (
    <div class="tile" data-on={on && !unavailable ? "true" : "false"}>
      <button
        type="button"
        class="tile-toggle"
        ref={btnRef}
        aria-pressed={on && !unavailable ? "true" : "false"}
        aria-disabled={unavailable ? "true" : undefined}
        onClick={(e) => {
          if (unavailable) {
            e.preventDefault();
            return;
          }
          onToggle();
        }}
      >
        <span class="tile-name">{name}</span>
        <span class="tile-detail" dir="auto">
          {detail}
        </span>
      </button>
      {children}
    </div>
  );
}
