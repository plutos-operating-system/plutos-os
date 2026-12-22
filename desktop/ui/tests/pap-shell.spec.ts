// The shell's see-only PAP trees (Task 15): the dock, the menu bar, the app
// grid and the home publish what they show (startShellProvider in
// src/lib/bridge.ts) as frames with no action and no verb; every other shell
// surface (the cc bar, banners, dialogs, the lock screen, the greeter...)
// never starts a provider; a protected element (an approval card, a banner)
// is never read; and a shell page never runs or answers an invoke.
import { expect, test, type Page } from "@playwright/test";
import type { Call } from "../src/gen/Call";
import type { Event } from "../src/gen/Event";
import type { PapPageFrame, PapPageNode } from "@plutos/app/pap/types";
import { calls, emit, mount } from "./harness";

const ID = "6f1c2b9e-3d4a-4f5b-8c7d-9e0f1a2b3c4d";

const DOCK: Event = {
  event: "dock",
  data: {
    pinned: [
      { desktop_id: "org.gnome.Nautilus.desktop", name: "Files", detail: null, windows: [], active_window: null },
      { desktop_id: "org.gnome.Ptyxis.desktop", name: "Terminal", detail: null, windows: [], active_window: null },
    ],
    running: [],
  },
};

const APPROVAL: Event = {
  event: "agent_card",
  data: {
    kind: "needs_approval",
    id: ID,
    summary: "I'll free up 22 GB. This is exactly what goes.",
    details: ["Browser cache, 6.1 GB"],
    not_run: [],
    approve_label: "Free up 22 GB",
    place: "device",
  },
};

/** The host says the page is observed as soon as it opens its tree. */
const OBSERVED = { replies: { pap_open: { ok: { on: true } } } };

type FrameCall = Extract<Call, { call: "pap_frame" }>;

async function frames(page: Page): Promise<PapPageFrame[]> {
  return (await calls(page)).filter((c): c is FrameCall => c.call === "pap_frame").map((c) => c.args.frame as PapPageFrame);
}

/** Every node the frames so far carry (snapshot nodes and diff upserts). */
async function nodes(page: Page): Promise<PapPageNode[]> {
  return (await frames(page)).flatMap((f) => (f.kind === "snapshot" ? f.nodes : f.kind === "diff" ? f.upserts : []));
}

/** Waits for a whole snapshot (its last part). */
async function snapshotSent(page: Page) {
  await expect.poll(async () => (await frames(page)).some((f) => f.kind === "snapshot" && !f.more)).toBe(true);
}

/** Waits until a frame has carried a node named `name` (the page's events
 * render after its first snapshot, so a later diff may bring it). */
async function named(page: Page, name: string): Promise<PapPageNode> {
  await expect.poll(async () => (await nodes(page)).some((n) => n.name === name)).toBe(true);
  return (await nodes(page)).findLast((n) => n.name === name)!;
}

/** Every text a node carries, for looking for what must never be read. */
const texts = (n: PapPageNode) => [n.name, n.description, n.key, n.value?.text].filter((t): t is string => typeof t === "string");

const PUBLISHING: [surface: string, events: Event[], shows: string][] = [
  ["dock", [DOCK], "Files"],
  ["menubar", [], ""],
  ["appsgrid", [], ""],
  ["home", [], ""],
];

for (const [surface, events, shows] of PUBLISHING) {
  test(`${surface}_publishes_a_see_only_tree`, async ({ page }) => {
    await mount(page, surface, events, OBSERVED);
    await snapshotSent(page);
    if (shows) await named(page, shows);
    const all = await frames(page);
    for (const f of all) {
      if (f.kind === "snapshot" || f.kind === "diff") {
        expect(f.actions, `${surface}: verbs in a ${f.kind}`).toBeUndefined();
      }
      if (f.kind === "snapshot") expect(f.documents).toBeUndefined();
    }
    const list = await nodes(page);
    expect(list.length).toBeGreaterThan(0);
    for (const n of list) expect(n.actions, `${surface}: node ${n.id} (${n.role} ${n.name})`).toBeUndefined();
  });
}

test("dock_items_are_listed_without_actions", async ({ page }) => {
  await mount(page, "dock", [DOCK], OBSERVED);
  await snapshotSent(page);
  const files = await named(page, "Files");
  expect(files.role).toBe("Button");
  expect(files.actions).toBeUndefined();
});

