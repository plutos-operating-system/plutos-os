# Built-in apps in their own folders

A built-in app can live in one folder here, `desktop/apps/<dir>/`, with its
manifest, icon, backend, page and tests together. The build finds it from that
folder: nothing else names it by hand except one line of rights. The System
monitor (`monitor/`) is the first app made this way; copy it.

Most of the other folders here (browser, camera, office and so on) are older
apps and their data. They don't follow this layout yet.

## The folder

```
desktop/apps/<dir>/
  app.toml            the manifest (below)
  icon.svg            its icon; every app has its own
  backend/            optional: a Rust crate that answers the page's calls
    Cargo.toml        publish = false; a `host` feature for anything that needs GLib
    src/lib.rs        the app's Call type and its plutos_app::App
    tests/
  ui/                 optional: the page
    index.tsx         the page's entry; the build picks it up when it exists
    gen/              the backend's TypeScript types, written by its tests (ts-rs)
  tests/
    *.spec.ts         Playwright tests of the page (the "apps" project)
    t_*.sh            rig tests, run by desktop/docker/app-tests/run.sh by name
```

## The manifest

`app.toml` says who the app is and how it starts. For example, the monitor's:

```toml
id = "org.pikkoos.Monitor"
name = "System monitor"
command = "monitor"
comment = "See what each app is using, and quit one that slows the computer down"
window = { width = 720, height = 600 }
targets = false
categories = ["System", "Monitor"]
keywords = ["task manager", "activity", "processes", "memory", "cpu", "slow"]
owns = ["monitor"]
```

- `id`: reverse-DNS; also its bus name and its desktop entry's name.
- `name`: the window title and the launcher's name.
- `command`: it runs as `pikko-app <command>`; the page is built into
  `dist/apps/<command>/`. `aliases` are other words for it.
- `window`: the window's size, which the Playwright tests use too.
- `targets`: whether it opens the files and addresses on its command line.
- `categories`, `comment`, `keywords`: for the launcher.
- `owns`: the call namespaces its backend answers. Left out, it is the
  command's name when there is a backend, and none when there isn't.
- `pap`: whether its page publishes its tree over PAP (yes when left out).

`core/plutos-app/src/manifest.rs` holds the rules for each field (lengths,
characters, the words a command can't be). Unknown keys are refused.

## Rights: one line, by hand

The namespaces in `owns` must be given to the app in `APP_NAMESPACES`, in
`core/pikko-ipc/src/app_rights.rs`: one line, `("<id>", &["<namespace>"])`, in
id order. That file is written by hand and reviewed by its owner; the build
refuses an `owns` it doesn't list. A namespace belongs to one app only, and
`app`, `pap` and anything starting `app_` or `pap_` are the host's.

Built-in PAP rights are a separate choice: `BUILTIN_APPS`, in
`core/pikko-ipc/src/pap_rights.rs`, also reviewed by hand. Adding a folder
here doesn't put an app on that list.

## Generating the registries

After adding or changing an app's folder, from `desktop/ui`:

```
npm run apps:gen
```

It writes the registries from every `app.toml` (the crate the app host links,
`apps.gen.json` for the UI build, `apps.gen.sh` for the rig's scripts, the
desktop entries, the package's asset lines), updates `desktop/Cargo.lock`, and
regenerates the icon list. Commit what it changes. CI runs it with `--check`
and fails when anything is out of date. Never edit the generated files.

## Tests

- The backend's own: `cargo test -p <its crate>`, through
  `plutos_app::testing::Harness`, with no host and no GLib.
- The page's: `desktop/apps/<dir>/tests/*.spec.ts`, which import the
  harness from `../../../ui/tests/harness`. `npx playwright test` in
  `desktop/ui` runs them as the "apps" project. (`desktop/apps/package.json`
  only makes them ES modules; nothing is installed here.)
- In the rig: `desktop/apps/<dir>/tests/t_<name>.sh`, as the tests in
  `desktop/docker/app-tests/` are written. `run.sh <name>` runs one, and
  `run.sh` with no names runs them all, these included.

## Not supported yet

The build refuses these in a manifest for now: `flags` (launch flags),
`framed_pages`, `top_tabs`, and any `csp` other than `"default"` (named
exceptions). An app that needs one of them stays where it is for now.
