// Sound: the volume, the output and input in use, each app's volume, a
// microphone level meter and previews of the alert sounds. The page names a
// device or an app by the node number the host listed and never sees a path or
// a command. Names come from the devices and apps themselves and are drawn as
// text only.
//
// The page looks at the sound every 2 seconds while it is open and follows a
// change made elsewhere. It sends a volume only when the person moves a
// slider (never because the list changed), and it ignores a list that was
// asked for before the person's last change. The volume slider moves in steps
// of 5% with the arrow keys.
//
// The microphone meter shows a level while the test is on. The host keeps no
// sound, stops the test after 10 seconds, and so does this page.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { AlertSound } from "../../../gen/apps/AlertSound";
import type { SettingsEvent } from "../../../gen/apps/SettingsEvent";
import type { SoundReply } from "../../../gen/apps/SoundReply";
import { appCall, onHostEvent } from "@plutos/app/appbridge";
import "./sound.css";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** How far an arrow key moves a volume slider, in percent. */
export const VOLUME_STEP = 5;
const POLL_MS = 2000;
/** The host stops the mic test after 10 seconds; the page a little later. */
const MIC_TEST_MS = 10500;

const ALERTS: [AlertSound, string][] = [
  ["message", "Message"],
  ["bell", "Bell"],
  ["complete", "Done"],
];

function Slider({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  disabled?: boolean;
  onChange(v: number): void;
}) {
  return (
    <input
      type="range"
      class="sound-slider"
      min={0}
      max={100}
      step={VOLUME_STEP}
      value={value}
      disabled={disabled}
      aria-label={label}
      aria-valuetext={`${value}%`}
      onInput={(e) => onChange(Number((e.target as HTMLInputElement).value))}
    />
  );
}