test("a_card_on_the_dock_is_never_read", async ({ page }) => {
  await mount(page, "dock", [DOCK], OBSERVED);
  await snapshotSent(page);
  await named(page, "Files");
  await emit(page, APPROVAL);
  await expect(page.getByText("Free up 22 GB", { exact: true })).toBeVisible();
  // Whatever diffs the card brought, and then a whole fresh read: none says it.
  await page.waitForTimeout(400);
  const snapshots = async () => (await frames(page)).filter((f) => f.kind === "snapshot" && !f.more).length;
  const before = await snapshots();
  await emit(page, { event: "pap_resync" });
  await expect.poll(snapshots).toBeGreaterThan(before);
  expect((await nodes(page)).some((n) => n.name === "Files")).toBe(true);
  for (const n of await nodes(page)) {
    for (const t of texts(n)) {
      expect(t, `node ${n.id}`).not.toMatch(/22 GB|Browser cache|exactly what goes/);
    }
  }
});

const NEVER: [surface: string, query?: string][] = [
  ["ccbar"],
  ["banners"],
  ["history"],
  ["dialog"],
  ["dialog", "?kind=power"],
  ["lock"],
  ["greeter"],
  ["firstrun"],
  ["control"],
  ["cmdbar"],
  ["osd"],
  ["overview"],
  ["shotbar"],
  ["wallpaper"],
];

for (const [surface, query] of NEVER) {
  test(`${surface}${query ? "_power" : ""}_never_starts_a_provider`, async ({ page }) => {
    await mount(page, surface, [], { ...OBSERVED, query });
    // Even told it is observed, it sends nothing.
    await emit(page, { event: "pap_observed", data: { on: true } }, { event: "pap_resync" });
    await page.waitForTimeout(500);
    const pap = (await calls(page)).filter((c) => c.call.startsWith("pap_"));
    expect(pap, surface).toEqual([]);
  });
}

test("a_shell_page_never_runs_or_answers_an_invoke", async ({ page }) => {
  await mount(page, "dock", [DOCK], OBSERVED);
  await snapshotSent(page);
  const files = await named(page, "Files");
  // As the host would send it; a shell host never does.
  await page.evaluate((node) => {
    const invoke = { requestId: 7, node, action: 1, params: {}, deadlineUnixMs: String(Date.now() + 2000) };
    window.__pikko?.onEvent(JSON.stringify({ event: "pap_invoke", data: invoke }));
  }, files.id);
  await page.waitForTimeout(500);
  const made = (await calls(page)).map((c) => c.call);
  expect(made).not.toContain("apps_launch");
  expect(made.filter((c) => c.startsWith("pap_") && c !== "pap_frame" && c !== "pap_open")).toEqual([]);
});

test("pap_observed_off_stops_the_frames", async ({ page }) => {
  await mount(page, "dock", [DOCK], OBSERVED);
  await snapshotSent(page);
  await named(page, "Files");
  await emit(page, { event: "pap_observed", data: { on: false } });
  await page.waitForTimeout(100);
  const before = (await frames(page)).length;
  await emit(page, APPROVAL);
  await page.waitForTimeout(500);
  expect((await frames(page)).length).toBe(before);
});

test("a_resync_sends_a_fresh_snapshot", async ({ page }) => {
  await mount(page, "dock", [DOCK], OBSERVED);
  await snapshotSent(page);
  const snapshots = async () => (await frames(page)).filter((f) => f.kind === "snapshot").length;
  const before = await snapshots();
  await emit(page, { event: "pap_resync" });
  await expect.poll(snapshots).toBeGreaterThan(before);
  const opens = (await calls(page)).filter((c) => c.call === "pap_open").length;
  expect(opens).toBe(2);
});

// ---- What the shell's trees never say (review of Task 15)

/** Every text the frames so far carry, in any field. */
async function allText(page: Page): Promise<string> {
  return (await nodes(page)).flatMap(texts).join("\n");
}

const SECRET_TITLE = "Bank statement - Private";
const VAULT = "KeePassXC";

