// `usePref(key)`: one setting, read and written through the host. The page
// names a key from the closed list (gen/apps/PrefKey); the host owns the
// schema, the checks and the write. A change made anywhere else (a terminal's
// `gsettings set`, another window) arrives as a `pref` event and updates the
// value here; the page's own write is not echoed back by the host.
//
// Numbers with a fraction cross the bridge as whole thousandths ("milli"); this
// hook hides that, so a setting such as text scale is the plain number 1.25.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { PrefKey } from "../gen/apps/PrefKey";
import type { PrefValue } from "../gen/apps/PrefValue";
import type { SettingsEvent } from "../gen/apps/SettingsEvent";
import { appCall, onHostEvent } from "@plutos/app/appbridge";

/** What a page works with: a boolean, a whole number, a number with a fraction, or text. */
export type PrefJs = boolean | number | string;

/** Which kind the setting is, remembered from the first value the host gave. */
type Kind = "bool" | "int" | "milli" | "str";

function kindOf(v: PrefValue): Kind {
  if ("bool" in v) return "bool";
  if ("int" in v) return "int";
  if ("milli" in v) return "milli";
  return "str";
}

export function fromWire(v: PrefValue): PrefJs {
  if ("bool" in v) return v.bool;
  if ("int" in v) return v.int;
  if ("milli" in v) return v.milli / 1000;
  return v.str;
}

export function toWire(kind: Kind, v: PrefJs): PrefValue {
  switch (kind) {
    case "bool":
      return { bool: Boolean(v) };
    case "int":
      return { int: Math.round(Number(v)) };
    case "milli":
      return { milli: Math.round(Number(v) * 1000) };
    default:
      return { str: String(v) };
  }
}

function isPrefEvent(e: unknown): e is Extract<SettingsEvent, { event: "pref" }> {
  return typeof e === "object" && e !== null && (e as { event?: unknown }).event === "pref";
}

export interface PrefState<T extends PrefJs> {
  /** `undefined` until the host has answered (or when the setting is not available here). */
  value: T | undefined;
  /** The host's plain words when the last read or write failed, else `null`. */
  error: string | null;
  /** Writes the value; the page shows it at once and goes back if the host refuses. */
  set(v: T): Promise<void>;
}

export function usePref<T extends PrefJs = PrefJs>(key: PrefKey): PrefState<T> {
  const [value, setValue] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const kind = useRef<Kind | null>(null);
  const current = useRef<T | undefined>(undefined);
  current.current = value;

  useEffect(() => {
    let live = true;
    setValue(undefined);
    kind.current = null;
    appCall({ call: "prefs_get", args: { pref: key } }).then(
      (reply) => {
        if (!live) return;
        const w = reply as PrefValue;
        kind.current = kindOf(w);
        setValue(fromWire(w) as T);
        setError(null);
      },
      (e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : String(e));
      },
    );
    const stop = onHostEvent((e) => {
      if (!live || !isPrefEvent(e) || e.data.key !== key) return;
      kind.current = kindOf(e.data.value);
      setValue(fromWire(e.data.value) as T);
    });
    return () => {
      live = false;
      stop();
    };
  }, [key]);

  const set = useCallback(
    async (v: T) => {
      const k = kind.current;
      if (k === null) {
        setError("That setting isn't available on this system yet.");
        return;
      }
      const before = current.current;
      setValue(v);
      try {
        await appCall({ call: "prefs_set", args: { pref: key, value: toWire(k, v) } });
        setError(null);
      } catch (e) {
        setValue(before);
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [key],
  );

  return { value, error, set };
}
