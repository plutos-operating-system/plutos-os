// Power & battery: the battery (percent, state, health), the power mode, the
// timers (screen off, lock, sleep), what closing the lid does, Battery saver,
// and "Restart into Windows" where the boot loader offers it.
//
// The timers are plain settings written through the host (`usePref`); the page
// shows minutes and the screen-off and lock timers are stored in seconds. A
// stored value that is not one of the choices shows as "Custom: N minutes" and
// is left alone until the person picks. On a computer without a battery there
// is no battery, battery-saver or lid row, and the timers are not split into
// "on battery" and "on power".
//
// Restart into Windows asks first, and says to save work. Everything shown
// from the system is a number, a state word or one of three profile names.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Battery } from "../../../gen/apps/Battery";
import type { PowerReply } from "../../../gen/apps/PowerReply";
import type { Profile } from "../../../gen/apps/Profile";
import { appCall } from "@plutos/app/appbridge";
import { usePref } from "../../../lib/prefs";
import { type Choice, LOCK_CHOICES, SCREEN_OFF_CHOICES, SLEEP_CHOICES, optionsFor } from "./powerChoices";
import "./power.css";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const POLL_MS = 5000;

const PROFILE_LABELS: Record<Profile, string> = {
  "power-saver": "Power saver",
  balanced: "Balanced",
  performance: "Performance",
};

const STATE_WORDS: Record<Battery["state"], string> = {
  charging: "Charging",
  discharging: "On battery",
  full: "Fully charged",
  empty: "Empty",
};