const DOCK_WITH_SECRETS: Event = {
  event: "dock",
  data: {
    pinned: [
      { desktop_id: "org.gnome.Nautilus.desktop", name: "Files", detail: null, windows: [], active_window: null },
      {
        desktop_id: "org.keepassxc.KeePassXC.desktop",
        name: VAULT,
        detail: "org.keepassxc.KeePassXC · Passwords.kdbx",
        windows: [7],
        active_window: null,
        never_show: true,
      },
    ],
    running: [
      {
        desktop_id: "firefox_firefox.desktop",
        name: "Firefox",
        detail: `firefox_firefox · ${SECRET_TITLE}`,
        windows: [3],
        active_window: 3,
      },
    ],
  },
};

const BAR = (front: string, detail: string, never?: boolean): Event => ({
  event: "menu_bar",
  data: {
    front_app: front,
    front_detail: detail,
    ...(never ? { front_never_show: true } : {}),
    clock: "Fri 27 Nov  10:42",
    wifi: null,
    network: "cable",
    battery: null,
    looking: false,
  },
});

test("hover_titles_never_enter_the_dock_tree", async ({ page }) => {
  await mount(page, "dock", [DOCK_WITH_SECRETS], OBSERVED);
  await snapshotSent(page);
  await named(page, "Firefox, open");
  const text = await allText(page);
  expect(text).not.toContain(SECRET_TITLE);
  expect(text).not.toContain("firefox_firefox");
  // The dock still says what it shows.
  expect(text).toContain("Files");
});

test("a_never_show_app_is_left_out_of_the_dock_tree", async ({ page }) => {
  await mount(page, "dock", [DOCK_WITH_SECRETS], OBSERVED);
  await snapshotSent(page);
  await named(page, "Firefox, open");
  // On screen, but never named to the assistant.
  await expect(page.getByRole("button", { name: `${VAULT}, open` })).toBeVisible();
  const text = await allText(page);
  expect(text).not.toContain(VAULT);
  expect(text).not.toContain("Passwords.kdbx");
});

test("the_menu_bar_tree_has_no_hover_title_and_no_never_show_app", async ({ page }) => {
  await mount(page, "menubar", [BAR("Firefox", `firefox_firefox · ${SECRET_TITLE}`)], OBSERVED);
  await snapshotSent(page);
  await named(page, "Firefox");
  expect(await allText(page)).not.toContain(SECRET_TITLE);

  await emit(page, BAR(VAULT, "org.keepassxc.KeePassXC · Passwords.kdbx", true));
  await expect(page.locator(".front")).toHaveText(VAULT);
  const snapshots = async () => (await frames(page)).filter((f) => f.kind === "snapshot" && !f.more).length;
  const before = await snapshots();
  await emit(page, { event: "pap_resync" });
  await expect.poll(snapshots).toBeGreaterThan(before);
  const text = await allText(page);
  expect(text).not.toContain(VAULT);
  expect(text).not.toContain("Passwords.kdbx");
});

test("the_home_thread_is_not_in_the_tree", async ({ page }) => {
  await mount(page, "home", [], OBSERVED);
  await snapshotSent(page);
  await named(page, "Working for you");
  await expect(page.locator(".thread .hello h1")).toBeVisible();
  const greeting = (await page.locator(".thread .hello h1").textContent()) ?? "";
  const list = await nodes(page);
  expect(list.some((n) => n.name === "Conversation")).toBe(false);
  expect(greeting.length).toBeGreaterThan(0);
  expect((await allText(page)).includes(greeting)).toBe(false);
});

for (const [surface, field] of [
  ["dock", "#ask"],
  ["home", ".composer input"],
] as const) {
  test(`${surface}_ask_drafts_are_never_read`, async ({ page }) => {
    await mount(page, surface, surface === "dock" ? [DOCK] : [], OBSERVED);
    await snapshotSent(page);
    await page.locator(field).fill("my bank pin is 4321");
    await page.waitForTimeout(400);
    const snapshots = async () => (await frames(page)).filter((f) => f.kind === "snapshot" && !f.more).length;
    const before = await snapshots();
    await emit(page, { event: "pap_resync" });
    await expect.poll(snapshots).toBeGreaterThan(before);
    expect(await allText(page)).not.toContain("4321");
    // The field itself is still there, by its label.
    const ask = (await nodes(page)).filter((n) => n.role === "TextInput" || n.role === "PasswordInput");
    expect(ask.length).toBeGreaterThan(0);
  });
}

