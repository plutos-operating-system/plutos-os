// Apps: the default app for each kind of thing, the apps that start when you
// sign in, and what each app may use (camera, microphone, location,
// notifications, screenshots).
//
// This page installs nothing (the App Store is its own place). Permissions can
// only be taken away here, never given. The helpers Pikko needs at sign-in are
// shown but have no switch. App names come from the apps themselves: they are
// drawn as text only.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { AppsDefaultsReply } from "../../../gen/apps/AppsDefaultsReply";
import type { AppsPermissionsReply } from "../../../gen/apps/AppsPermissionsReply";
import type { AppsStartupReply } from "../../../gen/apps/AppsStartupReply";
import type { DefaultRow } from "../../../gen/apps/DefaultRow";
import type { PermApp } from "../../../gen/apps/PermApp";
import type { PermTable } from "../../../gen/apps/PermTable";
import type { StartupRow } from "../../../gen/apps/StartupRow";
import { appCall } from "@plutos/app/appbridge";
import "./apps.css";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The labels of one app's grants in one table, as one line ("Camera, Microphone"). */
export function grantGroups(app: PermApp): { table: PermTable; text: string }[] {
  const groups: { table: PermTable; text: string }[] = [];
  for (const g of app.grants) {
    const found = groups.find((x) => x.table === g.table);
    if (found) found.text += `, ${g.label}`;
    else groups.push({ table: g.table, text: g.label });
  }
  return groups;
}

export function Apps() {
  const [defaults, setDefaults] = useState<DefaultRow[] | null>(null);
  const [startup, setStartup] = useState<AppsStartupReply | null>(null);
  const [perms, setPerms] = useState<PermApp[] | null>(null);
  const [adding, setAdding] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Bumped by every change the person makes: a list asked for earlier is old.
  const changes = useRef(0);
  const fail = useCallback((e: unknown) => setError(words(e)), []);

  useEffect(() => {
    const seen = changes.current;
    const fresh = () => seen === changes.current;
    appCall({ call: "apps_defaults_list" }).then((r) => {
      if (fresh()) setDefaults((r as AppsDefaultsReply).rows);
    }, fail);
    appCall({ call: "apps_startup_list" }).then((r) => {
      if (fresh()) setStartup(r as AppsStartupReply);
    }, fail);
    appCall({ call: "apps_permissions" }).then((r) => {
      if (fresh()) setPerms((r as AppsPermissionsReply).apps);
    }, fail);
  }, [fail]);

  const setDefault = (row: DefaultRow, desktopId: string) => {
    if (!desktopId) return;
    setError(null);
    changes.current += 1;
    const before = defaults;
    setDefaults((l) => l?.map((r) => (r.kind === row.kind ? { ...r, current: desktopId } : r)) ?? l);
    appCall({ call: "apps_default_set", args: { kind: row.kind, desktop_id: desktopId } }).then(
      (r) => setDefaults((r as AppsDefaultsReply).rows),
      (e) => {
        fail(e);
        setDefaults(before);
      },
    );
  };

  const setStart = (desktopId: string, on: boolean) => {
    setError(null);
    changes.current += 1;
    appCall({ call: "apps_startup_set", args: { desktop_id: desktopId, on } }).then(
      (r) => setStartup(r as AppsStartupReply),
      fail,
    );
  };

  const revoke = (app: PermApp, table: PermTable) => {
    setError(null);
    changes.current += 1;
    appCall({ call: "apps_revoke", args: { app_id: app.app_id, table } }).then(
      (r) => setPerms((r as AppsPermissionsReply).apps),
      fail,
    );
  };

  return (
    <main class="apps" aria-label="Apps">
      {error ? (
        <p class="apps-error" role="alert">
          {error}
        </p>
      ) : null}

      <section aria-labelledby="apps-default-h">
        <h2 id="apps-default-h">Default apps</h2>
        <ul class="apps-list">
          {(defaults ?? []).map((row) => (
            <li key={row.kind} class="apps-row">
              <label class="apps-name" for={`apps-default-${row.kind}`}>
                {row.label}
              </label>
              <select
                id={`apps-default-${row.kind}`}
                value={row.current ?? ""}
                disabled={row.candidates.length === 0}
                onChange={(e) => setDefault(row, (e.target as HTMLSelectElement).value)}
              >
                {row.current === null || !row.candidates.some((c) => c.desktop_id === row.current) ? (
                  <option value="">{row.candidates.length === 0 ? "No app available" : "Choose an app"}</option>
                ) : null}
                {row.candidates.map((c) => (
                  <option key={c.desktop_id} value={c.desktop_id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="apps-start-h">
        <h2 id="apps-start-h">Start when I sign in</h2>
        {startup && startup.apps.length === 0 ? (
          <p class="apps-note">No apps start when you sign in.</p>
        ) : null}
        <ul class="apps-list">
          {(startup?.apps ?? []).map((app: StartupRow) => (
            <li key={app.desktop_id} class="apps-row">
              <span class="apps-name">{app.name}</span>
              {app.locked ? (
                <span class="apps-what">Needed by Plutos</span>
              ) : (
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={`Start ${app.name} when I sign in`}
                  data-pap-key={`settings.apps.startup.${app.desktop_id}`}
                  checked={app.on}
                  onChange={(e) => setStart(app.desktop_id, (e.target as HTMLInputElement).checked)}
                />
              )}
            </li>
          ))}
        </ul>
        {startup && startup.addable.length > 0 ? (
          <div class="apps-row">
            <label class="apps-name" for="apps-add">
              Add an app
            </label>
            <select id="apps-add" value={adding} onChange={(e) => setAdding((e.target as HTMLSelectElement).value)}>
              <option value="">Choose an app</option>
              {startup.addable.map((c) => (
                <option key={c.desktop_id} value={c.desktop_id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              class="apps-small"
              disabled={adding === ""}
              onClick={() => {
                setStart(adding, true);
                setAdding("");
              }}
            >
              Add
            </button>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="apps-perm-h">
        <h2 id="apps-perm-h">What apps can use</h2>
        {perms && perms.length === 0 ? <p class="apps-note">No app has been given extra access.</p> : null}
        <ul class="apps-list">
          {(perms ?? []).map((app) =>
            grantGroups(app).map((g) => (
              <li key={`${app.app_id}/${g.table}`} class="apps-row">
                <span class="apps-name">{app.name}</span>
                <span class="apps-what">{g.text}</span>
                <button
                  type="button"
                  class="apps-small"
                  aria-label={`Take away ${g.text} from ${app.name}`}
                  onClick={() => revoke(app, g.table)}
                >
                  Take away
                </button>
              </li>
            )),
          )}
        </ul>
        <p class="apps-note">
          An app asks again the next time it needs one of these. To add apps, use the App Store.
        </p>
      </section>
    </main>
  );
}
