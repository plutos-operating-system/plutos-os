// Accessibility: the screen reader, the magnifier, high contrast, bigger text,
// a bigger pointer, reduced motion, sticky keys and the on-screen keyboard.
//
// Every row is a plain setting through the host (`usePref`). The shell starts
// and stops Orca and the on-screen keyboard from their settings, SP1 follows
// high contrast, motion and text size, and the host tells the compositor about
// the magnifier step, the pointer size and sticky keys. Sticky keys is shown
// only when the running compositor has it (`access_info`). Captions for voice
// replies are not here: there is no voice yet.
import { useEffect, useState } from "preact/hooks";
import type { AccessReply } from "../../../gen/apps/AccessReply";
import { appCall } from "@plutos/app/appbridge";
import { type PrefState, usePref } from "../../../lib/prefs";
import { TEXT_STEPS } from "./Appearance";
import "./accessibility.css";

/** The pointer sizes, in pixels, and what they are called. */
export const POINTER_SIZES: { value: number; label: string }[] = [
  { value: 16, label: "Small" },
  { value: 24, label: "Normal" },
  { value: 32, label: "Large" },
  { value: 48, label: "Larger" },
  { value: 64, label: "Largest" },
];

const MAGNIFIER_MIN = 1.5;
const MAGNIFIER_MAX = 8;
const MAGNIFIER_STEP = 0.5;

const nearest = (list: number[], v: number): number => {
  let best = 0;
  for (let i = 1; i < list.length; i++) {
    if (Math.abs((list[i] ?? 0) - v) < Math.abs((list[best] ?? 0) - v)) best = i;
  }
  return best;
};

function Err({ pref }: { pref: { error: string | null } }) {
  return pref.error ? (
    <span class="access-error" role="alert">
      {pref.error}
    </span>
  ) : null;
}

function Switch({
  id,
  label,
  note,
  pref,
}: {
  id: string;
  label: string;
  note?: string;
  pref: PrefState<boolean>;
}) {
  return (
    <div class="access-row">
      <label class="access-name" for={id}>
        {label}
        {note ? <span class="access-note-inline">{note}</span> : null}
      </label>
      <input
        id={id}
        type="checkbox"
        role="switch"
        data-pap-key={`settings.accessibility.${id.slice("access-".length).replaceAll("-", "_")}`}
        disabled={pref.value === undefined}
        checked={pref.value === true}
        onChange={(e) => void pref.set((e.target as HTMLInputElement).checked)}
      />
      <Err pref={pref} />
    </div>
  );
}

export function Accessibility() {
  const reader = usePref<boolean>("screen_reader");
  const keyboard = usePref<boolean>("screen_keyboard");
  const contrast = usePref<boolean>("high_contrast");
  const motion = usePref<boolean>("reduce_motion");
  const sticky = usePref<boolean>("sticky_keys");
  const textScale = usePref<number>("text_scale");
  const cursor = usePref<number>("cursor_size");
  const magnifier = usePref<number>("magnifier_scale");
  const [stickyOffered, setStickyOffered] = useState(false);

  useEffect(() => {
    let live = true;
    appCall({ call: "access_info" }).then(
      (r) => {
        if (live) setStickyOffered((r as AccessReply).sticky_keys === true);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  const textStep = textScale.value === undefined ? undefined : nearest(TEXT_STEPS, textScale.value);
  const pointerStep =
    cursor.value === undefined ? undefined : nearest(POINTER_SIZES.map((s) => s.value), cursor.value);
  const pointerLabel = pointerStep === undefined ? "" : (POINTER_SIZES[pointerStep]?.label ?? "");
  const zoom = magnifier.value;

  return (
    <main class="access" aria-label="Accessibility">
      <section aria-labelledby="access-see-h">
        <h2 id="access-see-h">Seeing</h2>
        <Switch
          id="access-reader"
          label="Screen reader"
          note="Reads what is on the screen aloud (Orca)"
          pref={reader}
        />
        <div class="access-row">
          <label class="access-name" for="access-magnifier">
            Magnifier
            <span class="access-note-inline">Super and + or - to zoom</span>
          </label>
          <input
            id="access-magnifier"
            type="range"
            min={MAGNIFIER_MIN}
            max={MAGNIFIER_MAX}
            step={MAGNIFIER_STEP}
            disabled={zoom === undefined}
            value={zoom ?? 2}
            aria-valuetext={zoom === undefined ? undefined : `${zoom} times`}
            onChange={(e) => void magnifier.set(Number((e.target as HTMLInputElement).value))}
          />
          <span class="access-value">{zoom === undefined ? "" : `${zoom}x`}</span>
          <Err pref={magnifier} />
        </div>
        <Switch id="access-contrast" label="High contrast" pref={contrast} />
        <div class="access-row">
          <label class="access-name" for="access-text">
            Bigger text
          </label>
          <input
            id="access-text"
            type="range"
            min={0}
            max={TEXT_STEPS.length - 1}
            step={1}
            disabled={textStep === undefined}
            value={textStep ?? 2}
            aria-valuetext={
              textStep === undefined ? undefined : `${Math.round((TEXT_STEPS[textStep] ?? 1) * 100)}%`
            }
            onChange={(e) =>
              void textScale.set(TEXT_STEPS[Number((e.target as HTMLInputElement).value)] ?? 1)
            }
          />
          <span class="access-value">
            {textStep === undefined ? "" : `${Math.round((TEXT_STEPS[textStep] ?? 1) * 100)}%`}
          </span>
          <Err pref={textScale} />
        </div>
        <div class="access-row">
          <label class="access-name" for="access-pointer">
            Bigger pointer
          </label>
          <input
            id="access-pointer"
            type="range"
            min={0}
            max={POINTER_SIZES.length - 1}
            step={1}
            disabled={pointerStep === undefined}
            value={pointerStep ?? 1}
            aria-valuetext={pointerLabel || undefined}
            onChange={(e) =>
              void cursor.set(POINTER_SIZES[Number((e.target as HTMLInputElement).value)]?.value ?? 24)
            }
          />
          <span class="access-value">{pointerLabel}</span>
          <Err pref={cursor} />
        </div>
        <p class="access-note">Apps change now. The desktop pointer changes when you sign in again.</p>
        <Switch id="access-motion" label="Reduce motion" pref={motion} />
      </section>

      <section aria-labelledby="access-type-h">
        <h2 id="access-type-h">Typing</h2>
        {stickyOffered ? (
          <Switch
            id="access-sticky"
            label="Sticky keys"
            note="Press Shift, Ctrl or Alt one key at a time"
            pref={sticky}
          />
        ) : null}
        <Switch id="access-keyboard" label="On-screen keyboard" pref={keyboard} />
      </section>
    </main>
  );
}
