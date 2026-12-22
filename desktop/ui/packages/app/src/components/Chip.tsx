// A suggestion chip above the ask bar: it fills the ask bar, never asks.
import type { ComponentChildren } from "preact";

export function Chip({ onPick, children }: { onPick(): void; children: ComponentChildren }) {
  return (
    <button
      type="button"
      class="chip"
      // Keep the keyboard in the ask bar while the chip is clicked.
      onPointerDown={(e) => e.preventDefault()}
      onClick={onPick}
    >
      {children}
    </button>
  );
}
