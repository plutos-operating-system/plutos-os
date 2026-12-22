// Date & time: set the clock from the network, the 12 or 24 hour clock, and
// the time zone. The zone is picked from the list the computer gives (the
// search box only narrows it); changing the clock or the zone asks for the
// computer's permission, which the system shows itself.
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type { TimeInfoReply } from "../../../gen/apps/TimeInfoReply";
import { appCall } from "@plutos/app/appbridge";
import { usePref } from "../../../lib/prefs";
import "./small.css";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The most zones listed at once; typing narrows the rest. */
const SHOWN = 40;

/** `Asia/Kolkata` as "Asia / Kolkata"; underscores are spaces. */
export const zoneLabel = (z: string): string => z.replace(/_/g, " ").replace(/\//g, " / ");

export function zonesMatching(zones: string[], query: string): string[] {
  const words = query
    .toLowerCase()
    .split(/[\s/_]+/)
    .filter(Boolean);
  if (words.length === 0) return zones;
  return zones.filter((z) => {
    const hay = z.toLowerCase().replace(/_/g, " ");
    return words.every((w) => hay.includes(w));
  });
}

export function Time() {
  const [info, setInfo] = useState<TimeInfoReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const clock = usePref<string>("clock_format");

  const fail = useCallback((e: unknown) => setError(words(e)), []);

  useEffect(() => {
    appCall({ call: "time_info" }).then((r) => setInfo(r as TimeInfoReply), fail);
  }, [fail]);

  const matches = useMemo(() => zonesMatching(info?.zones ?? [], query), [info, query]);

  const setAuto = (on: boolean) => {
    setError(null);
    appCall({ call: "time_set_auto", args: { on } }).then((r) => setInfo(r as TimeInfoReply), fail);
  };
  const setZone = (zone: string) => {
    setError(null);
    appCall({ call: "time_set_zone", args: { zone } }).then((r) => {
      setInfo(r as TimeInfoReply);
      setQuery("");
    }, fail);
  };

  return (
    <main class="small" aria-label="Date and time">
      {error ? (
        <p class="small-error" role="alert">
          {error}
        </p>
      ) : null}

      <section aria-labelledby="time-clock-h">
        <h2 id="time-clock-h">Clock</h2>
        <div class="small-row">
          <label class="small-name" for="time-auto">
            Set the time automatically
          </label>
          <input
            id="time-auto"
            type="checkbox"
            role="switch"
            data-pap-key="settings.time.auto"
            disabled={info === null || !info.can_ntp}
            checked={info?.ntp === true}
            onChange={(e) => setAuto((e.target as HTMLInputElement).checked)}
          />
        </div>
        {info && !info.can_ntp ? (
          <p class="small-note">This computer can't set the time from the network.</p>
        ) : null}
        <div class="small-row">
          <label class="small-name" for="time-format">
            Show the time as
          </label>
          <select
            id="time-format"
            disabled={clock.value === undefined}
            value={clock.value ?? ""}
            onChange={(e) => void clock.set((e.target as HTMLSelectElement).value)}
          >
            {clock.value === undefined ? <option value="">Not available yet</option> : null}
            <option value="12h">12-hour (3:30 PM)</option>
            <option value="24h">24-hour (15:30)</option>
          </select>
          {clock.error ? (
            <span class="small-error" role="alert">
              {clock.error}
            </span>
          ) : null}
        </div>
      </section>

      <section aria-labelledby="time-zone-h">
        <h2 id="time-zone-h">Time zone</h2>
        <div class="small-row">
          <span class="small-name">Now</span>
          <span class="small-value">{info ? zoneLabel(info.zone) : ""}</span>
        </div>
        <div class="small-row">
          <label class="small-name" for="time-search">
            Find a place
          </label>
          <input
            id="time-search"
            type="search"
            autocomplete="off"
            value={query}
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
          />
        </div>
        <p class="small-note" role="status">
          {matches.length === 0
            ? "No place matches."
            : matches.length > SHOWN
              ? `Showing ${SHOWN} of ${matches.length}. Keep typing to narrow the list.`
              : `${matches.length} ${matches.length === 1 ? "place" : "places"}.`}
        </p>
        <ul class="small-zones" aria-label="Time zones">
          {matches.slice(0, SHOWN).map((z) => (
            <li key={z}>
              <button
                type="button"
                class="small-zone"
                aria-current={info?.zone === z ? "true" : undefined}
                onClick={() => setZone(z)}
              >
                {zoneLabel(z)}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
