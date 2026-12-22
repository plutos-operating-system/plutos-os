// Notifications & Focus: quiet hours, the alert sound and, for each app that
// can post, whether its banners show and whether it plays the sound.
//
// Quiet hours, the alert sound and the apps' rules are all the shell's to
// follow; this page only writes them (quiet hours and the sound as plain
// settings through the host, the apps' rules with `notify_rule_set`). An app
// with banners off still lands in the notification history. Critical
// notifications always show. There is no lock-screen switch: the lock screen
// shows only how many notifications are waiting, and the fixed line at the
// end of the page says so in plain text.
//
// App names come from the apps themselves: they are drawn as text only.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { NotifyAppView } from "../../../gen/apps/NotifyAppView";
import type { NotifyRule } from "../../../gen/apps/NotifyRule";
import type { NotifyRulesReply } from "../../../gen/apps/NotifyRulesReply";
import { appCall } from "@plutos/app/appbridge";
import { usePref } from "../../../lib/prefs";
import "./notifications.css";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const LOCK_SCREEN_LINE =
  "The lock screen shows only how many notifications are waiting, never what they say.";

const SOUNDS: [string, string][] = [
  ["message", "Message"],
  ["bell", "Bell"],
  ["complete", "Done"],
  ["off", "Off"],
];

export function Notifications() {
  const quiet = usePref<boolean>("quiet_hours");
  const from = usePref<string>("quiet_from");
  const to = usePref<string>("quiet_to");
  const sound = usePref<string>("alert_sound");
  const [apps, setApps] = useState<NotifyAppView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped by every change the person makes: a list asked for earlier is old.
  const changes = useRef(0);
  const fail = useCallback((e: unknown) => setError(words(e)), []);

  useEffect(() => {
    const seen = changes.current;
    appCall({ call: "notify_rules_list" }).then((r) => {
      if (seen === changes.current) setApps((r as NotifyRulesReply).apps);
    }, fail);
  }, [fail]);

  const setRule = (app: NotifyAppView, change: Partial<NotifyRule>) => {
    setError(null);
    changes.current += 1;
    const rule: NotifyRule = { ...app.rule, ...change };
    // Shown at once; the host's answer (the list as saved) replaces it, and a
    // refusal puts the old rule back.
    setApps((list) => list?.map((a) => (a.desktop_id === app.desktop_id ? { ...a, rule } : a)) ?? list);
    appCall({ call: "notify_rule_set", args: { desktop_id: app.desktop_id, rule } }).then(
      (r) => setApps((r as NotifyRulesReply).apps),
      (e) => {
        fail(e);
        setApps((list) => list?.map((a) => (a.desktop_id === app.desktop_id ? app : a)) ?? list);
      },
    );
  };

  const preview = () => {
    setError(null);
    appCall({ call: "notify_alert_preview" }).catch(fail);
  };

  const timeChange = (pref: typeof from) => (e: Event) => {
    const v = (e.target as HTMLInputElement).value;
    if (v) void pref.set(v);
  };

  const prefError = quiet.error ?? from.error ?? to.error ?? sound.error;

  return (
    <main class="notify" aria-label="Notifications & Focus">
      {error || prefError ? (
        <p class="notify-error" role="alert">
          {error ?? prefError}
        </p>
      ) : null}

      <section aria-labelledby="notify-focus-h">
        <h2 id="notify-focus-h">Focus</h2>
        <p class="notify-note">
          Turn Focus on or off from the control centre. While it is on, notifications go to the history
          without a banner.
        </p>
      </section>

      <section aria-labelledby="notify-quiet-h">
        <h2 id="notify-quiet-h">Quiet hours</h2>
        <div class="notify-row">
          <label class="notify-name" for="notify-quiet">
            Hold banners during quiet hours
          </label>
          <input
            id="notify-quiet"
            type="checkbox"
            role="switch"
            data-pap-key="settings.notifications.quiet"
            disabled={quiet.value === undefined}
            checked={quiet.value === true}
            onChange={(e) => void quiet.set((e.target as HTMLInputElement).checked)}
          />
        </div>
        {quiet.value === true ? (
          <div class="notify-row">
            <label for="notify-from">From</label>
            <input
              id="notify-from"
              type="time"
              value={from.value ?? ""}
              disabled={from.value === undefined}
              onChange={timeChange(from)}
            />
            <label for="notify-to">Until</label>
            <input
              id="notify-to"
              type="time"
              value={to.value ?? ""}
              disabled={to.value === undefined}
              onChange={timeChange(to)}
            />
          </div>
        ) : null}
        <p class="notify-note">
          Notifications that arrive in quiet hours wait in the history. Urgent ones (critical) still show.
        </p>
      </section>

      <section aria-labelledby="notify-sound-h">
        <h2 id="notify-sound-h">Alert sound</h2>
        <div class="notify-row">
          <label class="notify-name" for="notify-alert">
            Sound for each banner
          </label>
          <select
            id="notify-alert"
            value={sound.value ?? "message"}
            disabled={sound.value === undefined}
            onChange={(e) => void sound.set((e.target as HTMLSelectElement).value)}
          >
            {SOUNDS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <button type="button" class="notify-small" disabled={sound.value === "off"} onClick={preview}>
            Play
          </button>
        </div>
      </section>

      <section aria-labelledby="notify-apps-h">
        <h2 id="notify-apps-h">Apps</h2>
        {apps && apps.length === 0 ? (
          <p class="notify-note">Apps show here after they send a notification.</p>
        ) : null}
        <ul class="notify-apps">
          {(apps ?? []).map((app) => (
            <li key={app.desktop_id} class="notify-row">
              <span class="notify-name">{app.name}</span>
              <label class="notify-switch">
                <span>Banners</span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={`Banners for ${app.name}`}
                  data-pap-key={`settings.notifications.banners.${app.desktop_id}`}
                  checked={app.rule.banners}
                  onChange={(e) => setRule(app, { banners: (e.target as HTMLInputElement).checked })}
                />
              </label>
              <label class="notify-switch">
                <span>Sound</span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={`Sound for ${app.name}`}
                  data-pap-key={`settings.notifications.sound.${app.desktop_id}`}
                  checked={app.rule.sound}
                  onChange={(e) => setRule(app, { sound: (e.target as HTMLInputElement).checked })}
                />
              </label>
            </li>
          ))}
        </ul>
      </section>

      <p class="notify-note notify-lock">{LOCK_SCREEN_LINE}</p>
    </main>
  );
}