test.describe("at scale 2", () => {
  test.use({ deviceScaleFactor: 2 });

  test("bounds are layout points, not device pixels", async ({ page }) => {
    await mount(page, "dock", [DOCK], OBSERVED);
    await snapshotSent(page);
    const { id } = await named(page, "All apps");
    expect(await page.evaluate(() => window.devicePixelRatio)).toBe(2);
    await page.waitForTimeout(400);
    // The node as the frames so far leave it (a diff sends only what changed).
    let all: PapPageNode | undefined;
    for (const f of await frames(page)) {
      const list = f.kind === "snapshot" ? f.nodes : f.kind === "diff" ? f.upserts : [];
      for (const n of list) {
        if (n.id === id) all = { ...all, ...Object.fromEntries(Object.entries(n).filter(([, v]) => v !== undefined)) } as PapPageNode;
      }
    }
    const box = await page.getByRole("button", { name: "All apps" }).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    });
    const b = all!.bounds!;
    for (const [k, v] of Object.entries(box)) expect(Math.abs(b[k as keyof typeof b] - v), k).toBeLessThanOrEqual(1);
  });
});

// ---- A never-show app stays unnamed everywhere in the menu bar's tree

const VAULT_MENUS: Event = {
  event: "app_menu",
  data: {
    app_id: "org.keepassxc.KeePassXC",
    groups: [{ label: "Entry", items: [{ id: "copy", label: "Copy password", shortcut: null, enabled: true, checked: null, separator: false }] }],
  },
};

/** A fresh whole snapshot (after a resync), so diffs can't hide anything. */
async function freshSnapshot(page: Page) {
  const snapshots = async () => (await frames(page)).filter((f) => f.kind === "snapshot" && !f.more).length;
  const before = await snapshots();
  await emit(page, { event: "pap_resync" });
  await expect.poll(snapshots).toBeGreaterThan(before);
}

test("a_never_show_front_apps_menus_are_left_out", async ({ page }) => {
  await mount(page, "menubar", [BAR(VAULT, "org.keepassxc.KeePassXC · Passwords.kdbx", true), VAULT_MENUS], OBSERVED);
  await snapshotSent(page);
  await expect(page.getByRole("navigation", { name: `${VAULT} menus` })).toBeVisible();
  await freshSnapshot(page);
  const text = await allText(page);
  expect(text).not.toContain(VAULT);
  expect(text).not.toContain("Copy password");
  expect(text).not.toContain("Entry");
});

test("an_ordinary_front_apps_menus_are_in_the_tree", async ({ page }) => {
  await mount(page, "menubar", [BAR("Notes", "org.pikkoos.Notes · Groceries"), { ...VAULT_MENUS, data: { ...(VAULT_MENUS as Extract<Event, { event: "app_menu" }>).data, app_id: "notes" } }], OBSERVED);
  await snapshotSent(page);
  await named(page, "Notes menus");
  expect(await allText(page)).not.toContain("Groceries");
});

test("a_never_show_app_using_the_microphone_is_an_app", async ({ page }) => {
  const privacy: Event = { event: "privacy", data: { camera: [], microphone: ["Notes", VAULT, "Bitwarden"], never_show: [VAULT, "Bitwarden"] } };
  await mount(page, "menubar", [BAR("Files", "")], OBSERVED);
  await snapshotSent(page);
  await emit(page, privacy);
  // The dot stays, and says an app uses the microphone.
  const dot = page.locator('[data-part="privacy-microphone"]');
  await expect(dot).toHaveAccessibleName("Microphone is in use by Notes, an app");
  await dot.click();
  // On screen the card names them all (the person's own screen)...
  await expect(page.locator(".privacy-apps li")).toHaveText(["Notes", VAULT, "Bitwarden"]);
  await freshSnapshot(page);
  // ...and the assistant's tree never does.
  const text = await allText(page);
  expect(text).toContain("Microphone is in use by Notes, an app");
  expect(text).not.toContain(VAULT);
  expect(text).not.toContain("Bitwarden");
  expect((await nodes(page)).some((n) => n.name === "Notes")).toBe(true);
});