export function Sound() {
  const [reply, setReply] = useState<SoundReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [level, setLevel] = useState(0);
  // Bumped by every change the person makes: a list asked for earlier is old.
  const changes = useRef(0);
  const testTimer = useRef<number | undefined>(undefined);
  const fail = useCallback((e: unknown) => setError(words(e)), []);

  const load = useCallback(() => {
    const seen = changes.current;
    return appCall({ call: "sound_list" }).then((r) => {
      if (seen === changes.current) setReply(r as SoundReply);
    }, fail);
  }, [fail]);

  const stopTest = useCallback(() => {
    window.clearTimeout(testTimer.current);
    testTimer.current = undefined;
    setTesting(false);
    setLevel(0);
  }, []);

  useEffect(() => {
    void load();
    const stop = onHostEvent((e) => {
      const ev = e as Partial<SettingsEvent>;
      if (ev.event === "mic_level") {
        setLevel((ev as Extract<SettingsEvent, { event: "mic_level" }>).data.percent);
      }
    });
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    const focus = () => void load();
    window.addEventListener("focus", focus);
    return () => {
      stop();
      window.clearInterval(poll);
      window.removeEventListener("focus", focus);
      // The page is closing: the mic must not go on listening.
      window.clearTimeout(testTimer.current);
      void appCall({ call: "sound_mic_test", args: { on: false } }).catch(() => undefined);
    };
  }, [load]);

  const change = (p: Promise<unknown>) => {
    setError(null);
    changes.current += 1;
    p.then((r) => setReply(r as SoundReply), fail);
  };

  const toggleTest = () => {
    setError(null);
    if (testing) {
      stopTest();
      appCall({ call: "sound_mic_test", args: { on: false } }).catch(fail);
      return;
    }
    appCall({ call: "sound_mic_test", args: { on: true } }).then(() => {
      setTesting(true);
      testTimer.current = window.setTimeout(stopTest, MIC_TEST_MS);
    }, fail);
  };

  const outputs = reply?.outputs ?? [];
  const inputs = reply?.inputs ?? [];
  const apps = reply?.apps ?? [];
  const output = outputs.find((o) => o.default) ?? outputs[0];
  const input = inputs.find((o) => o.default) ?? inputs[0];

  return (
    <main class="sound" aria-label="Sound">
      {error ? (
        <p class="sound-error" role="alert">
          {error}
        </p>
      ) : null}

      <section aria-labelledby="sound-out-h">
        <h2 id="sound-out-h">Output</h2>
        {reply && outputs.length === 0 ? <p class="sound-note">No sound output found.</p> : null}
        {outputs.length > 0 ? (
          <>
            <div class="sound-row">
              <label class="sound-name" for="sound-output">
                Play sound through
              </label>
              <select
                id="sound-output"
                value={String(output?.node ?? "")}
                onChange={(e) =>
                  change(
                    appCall({
                      call: "sound_set_output",
                      args: { node: Number((e.target as HTMLSelectElement).value) },
                    }),
                  )
                }
              >
                {outputs.map((o) => (
                  <option key={o.node} value={String(o.node)}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
            <div class="sound-row">
              <span class="sound-name" id="sound-volume-l">
                Volume
              </span>
              <Slider
                label="Volume"
                value={reply?.volume ?? 0}
                disabled={reply?.volume == null}
                onChange={(v) => {
                  setReply((r) => (r ? { ...r, volume: v } : r));
                  change(appCall({ call: "sound_set_volume", args: { percent: v } }));
                }}
              />
              <span class="sound-value">{reply?.volume != null ? `${reply.volume}%` : ""}</span>
            </div>
            {reply?.muted ? <p class="sound-note">Sound is muted.</p> : null}
            <div class="sound-row" role="group" aria-label="Alert sounds">
              <span class="sound-name">Try an alert sound</span>
              {ALERTS.map(([which, label]) => (
                <button
                  key={which}
                  type="button"
                  class="sound-small"
                  aria-label={`Play the ${label.toLowerCase()} sound`}
                  onClick={() => {
                    setError(null);
                    appCall({ call: "sound_play_alert", args: { which } }).catch(fail);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </>
        ) : null}
      </section>

      <section aria-labelledby="sound-in-h">
        <h2 id="sound-in-h">Input</h2>
        {reply && inputs.length === 0 ? <p class="sound-note">No microphone found.</p> : null}
        {inputs.length > 0 ? (
          <>
            <div class="sound-row">
              <label class="sound-name" for="sound-input">
                Microphone
              </label>
              <select
                id="sound-input"
                value={String(input?.node ?? "")}
                onChange={(e) =>
                  change(
                    appCall({
                      call: "sound_set_input",
                      args: { node: Number((e.target as HTMLSelectElement).value) },
                    }),
                  )
                }
              >
                {inputs.map((o) => (
                  <option key={o.node} value={String(o.node)}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
            <div class="sound-row">
              <span class="sound-name">Level</span>
              <div
                class="sound-meter"
                role="meter"
                aria-label="Microphone level"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={level}
                aria-valuetext={testing ? `${level}%` : "Not listening"}
              >
                <div class="sound-meter-bar" style={{ width: `${level}%` }} />
              </div>
              <button type="button" class="sound-small" onClick={toggleTest}>
                {testing ? "Stop" : "Test microphone"}
              </button>
            </div>
            <p class="sound-note">
              The test shows how loud you are. Nothing is recorded or kept, and it stops after 10 seconds.
            </p>
          </>
        ) : null}
      </section>

      {apps.length > 0 ? (
        <section aria-labelledby="sound-apps-h">
          <h2 id="sound-apps-h">Apps</h2>
          {apps.map((a) => (
            <div class="sound-row" key={a.node}>
              <span class="sound-name" title={a.name}>
                {a.name}
              </span>
              <Slider
                label={`${a.name} volume`}
                value={a.percent}
                onChange={(v) => {
                  setReply((r) =>
                    r ? { ...r, apps: r.apps.map((x) => (x.node === a.node ? { ...x, percent: v } : x)) } : r,
                  );
                  change(appCall({ call: "sound_set_app_volume", args: { node: a.node, percent: v } }));
                }}
              />
              <span class="sound-value">{`${a.percent}%`}</span>
            </div>
          ))}
        </section>
      ) : null}
    </main>
  );
}
