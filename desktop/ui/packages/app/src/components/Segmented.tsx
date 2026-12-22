// A segmented choice (role "radiogroup"): one option checked, one tab stop
// (the checked option), arrows move the choice. `disabled` keeps it
// readable and focusable but inert (aria-disabled). `vertical` stacks the
// options (long names, such as sound outputs). `papKey` keys the group for
// the agent, and each option as `<papKey>.<value>`.
import { useRef } from "preact/hooks";

export interface Option<T> {
  value: T;
  label: string;
}

interface Props<T> {
  label: string;
  options: Option<T>[];
  value: T | null;
  onChange(value: T): void;
  disabled?: boolean;
  vertical?: boolean;
  papKey?: string;
}

export function Segmented<T extends string | number>({ label, options, value, onChange, disabled, vertical, papKey }: Props<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = options.findIndex((o) => o.value === value);

  const pick = (i: number, focus: boolean) => {
    const o = options[i];
    if (!o) return;
    if (focus) refs.current[i]?.focus();
    if (!disabled && o.value !== value) onChange(o.value);
  };

  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const n = options.length;
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (i + 1) % n;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (i - 1 + n) % n;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    if (next !== null) {
      e.preventDefault();
      pick(next, true);
    }
  };

  return (
    <div class={vertical ? "segmented vertical" : "segmented"} role="radiogroup" aria-label={label} data-pap-key={papKey}>
      {options.map((o, i) => {
        const checked = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            class="seg"
            data-pap-key={papKey === undefined ? undefined : `${papKey}.${String(o.value)}`}
            ref={(el) => {
              refs.current[i] = el;
            }}
            aria-checked={checked ? "true" : "false"}
            aria-disabled={disabled ? "true" : undefined}
            tabIndex={checked || (current < 0 && i === 0) ? 0 : -1}
            dir="auto"
            onClick={() => pick(i, false)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
