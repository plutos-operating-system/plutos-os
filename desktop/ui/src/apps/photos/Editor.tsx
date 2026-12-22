// The editor: rotate, crop, brightness, contrast, saturation and Auto, on a
// small preview the host makes. Edits happen on this device (a fixed note: no
// route to the assistant or the network is involved). Nothing is written until
// "Save a copy", which makes a new file beside the photo; the original is
// never touched. The preview is asked for once after the changes stop for
// 300 ms, and a late answer to an older edit is dropped.
import { useEffect, useRef, useState } from "preact/hooks";
import type { PhotoEdits } from "../../gen/apps/PhotoEdits";
import { appCall } from "@plutos/app/appbridge";
import { isIdentity, type OpenReply, PREVIEW_DEBOUNCE_MS, words } from "./types";

interface Props {
  photo: OpenReply;
  startQuarters: number;
  onClose(): void;
  onSaved(name: string): void;
}

type Ratio = "original" | "square" | "4:3" | "16:9";
const RATIOS: { value: Ratio; label: string; r: number | null }[] = [
  { value: "original", label: "No crop", r: null },
  { value: "square", label: "Square", r: 1 },
  { value: "4:3", label: "4:3", r: 4 / 3 },
  { value: "16:9", label: "16:9", r: 16 / 9 },
];

/** A centred-or-moved crop of the given shape, in hundredths of a percent of the rotated photo. */
function cropFor(w: number, h: number, ratio: number, size: number, px: number, py: number): PhotoEdits["crop"] {
  // the biggest box of that shape, then `size` percent of it
  let bw = w;
  let bh = w / ratio;
  if (bh > h) {
    bh = h;
    bw = h * ratio;
  }
  bw = (bw * size) / 100;
  bh = (bh * size) / 100;
  const x = ((w - bw) * px) / 100;
  const y = ((h - bh) * py) / 100;
  const bp = (v: number, of: number) => Math.max(0, Math.min(10000, Math.round((v / of) * 10000)));
  const cw = Math.max(1, bp(bw, w));
  const ch = Math.max(1, bp(bh, h));
  const cx = Math.min(bp(x, w), 10000 - cw);
  const cy = Math.min(bp(y, h), 10000 - ch);
  return { x: cx, y: cy, w: cw, h: ch };
}

export function Editor({ photo, startQuarters, onClose, onSaved }: Props) {
  const [quarters, setQuarters] = useState(startQuarters % 4);
  const [ratio, setRatio] = useState<Ratio>("original");
  const [size, setSize] = useState(100);
  const [px, setPx] = useState(50);
  const [py, setPy] = useState(50);
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(0);
  const [saturation, setSaturation] = useState(0);
  const [auto, setAuto] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const asked = useRef(0);

  const turned = quarters % 2 === 1;
  const rw = turned ? photo.h : photo.w;
  const rh = turned ? photo.w : photo.h;
  const r = RATIOS.find((x) => x.value === ratio)?.r ?? null;
  const edits: PhotoEdits = {
    rotate_quarters: quarters,
    crop: r === null ? null : cropFor(rw, rh, r, size, px, py),
    brightness,
    contrast,
    saturation,
    auto,
  };
  const key = JSON.stringify(edits);
  const same = isIdentity(edits);

  // One preview call, 300 ms after the last change.
  useEffect(() => {
    setSaved(null);
    if (same) {
      setPreview(null);
      return;
    }
    const mine = ++asked.current;
    const t = setTimeout(() => {
      appCall({ call: "photos_edit_preview", args: { id: photo.id, edits } }).then(
        (reply) => {
          if (mine !== asked.current) return;
          setProblem(null);
          setPreview((reply as { preview: string }).preview);
        },
        (e: unknown) => {
          if (mine === asked.current) setProblem(words(e));
        },
      );
    }, PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(t);
    // `key` stands for every edit
  }, [key, photo.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const save = () => {
    if (same || saving) return;
    setSaving(true);
    appCall({ call: "photos_edit_save", args: { id: photo.id, edits } }).then(
      (reply) => {
        setSaving(false);
        const name = (reply as { name: string }).name;
        setSaved(name);
        onSaved(name);
      },
      (e: unknown) => {
        setSaving(false);
        setProblem(words(e));
      },
    );
  };

  const reset = () => {
    setQuarters(0);
    setRatio("original");
    setSize(100);
    setPx(50);
    setPy(50);
    setBrightness(0);
    setContrast(0);
    setSaturation(0);
    setAuto(false);
  };

  const slider = (label: string, value: number, set: (v: number) => void, min = -100, max = 100) => (
    <label class="ph-field">
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        aria-valuetext={String(value)}
        onInput={(e) => set(Number((e.currentTarget as HTMLInputElement).value))}
      />
      <output>{value}</output>
    </label>
  );

  return (
    <div class="ph-editor">
      <div class="ph-bar">
        <button type="button" class="ph-key" onClick={onClose}>
          Back to photo
        </button>
        <span class="ph-name" dir="auto">
          {photo.name}
        </span>
        <span class="ph-device">Edits happen on this device</span>
      </div>
      {problem ? (
        <p class="ph-notice" data-bad="true" role="alert">
          {problem}
        </p>
      ) : null}
      <div class="ph-edit-body">
        <div class="ph-frame">
          <img class="ph-view" src={same || !preview ? photo.view : preview} alt={`Preview of ${photo.name}`} />
        </div>
        <div class="ph-tools">
          <div class="ph-row">
            <button type="button" class="ph-key" onClick={() => setQuarters((quarters + 3) % 4)}>
              Rotate left
            </button>
            <button type="button" class="ph-key" onClick={() => setQuarters((quarters + 1) % 4)}>
              Rotate right
            </button>
          </div>
          <div class="ph-row" role="group" aria-label="Crop">
            {RATIOS.map((x) => (
              <button
                key={x.value}
                type="button"
                class="ph-key"
                aria-pressed={ratio === x.value}
                onClick={() => setRatio(x.value)}
              >
                {x.label}
              </button>
            ))}
          </div>
          {r !== null ? (
            <>
              {slider("Crop size", size, setSize, 20, 100)}
              {slider("Move across", px, setPx, 0, 100)}
              {slider("Move down", py, setPy, 0, 100)}
            </>
          ) : null}
          <button type="button" class="ph-key" aria-pressed={auto} onClick={() => setAuto(!auto)}>
            Auto
          </button>
          {slider("Brightness", brightness, setBrightness)}
          {slider("Contrast", contrast, setContrast)}
          {slider("Saturation", saturation, setSaturation)}
          <div class="ph-row">
            <button type="button" class="ph-key" onClick={reset} disabled={same}>
              Reset
            </button>
            <button type="button" class="ph-go" aria-disabled={same || saving ? "true" : undefined} onClick={save}>
              Save a copy
            </button>
          </div>
          <p class="ph-hint" aria-live="polite">
            {saved !== null
              ? `Saved as ${saved}. The original is untouched.`
              : "Saving makes a new file beside the photo. The original is never changed."}
          </p>
        </div>
      </div>
    </div>
  );
}
