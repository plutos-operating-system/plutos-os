// Where the keyboard goes when something finishes on its own, like a file that
// opens: the person may be somewhere else by then.

/**
 * Gives `target` the keyboard if this page has it. If not (another of Office's
 * tabs shows, or its Home), taking it would put what is being typed there in
 * here, so `target` gets it once the person comes to this page, unless they
 * come to something else on it.
 */
export function focusWhenHere(target: { focus(): void } | null | undefined) {
  if (!target) return;
  if (document.hasFocus()) {
    target.focus();
    return;
  }
  window.addEventListener(
    "focus",
    () => {
      if (document.activeElement === document.body) target.focus();
    },
    { once: true },
  );
}
