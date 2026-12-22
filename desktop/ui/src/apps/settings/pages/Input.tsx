// Keyboard, mouse & touchpad: the pointer and touchpad settings (plain
// settings through the host) and the keyboard shortcuts, each of which can be
// given new keys or put back.
//
// To change a shortcut the page listens for raw `keydown` events (this is a
// web page, not a secret field) and shows "Press the new keys". Esc cancels.
// The compositor may keep some Super combinations for itself, so the same
// panel also takes the keys typed out ("Super+Shift+L"). The host refuses
// keys another shortcut already uses and says which one, in words.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { InputShortcutsReply } from "../../../gen/apps/InputShortcutsReply";
import type { ShortcutRow } from "../../../gen/apps/ShortcutRow";
import { appCall } from "@plutos/app/appbridge";
import { type PrefState, usePref } from "../../../lib/prefs";
import "./input.css";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const CAPTURE_PROMPT = "Press the new keys";

const NAMED: Record<string, string> = {
  " ": "Space",
  Tab: "Tab",
  Enter: "Return",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
  PrintScreen: "Print",
};

const CODES: Record<string, string> = {
  Equal: "Equal",
  Minus: "Minus",
  Comma: "Comma",
  Period: "Period",
  Slash: "Slash",
  NumpadAdd: "Plus",
  NumpadSubtract: "Minus",
};

/** The key part of a keydown, or `null` for a modifier on its own. */
function keyName(e: KeyboardEvent): string | null {
  if (["Control", "Alt", "Shift", "Meta", "OS", "AltGraph"].includes(e.key)) return null;
  const c = e.code;
  if (/^Key[A-Z]$/.test(c)) return c.slice(3);
  if (/^Digit[0-9]$/.test(c)) return c.slice(5);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(e.key)) return e.key;
  return CODES[c] ?? NAMED[e.key] ?? null;
}

/** "Super+Shift+L" from a keydown, or `null` while only modifiers are down. */
export function displayFromEvent(e: KeyboardEvent): string | null {
  const key = keyName(e);
  if (key === null) return null;
  const mods = [e.metaKey ? "Super" : "", e.ctrlKey ? "Ctrl" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : ""];
  return [...mods.filter(Boolean), key].join("+");
}

function Switch({ id, label, pref }: { id: string; label: string; pref: PrefState<boolean> }) {
  return (
    <div class="input-row">
      <label class="input-name" for={id}>
        {label}
      </label>
      <input
        id={id}
        type="checkbox"
        role="switch"
        data-pap-key={`settings.input.${id.slice("input-".length).replaceAll("-", "_")}`}
        disabled={pref.value === undefined}
        checked={pref.value === true}
        onChange={(e) => void pref.set((e.target as HTMLInputElement).checked)}
      />
      {pref.error ? (
        <span class="input-error" role="alert">
          {pref.error}
        </span>
      ) : null}
    </div>
  );
}

function Speed({ id, pref }: { id: string; pref: PrefState<number> }) {
  return (
    <div class="input-row">
      <label class="input-name" for={id}>
        Pointer speed
      </label>
      <input
        id={id}
        type="range"
        min={-1}
        max={1}
        step={0.1}
        disabled={pref.value === undefined}
        value={pref.value ?? 0}
        aria-valuetext={pref.value === undefined ? undefined : pref.value.toFixed(1)}
        onChange={(e) => void pref.set(Number((e.target as HTMLInputElement).value))}
      />
      {pref.error ? (
        <span class="input-error" role="alert">
          {pref.error}
        </span>
      ) : null}
    </div>
  );
}