function TimerRow({
  id,
  label,
  choices,
  unit,
  pref,
}: {
  id: string;
  label: string;
  choices: Choice[];
  unit: "seconds" | "minutes";
  pref: ReturnType<typeof usePref<number>>;
}) {
  const options = optionsFor(choices, pref.value, unit);
  return (
    <div class="power-row">
      <label class="power-name" for={id}>
        {label}
      </label>
      <select
        id={id}
        disabled={pref.value === undefined}
        value={pref.value === undefined ? "" : String(pref.value)}
        onChange={(e) => void pref.set(Number((e.target as HTMLSelectElement).value))}
      >
        {pref.value === undefined ? <option value="">Not available yet</option> : null}
        {options.map((o) => (
          <option key={o.value} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
      {pref.error ? (
        <span class="power-error" role="alert">
          {pref.error}
        </span>
      ) : null}
    </div>
  );
}

export function Power() {
  const [info, setInfo] = useState<PowerReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // Bumped by every change the person makes: a look asked for earlier is old.
  const changes = useRef(0);
  const cancel = useRef<HTMLButtonElement>(null);

  const screenBattery = usePref<number>("screen_off_battery");
  const screenPower = usePref<number>("screen_off_power");
  const lockAfter = usePref<number>("lock_after_off");
  const sleepBattery = usePref<number>("sleep_battery_minutes");
  const sleepAc = usePref<number>("sleep_ac_minutes");
  const lidAction = usePref<string>("lid_close_action");
  const saver = usePref<boolean>("battery_saver_auto");

  const fail = useCallback((e: unknown) => setError(words(e)), []);

  const load = useCallback(() => {
    const seen = changes.current;
    return appCall({ call: "power_info" }).then((r) => {
      if (seen === changes.current) setInfo(r as PowerReply);
    }, fail);
  }, [fail]);

  useEffect(() => {
    void load();
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    const focus = () => void load();
    window.addEventListener("focus", focus);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener("focus", focus);
    };
  }, [load]);

  useEffect(() => {
    if (asking) cancel.current?.focus();
  }, [asking]);

  const battery = info?.battery ?? null;
  const hasBattery = battery !== null;

  const chooseProfile = (profile: Profile) => {
    setError(null);
    changes.current += 1;
    appCall({ call: "power_set_profile", args: { profile } }).then((r) => setInfo(r as PowerReply), fail);
  };

  const restart = () => {
    setError(null);
    setAsking(false);
    appCall({ call: "power_restart_into_windows" }).catch(fail);
  };

  return (
    <main class="power" aria-label="Power and battery">
      {error ? (
        <p class="power-error" role="alert">
          {error}
        </p>
      ) : null}

      {battery ? (
        <section aria-labelledby="power-battery-h">
          <h2 id="power-battery-h">Battery</h2>
          <div class="power-row">
            <span class="power-name">Charge</span>
            <div
              class="power-meter"
              role="meter"
              aria-label="Battery level"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={battery.percent}
              aria-valuetext={`${battery.percent}%, ${STATE_WORDS[battery.state].toLowerCase()}`}
            >
              <div class="power-meter-bar" style={{ width: `${battery.percent}%` }} />
            </div>
            <span class="power-value">{`${battery.percent}%`}</span>
          </div>
          <p class="power-note">{STATE_WORDS[battery.state]}</p>
          {battery.health_percent != null ? (
            <p class="power-note">
              {`Battery health: ${battery.health_percent}% of its original capacity.`}
            </p>
          ) : null}
          <div class="power-row">
            <label class="power-name" for="power-saver-auto">
              Turn on battery saver at 20%
            </label>
            <input
              id="power-saver-auto"
              type="checkbox"
              role="switch"
              data-pap-key="settings.power.saver_auto"
              disabled={saver.value === undefined}
              checked={saver.value === true}
              onChange={(e) => void saver.set((e.target as HTMLInputElement).checked)}
            />
            {saver.error ? (
              <span class="power-error" role="alert">
                {saver.error}
              </span>
            ) : null}
          </div>
        </section>
      ) : null}

      {info && info.profiles.length > 0 ? (
        <section aria-labelledby="power-mode-h">
          <h2 id="power-mode-h">Power mode</h2>
          <div class="power-row">
            <label class="power-name" for="power-profile">
              Balance speed and battery life
            </label>
            <select
              id="power-profile"
              value={info.profile ?? ""}
              onChange={(e) => chooseProfile((e.target as HTMLSelectElement).value as Profile)}
            >
              {info.profile === null ? <option value="">Not set</option> : null}
              {info.profiles.map((p) => (
                <option key={p} value={p}>
                  {PROFILE_LABELS[p]}
                </option>
              ))}
            </select>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="power-screen-h">
        <h2 id="power-screen-h">Screen and sleep</h2>
        {hasBattery ? (
          <>
            <TimerRow
              id="power-screen-battery"
              label="Turn the screen off after, on battery"
              choices={SCREEN_OFF_CHOICES}
              unit="seconds"
              pref={screenBattery}
            />
            <TimerRow
              id="power-screen-power"
              label="Turn the screen off after, on power"
              choices={SCREEN_OFF_CHOICES}
              unit="seconds"
              pref={screenPower}
            />
          </>
        ) : (
          <TimerRow
            id="power-screen-power"
            label="Turn the screen off after"
            choices={SCREEN_OFF_CHOICES}
            unit="seconds"
            pref={screenPower}
          />
        )}
        <TimerRow
          id="power-lock"
          label="Lock after the screen is off"
          choices={LOCK_CHOICES}
          unit="seconds"
          pref={lockAfter}
        />
        {hasBattery ? (
          <>
            <TimerRow
              id="power-sleep-battery"
              label="Sleep after, on battery"
              choices={SLEEP_CHOICES}
              unit="minutes"
              pref={sleepBattery}
            />
            <TimerRow
              id="power-sleep-power"
              label="Sleep after, on power"
              choices={SLEEP_CHOICES}
              unit="minutes"
              pref={sleepAc}
            />
          </>
        ) : (
          <TimerRow
            id="power-sleep-power"
            label="Sleep after"
            choices={SLEEP_CHOICES}
            unit="minutes"
            pref={sleepAc}
          />
        )}
        {hasBattery ? (
          <div class="power-row">
            <label class="power-name" for="power-lid">
              When the lid closes
            </label>
            <select
              id="power-lid"
              disabled={lidAction.value === undefined}
              value={lidAction.value ?? ""}
              onChange={(e) => void lidAction.set((e.target as HTMLSelectElement).value)}
            >
              {lidAction.value === undefined ? <option value="">Not available yet</option> : null}
              <option value="sleep">Sleep</option>
              <option value="nothing">Do nothing</option>
            </select>
            {lidAction.error ? (
              <span class="power-error" role="alert">
                {lidAction.error}
              </span>
            ) : null}
          </div>
        ) : null}
        {hasBattery ? (
          <p class="power-note">
            With another screen connected and the computer on power, closing the lid keeps working.
          </p>
        ) : null}
      </section>

      {info?.windows_entry ? (
        <section aria-labelledby="power-windows-h">
          <h2 id="power-windows-h">Windows</h2>
          {asking ? (
            <div class="power-ask" role="alertdialog" aria-labelledby="power-ask-h" aria-describedby="power-ask-d">
              <p id="power-ask-h" class="power-ask-h">
                Restart into Windows?
              </p>
              <p id="power-ask-d" class="power-note">
                Save your work first. The computer restarts now and starts Windows this once.
              </p>
              <div class="power-buttons">
                <button type="button" class="power-small" onClick={restart}>
                  Restart
                </button>
                <button
                  type="button"
                  class="power-small"
                  ref={cancel}
                  onClick={() => setAsking(false)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setAsking(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div class="power-row">
              <span class="power-name">Start Windows on the next restart</span>
              <button type="button" class="power-small" onClick={() => setAsking(true)}>
                Restart into Windows
              </button>
            </div>
          )}
        </section>
      ) : null}
    </main>
  );
}