export function Input() {
  const mouseSpeed = usePref<number>("mouse_speed");
  const mouseScroll = usePref<boolean>("mouse_natural_scroll");
  const leftHanded = usePref<boolean>("mouse_left_handed");
  const accel = usePref<string>("mouse_accel");
  const padSpeed = usePref<number>("touchpad_speed");
  const padScroll = usePref<boolean>("touchpad_natural_scroll");
  const tap = usePref<boolean>("touchpad_tap_to_click");
  const twoFinger = usePref<boolean>("touchpad_two_finger");
  const typing = usePref<boolean>("touchpad_disable_typing");

  const [rows, setRows] = useState<ShortcutRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const changes = useRef(0);
  const panel = useRef<HTMLDivElement>(null);

  const refresh = useCallback(() => {
    const seen = changes.current;
    appCall({ call: "input_shortcuts" }).then(
      (r) => {
        if (seen === changes.current) setRows((r as InputShortcutsReply).shortcuts);
      },
      (e) => setError(words(e)),
    );
  }, []);
  useEffect(refresh, [refresh]);

  // The host's answer is the list as saved; a refusal is shown in words and
  // the list is asked for again, because a write can be saved yet not applied.
  const run = (call: Parameters<typeof appCall>[0]) => {
    setError(null);
    changes.current += 1;
    appCall(call).then(
      (r) => setRows((r as InputShortcutsReply).shortcuts),
      (e) => {
        setError(words(e));
        refresh();
      },
    );
  };

  const stop = () => {
    setCapturing(null);
    setTyped("");
  };

  const apply = (id: string, key: string) => {
    stop();
    run({ call: "input_set_shortcut", args: { id, key } });
  };

  useEffect(() => {
    if (capturing === null) return;
    panel.current?.focus();
    const id = capturing;
    const onKey = (e: KeyboardEvent) => {
      // Typing in the text field is its own path.
      if (e.target instanceof HTMLInputElement) {
        if (e.key === "Escape") {
          e.preventDefault();
          stop();
        }
        return;
      }
      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        stop();
        return;
      }
      const d = displayFromEvent(e);
      if (d === null) return;
      e.preventDefault();
      apply(id, d);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // biome-ignore lint/correctness/useExhaustiveDependencies: apply and stop only use setters and refs
  }, [capturing]);

  const anyChanged = (rows ?? []).some((r) => !r.is_default);

  return (
    <main class="input" aria-label="Keyboard, mouse & touchpad">
      {error ? (
        <p class="input-error" role="alert">
          {error}
        </p>
      ) : null}

      <section aria-labelledby="input-keys-h">
        <h2 id="input-keys-h">Keyboard shortcuts</h2>
        <ul class="input-list">
          {(rows ?? []).map((r) => (
            <li key={r.id} class="input-row">
              <span class="input-name">{r.label}</span>
              {capturing === r.id ? (
                <div class="input-capture" ref={panel} tabIndex={-1} role="group" aria-label={`New keys for ${r.label}`}>
                  <span role="status">{CAPTURE_PROMPT}</span>
                  <input
                    type="text"
                    aria-label="Or type the keys, such as Super+Shift+L"
                    placeholder="Super+Shift+L"
                    value={typed}
                    onInput={(e) => setTyped((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && typed.trim()) {
                        e.preventDefault();
                        apply(r.id, typed.trim());
                      }
                    }}
                  />
                  <button type="button" class="input-small" onClick={stop}>
                    Cancel
                  </button>
                </div>
              ) : (
                <>
                  <kbd class="input-keys">{r.key_display}</kbd>
                  <button
                    type="button"
                    class="input-small"
                    aria-label={`Change keys for ${r.label}`}
                    onClick={() => {
                      setError(null);
                      setTyped("");
                      setCapturing(r.id);
                    }}
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    class="input-small"
                    aria-label={`Reset keys for ${r.label}`}
                    disabled={r.is_default}
                    onClick={() => run({ call: "input_reset_shortcut", args: { id: r.id } })}
                  >
                    Reset
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
        <button
          type="button"
          class="input-small input-reset-all"
          disabled={!anyChanged}
          onClick={() => {
            stop();
            run({ call: "input_reset_all" });
          }}
        >
          Reset all shortcuts
        </button>
        <p class="input-note">Tapping Super on its own always opens the ask bar. That one can't be changed.</p>
      </section>

      <section aria-labelledby="input-mouse-h">
        <h2 id="input-mouse-h">Mouse</h2>
        <Speed id="input-mouse-speed" pref={mouseSpeed} />
        <Switch id="input-mouse-scroll" label="Natural scrolling" pref={mouseScroll} />
        <Switch id="input-left-handed" label="Left-handed (swap the buttons)" pref={leftHanded} />
        <div class="input-row">
          <label class="input-name" for="input-accel">
            Pointer acceleration
          </label>
          <select
            id="input-accel"
            value={accel.value ?? "default"}
            disabled={accel.value === undefined}
            onChange={(e) => void accel.set((e.target as HTMLSelectElement).value)}
          >
            <option value="default">Standard</option>
            <option value="adaptive">Adaptive</option>
            <option value="flat">Flat (none)</option>
          </select>
        </div>
      </section>

      <section aria-labelledby="input-pad-h">
        <h2 id="input-pad-h">Touchpad</h2>
        <Speed id="input-pad-speed" pref={padSpeed} />
        <Switch id="input-pad-scroll" label="Natural scrolling" pref={padScroll} />
        <Switch id="input-tap" label="Tap to click" pref={tap} />
        <Switch id="input-two-finger" label="Scroll with two fingers" pref={twoFinger} />
        <Switch id="input-typing" label="Pause the touchpad while typing" pref={typing} />
      </section>
    </main>
  );
}
