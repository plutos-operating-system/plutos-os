// The App store, a white window: Today, Games, Apps and Library, an app's
// page, and one search. Every answer comes from the host, here
// src/lib/mock-appbridge.ts with canned replies (the real one is Rust,
// desktop/apps/store). Every app, number and picture below is made up for
// these tests and ships nowhere. 1000 x 680 is the window's size; the tall
// ones show a whole page in one golden.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { appCalls, emitApp, mountApp, setReply } from "./harness";

test.use({ locale: "en-GB", timezoneId: "UTC" });

const REACH = { offline: false, snap_down: false, failed: [], offline_line: null, snap_line: null };
const OLD = "The store can't be reached right now. Showing the last list.";
const OFFLINE = "You're offline. Showing what's on this computer.";

/** Demo pictures: flat shapes on one colour, served beside the page. */
const COLOURS: Record<string, [string, string]> = {
  harbour: ["#7fd0e8", "#c6540a"],
  stars: ["#141c4a", "#f2b45c"],
  kitchen: ["#ffecc2", "#c52f36"],
  drift: ["#ff9c5b", "#b0336b"],
  chess: ["#1c3a34", "#f2b45c"],
  town: ["#cfdefc", "#1f4fc4"],
  paint: ["#ffe1da", "#6a4fc8"],
  white: ["#ffffff", "#ffffff"],
};
const picture = (name: string) => ({ src: `/demo/${name}.svg`, caption: "", width: 1600, height: 900 });

const entry = (name: string, summary: string, art: string, over: Record<string, unknown> = {}) => ({
  source: "flatpak",
  source_label: "Flathub",
  id: `org.example.${name.replace(/\W/g, "")}`,
  name,
  summary,
  icon: `/demo/${art}.svg`,
  verified: false,
  size_text: "",
  ...over,
});
const HARBOUR = entry("Little Harbour", "Fish, trade, sail home", "harbour", { verified: true, size_text: "64 MB" });
const STARS = entry("Star map", "See tonight's sky", "stars");
const COOK = entry("Home cook", "Keep and scale recipes", "kitchen");
const DRIFT = entry("Sunset Drift", "Fast roads, slow evenings", "drift");
const CHESS = entry("Quiet Chess", "One good game a day", "chess");
const TOWN = entry("Block Town", "Build a town street by street", "town");
const PAINT = entry("Colour Room", "Paint with real brushes", "paint");
const SNAP = entry("Picture viewer", "Look through your pictures", "town", { source: "snap", source_label: "Snap Store", id: "picture-viewer", size_text: "41 MB" });
const HARBOUR_APT = { ...HARBOUR, source: "apt", source_label: "Ubuntu", id: "little-harbour", verified: false, size_text: "" };
const LONG = "An app with a very long name that goes on and on, far past the end of any row it could be shown in, and then some more";

const card = (e: ReturnType<typeof entry>, art: string | null) => ({ ...e, picture: art ? picture(art) : null });
const have = (e: ReturnType<typeof entry>, can_open = true) => ({ source: e.source, source_label: e.source_label, id: e.id, name: e.name, icon: e.icon, can_open });
const INSTALLED = { apps: [have(STARS), have(COOK), have(SNAP, false)], failed: [], saved: [], web_apps: [], ready_apps: [] };
const UPDATE = { source: "flatpak", source_label: "Flathub", id: COOK.id, name: COOK.name, icon: COOK.icon, version: "3.2", notes: [{ kind: "text", text: "Scales a recipe with one press." }] };
const TODAY = {
  ...REACH,
  day: "2026-12-25",
  old_line: null,
  app_of_the_day: card(HARBOUR, "harbour"),
  picks: [card(STARS, "stars"), card(COOK, "kitchen"), card(DRIFT, "drift"), card(CHESS, "chess"), card(TOWN, null)],
  featured: [SNAP],
};
const PAGE = {
  ...HARBOUR,
  publisher: "Example makers",
  version: "3.2",
  updated_unix: 1_766_016_000,
  license: "GPL-3.0-or-later",
  description: [
    { kind: "text", text: "Catch fish in the morning, trade them at noon, and be home before dark." },
    { kind: "item", text: "Twelve harbours" },
    { kind: "item", text: "Weather that matters" },
    { kind: "text", text: "Your boat is kept between visits." },
  ],
  releases: [
    { version: "3.2", date_unix: 1_766_016_000, notes: [{ kind: "text", text: "Starts faster, and keeps your place when you come back." }] },
    { version: "3.1", date_unix: 1_763_000_000, notes: [{ kind: "item", text: "A new harbour" }] },
  ],
  picture_count: 3,
  category: "game",
};
const DETAIL = {
  source: "flatpak",
  source_label: "Flathub",
  id: HARBOUR.id,
  name: HARBOUR.name,
  download_text: "64 MB",
  installed_text: "210 MB",
  permissions: [
    { words: "Can see and change the files in your Pictures folder", level: "notice" },
    { words: "Can use the internet", level: "info" },
  ],
  // As the helper answers a Flatpak (pikko_appsrc::answers_in_words).
  answers: [
    { what: "See your files", answer: "Some of your folders", level: "notice" },
    { what: "Use the internet", answer: "Yes", level: "info" },
    { what: "Use your camera", answer: "Asks each time", level: "info" },
    { what: "Use your microphone", answer: "No", level: "info" },
    { what: "See your other windows", answer: "No", level: "info" },
    { what: "Run programs outside its sandbox", answer: "No", level: "info" },
  ],
  needs_snap_service: false,
  steps: [],
};
const REPLIES: Record<string, unknown> = {
  store_refresh: REACH,
  store_installed: INSTALLED,
  store_made_apps: { apps: [] },
  store_today: TODAY,
  store_picked: { apps: [PAINT, DRIFT, CHESS] },
  store_updates: { apps: [], unsure: false },
  store_category: { category: "game", old_line: null, apps: [HARBOUR, DRIFT, CHESS, TOWN, STARS] },
  store_search: { ...REACH, rows: [{ default: HARBOUR, others: [HARBOUR_APT] }, { default: SNAP, others: [] }] },
  store_page: PAGE,
  store_pictures: { pictures: [picture("harbour"), { ...picture("stars"), caption: "The harbour at night" }, picture("town")] },
  store_detail: DETAIL,
  store_install: { state: "waiting", message: "" },
  store_update: { state: "waiting", message: "" },
  store_remove: { state: "waiting", message: "" },
  store_open: { opened: true },
};

const WHITE = "rgb(255, 255, 255)";
const INK = "rgb(18, 21, 28)";
const BRAND = "rgb(31, 79, 196)";
const CHOSEN = "rgb(231, 238, 252)";
const WORKING = "rgb(23, 138, 108)";
const NEEDS_YOU = "rgb(229, 72, 77)";

async function serious(page: Page) {
  const r = await new AxeBuilder({ page }).analyze();
  return r.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

/** Opens the store on Christmas Day 2026, with these answers over the usual. */
async function store(page: Page, over: Record<string, unknown> = {}, size?: { width: number; height: number }) {
  await page.clock.setFixedTime(new Date("2026-12-25T10:00:00Z"));
  await page.route("**/demo/*.svg", (route) => {
    const [ground, shape] = COLOURS[/demo\/(\w+)\.svg/.exec(route.request().url())?.[1] ?? ""] ?? ["#ccc", "#999"];
    const body = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice"><rect width="160" height="90" fill="${ground}"/><circle cx="80" cy="40" r="22" fill="${shape}"/></svg>`;
    return route.fulfill({ contentType: "image/svg+xml", body });
  });
  await mountApp(page, "store", { replies: { ...REPLIES, ...over }, size });
  await expect(page.getByText("Getting the app list…")).toHaveCount(0);
  // No hover over what is checked or drawn.
  await page.mouse.move(0, 0);
}

const tab = (page: Page, name: string | RegExp) => page.getByRole("tab", { name });
const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });
const calls = async (page: Page, name: string) => (await appCalls(page)).filter((c) => c.call === name);
/** Every picture on the page has loaded, for the goldens. */
const drawn = (page: Page) => expect.poll(() => page.evaluate(() => [...document.images].every((i) => i.complete))).toBe(true);
const settle = (page: Page, data: Record<string, unknown>) => emitApp(page, { event: "settled", data });

async function search(page: Page) {
  await page.getByRole("searchbox", { name: "Search for apps" }).fill("harbour");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("list", { name: "Results" }).locator(":scope > li")).toHaveCount(2);
}

/** Little Harbour's page, from the search (so it has two sources). */
async function harbour(page: Page, over: Record<string, unknown> = {}, size?: { width: number; height: number }) {
  await store(page, over, size);
  await search(page);
  await page.getByRole("list", { name: "Results" }).getByRole("button", { name: /^Little Harbour/ }).first().click();
  await expect(page.getByRole("list", { name: "What it can do" })).toBeVisible();
  await page.mouse.move(0, 0);
}

test("Today: the app of the day, the week's picks, picks for you and the Snap Store's", async ({ page }) => {
  await store(page, {}, { width: 1000, height: 1420 });
  await expect(heading(page, /^Friday,? 25 December$/)).toBeVisible();
  const first = page.getByRole("button", { name: /^App of the day/ });
  await expect(first).toContainText("Little Harbour");
  await expect(page.getByRole("button", { name: /^This week's pick/ })).toHaveCount(2);
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["More picks this week", "Picked for you", "From the Snap Store"]);
  await expect(page.getByText("The list is never sent anywhere.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Picked for you" }).getByRole("button", { name: "Install Colour Room" })).toBeVisible();
  // Nothing that isn't built, or that nobody measured, is promised.
  await expect(page.getByRole("tab")).toHaveText(["Today", "Games", "Apps", "Library"]);
  await expect(page.getByRole("main")).not.toContainText(/rating|review|event|chart|installs this week|\$|£|€/i);
  expect(await serious(page)).toEqual([]);
  await drawn(page);
  await expect(page).toHaveScreenshot("store-today.png");
});

test("words on a card are over the shade, whatever the picture", async ({ page }) => {
  await store(page, { store_today: { ...TODAY, app_of_the_day: card({ ...HARBOUR, name: LONG, summary: LONG }, "white") } });
  const at = await page.locator(".card.big").evaluate((el) => {
    const words = el.querySelector(".card-words")!;
    const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    // The page's own shade over white, as the browser mixes it.
    const probe = document.createElement("i");
    probe.style.color = "var(--shade)";
    words.append(probe);
    c.fillStyle = "#fff";
    c.fillRect(0, 0, 1, 1);
    c.fillStyle = getComputedStyle(probe).color;
    c.fillRect(0, 0, 1, 1);
    probe.remove();
    const lum = [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return {
      contrast: 1.05 / (0.2126 * lum[0]! + 0.7152 * lum[1]! + 0.0722 * lum[2]! + 0.05),
      fade: words.querySelector(".card-label")!.getBoundingClientRect().top - words.getBoundingClientRect().top,
      inside: words.getBoundingClientRect().height <= el.getBoundingClientRect().height,
    };
  });
  // A mix the canvas didn't take would leave white: 1:1, and this fails.
  expect(at.contrast).toBeGreaterThan(7);
  expect(at.fade).toBeGreaterThanOrEqual(64);
  expect(at.inside).toBe(true);
});

test("offline with a saved copy: the last list, and a line that says so", async ({ page }) => {
  await store(page, { store_today: { ...TODAY, offline: true, offline_line: OFFLINE, old_line: OLD }, store_updates: { apps: [], unsure: true } });
  await expect(page.getByText(OFFLINE)).toBeVisible();
  await expect(page.getByText(OLD)).toBeVisible();
  await expect(page.getByRole("button", { name: /^App of the day/ })).toBeVisible();
  // It couldn't look, so it doesn't say everything is up to date.
  await tab(page, "Library").click();
  await expect(page.getByText("Some apps couldn't be checked for updates right now.")).toBeVisible();
  await expect(page.getByText(/up to date/)).toHaveCount(0);
});

test("offline with nothing saved: why, and Try again; no empty parts", async ({ page }) => {
  const no = { err: "You're offline." };
  await store(page, { store_today: no, store_picked: no, store_updates: no, store_category: no });
  await expect(page.getByRole("alert")).toHaveText("You're offline.");
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0);
  await expect(page).toHaveScreenshot("store-offline.png");
  await setReply(page, "store_today", TODAY);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: /^App of the day/ })).toBeVisible();
  // A list, too.
  await tab(page, "Games").click();
  await expect(page.getByRole("alert")).toHaveText("You're offline.");
  await setReply(page, "store_category", REPLIES["store_category"]);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("list", { name: "Popular games" })).toBeVisible();
});

test("Games is Flathub's list of games, in its order", async ({ page }) => {
  await store(page);
  await tab(page, "Games").click();
  await expect(page.getByRole("list", { name: "Popular games" }).locator(".row-name")).toHaveText(["Little Harbour", "Sunset Drift", "Quiet Chess", "Block Town", "Star map"]);
  // One that is here opens; the others install.
  await expect(page.getByRole("button", { name: "Open Star map" })).toBeVisible();
  expect(await calls(page, "store_category")).toEqual([{ call: "store_category", args: { category: "game" } }]);
  // It is kept: coming back doesn't ask again.
  await tab(page, "Today").click();
  await tab(page, "Games").click();
  expect(await calls(page, "store_category")).toHaveLength(1);
  await drawn(page);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("store-games.png");
});

test("Apps: kinds as tiles, each with its list, and Back returns to the tile", async ({ page }) => {
  await store(page);
  await tab(page, "Apps").click();
  await expect(page.getByRole("list", { name: "Popular apps" })).toBeVisible();
  // White words on every tile are readable.
  const low = await page.locator(".tile").evaluateAll((els) =>
    els
      .map((el) => {
        const n = getComputedStyle(el).backgroundColor.match(/[\d.]+/g)!.map(Number);
        const l = n.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        return { name: el.textContent, ratio: 1.05 / (0.2126 * l[0]! + 0.7152 * l[1]! + 0.0722 * l[2]! + 0.05) };
      })
      .filter((t) => t.ratio < 4.5),
  );
  expect(low).toEqual([]);
  expect(await serious(page)).toEqual([]);
  await drawn(page);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("store-apps.png");

  const tile = page.getByRole("button", { name: "Create" });
  await tile.focus();
  await page.keyboard.press("Enter");
  await expect(heading(page, "Create")).toBeFocused();
  await expect(page.getByRole("list", { name: "Create" })).toBeVisible();
  expect((await calls(page, "store_category")).at(-1)).toEqual({ call: "store_category", args: { category: "graphics" } });
  await page.getByRole("button", { name: "Back" }).click();
  await expect(tile).toBeFocused();
});

test("a search lists apps as rows, with where they come from", async ({ page }) => {
  await store(page);
  await search(page);
  await expect(heading(page, "Results for “harbour”")).toBeFocused();
  expect(await calls(page, "store_search")).toEqual([{ call: "store_search", args: { query: "harbour" } }]);
  const row = page.getByRole("list", { name: "Results" }).locator(":scope > li").first();
  // A verified publisher: quiet words with a --working dot, not coloured text.
  await expect(row.locator(".verified")).toHaveCSS("color", "rgb(102, 109, 124)");
  expect(await row.locator(".verified").evaluate((el) => getComputedStyle(el, "::before").backgroundColor)).toBe(WORKING);
  expect(await serious(page)).toEqual([]);
  await drawn(page);
  await expect(page).toHaveScreenshot("store-results.png");
  // The same app elsewhere.
  await row.getByRole("group", { name: "Little Harbour is also in" }).getByRole("button", { name: "Ubuntu" }).click();
  await expect(page.getByRole("radio", { name: /^Ubuntu/ })).toHaveAttribute("aria-checked", "true");
});

test("an app's page: Install the one blue button, its facts, pictures and own words", async ({ page }) => {
  await harbour(page, {}, { width: 1000, height: 1420 });
  await expect(heading(page, "Little Harbour")).toBeVisible();
  await expect(page.getByText("Verified publisher, Example makers")).toBeVisible();
  // The only --brand fill on the page is Install.
  const blue = await page.evaluate((b) => [...document.querySelectorAll("button")].filter((el) => getComputedStyle(el).backgroundColor === b).map((el) => el.textContent), BRAND);
  expect(blue).toEqual(["Install"]);
  await expect(page.getByRole("button", { name: "Install", exact: true })).toHaveCSS("color", WHITE);
  await expect(page.locator(".facts > div")).toHaveText(["version3.2", "last update18 December 2025", "download64 MB", "uses the internetYes"]);
  await expect(page.locator(".shots img")).toHaveCount(3);
  await expect(page.getByRole("img", { name: "The harbour at night" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Picture 1 of Little Harbour" })).toBeVisible();
  await expect(page.locator(".release")).toHaveText(["Version 3.2, 18 December 2025Starts faster, and keeps your place when you come back."]);

  // Each question with its answer, quiet, at the end.
  const can = page.getByRole("list", { name: "What it can do" }).getByRole("listitem");
  await expect(can).toHaveText([
    "See your filesSome of your folders",
    "Use the internetYes",
    "Use your cameraAsks each time",
    "Use your microphoneNo",
    "See your other windowsNo",
    "Run programs outside its sandboxNo",
  ]);
  await expect(can.nth(2).locator(".line-answer")).toHaveCSS("color", "rgb(102, 109, 124)");

  const where = page.getByRole("radiogroup", { name: "Where to get it" });
  const flathub = where.getByRole("radio", { name: /^Flathub/ });
  await expect(flathub).toHaveAttribute("aria-checked", "true");
  await expect(flathub).toHaveCSS("background-color", CHOSEN);
  // On the chosen fill the answer is ink (--quiet there is 4.46:1).
  await expect(flathub.locator(".line-answer")).toHaveCSS("color", INK);
  // Three more of its kind: not itself, nor one already here.
  await expect(page.getByRole("list", { name: "You might also like" }).locator(".row-name")).toHaveText(["Sunset Drift", "Quiet Chess", "Block Town"]);

  expect(await serious(page)).toEqual([]);
  await drawn(page);
  await expect(page).toHaveScreenshot("store-app.png");

  await page.getByRole("button", { name: "Show more" }).click();
  await expect(page.getByText("Your boat is kept between visits.")).toBeVisible();
  await page.getByRole("button", { name: "Older versions" }).click();
  await expect(page.locator(".release")).toHaveCount(2);

  // The arrows move the choice, and the page asks for that source's details.
  await flathub.focus();
  await page.keyboard.press("ArrowDown");
  await expect(where.getByRole("radio", { name: /^Ubuntu/ })).toHaveAttribute("aria-checked", "true");
  await expect(where.getByRole("radio", { name: /^Ubuntu/ })).toBeFocused();
  await expect.poll(async () => (await calls(page, "store_detail")).map((c) => (c as { args: { source: string } }).args.source)).toEqual(["flatpak", "apt"]);
});

test("an app with no pictures, notes or words of its own shows no empty parts", async ({ page }) => {
  await harbour(page, {
    store_page: { ...PAGE, name: LONG, verified: false, publisher: null, version: "", updated_unix: null, license: null, size_text: "", description: [], releases: [], picture_count: 0, category: null },
    store_detail: { ...DETAIL, answers: [], download_text: "", installed_text: "" },
  });
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["About", "What it can do", "Where to get it"]);
  await expect(page.getByText("Its makers haven't written about it.")).toBeVisible();
  await expect(page.locator(".facts")).toHaveCount(0);
  expect(await calls(page, "store_pictures")).toEqual([]);
  // A source that can't answer the questions says what it knows, as lines.
  await expect(page.getByRole("list", { name: "What it can do" }).getByRole("listitem")).toHaveText(["Can see and change the files in your Pictures folder", "Can use the internet"]);
  // The whole name is here to read, and nothing runs off the side.
  await expect(heading(page, LONG)).toBeVisible();
  expect(await page.locator(".body").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("pictures that can't be fetched leave no empty frames", async ({ page }) => {
  await harbour(page, { store_pictures: { pictures: [] } });
  await expect(page.getByRole("heading", { name: "About" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pictures" })).toHaveCount(0);
});

for (const width of [1000, 640, 360]) {
  test(`very long names stay in their rows, ${width} wide`, async ({ page }) => {
    const long = { ...DRIFT, name: LONG, summary: LONG };
    await store(page, { store_picked: { apps: [long, CHESS] }, store_today: { ...TODAY, picks: [card(long, "drift"), card(CHESS, null)], app_of_the_day: card(long, "white") } }, { width, height: 680 });
    const row = page.getByRole("list", { name: "Picked for you" }).locator(":scope > li").first();
    expect((await row.boundingBox())!.height).toBeLessThan(90);
    for (const part of [".body", ".top"]) {
      expect(await page.locator(part).evaluate((el) => el.scrollWidth <= el.clientWidth), part).toBe(true);
    }
  });
}

test("installing: one call, the wait a --needs-you dot beside the words, then Open", async ({ page }) => {
  await harbour(page);
  const install = page.getByRole("button", { name: "Install", exact: true });
  await install.click();
  // The second click lands on a button that is now busy (aria-disabled).
  await install.click({ force: true });
  const waiting = page.getByRole("status").filter({ hasText: "Waiting for your OK in the dock. Then it installs" });
  await expect(waiting).toBeVisible();
  await expect(waiting).toHaveCSS("color", INK);
  expect(await waiting.evaluate((el) => getComputedStyle(el, "::before").backgroundColor)).toBe(NEEDS_YOU);
  expect(await calls(page, "store_install")).toHaveLength(1);

  await settle(page, { action: "install", source: "flatpak", id: HARBOUR.id, how: "approved", message: "Installed.", installed: { ...INSTALLED, apps: [...INSTALLED.apps, have(HARBOUR)] } });
  await expect(page.locator('[data-part="notice"]')).toHaveText("Installed.");
  await expect(waiting).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove Little Harbour" })).toBeVisible();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  expect(await calls(page, "store_open")).toEqual([{ call: "store_open", args: { source: "flatpak", id: HARBOUR.id } }]);
  await setReply(page, "store_open", { err: "That app didn't open. Try again." });
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("That app didn't open. Try again.");
});

test("an install that fails, or gets a no, says so, and Install is back", async ({ page }) => {
  await harbour(page);
  const install = page.getByRole("button", { name: "Install", exact: true });
  for (const [how, message, role] of [
    ["failed", "There isn't enough space to install that.", "alert"],
    ["declined", "Not installed.", "status"],
  ] as const) {
    await install.click();
    await expect(page.getByText(/^Waiting for your OK/)).toBeVisible();
    await expect(install).toHaveAttribute("aria-disabled", "true");
    await settle(page, { action: "install", source: "flatpak", id: HARBOUR.id, how, message });
    await expect(page.getByRole(role).filter({ hasText: message })).toBeVisible();
    await expect(install).not.toHaveAttribute("aria-disabled", "true");
  }
  // Refused before there was a question.
  await setReply(page, "store_install", { err: "The assistant isn't running." });
  await install.click();
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText("The assistant isn't running.");
  await expect(alert).toHaveCSS("color", INK);
  expect(await alert.evaluate((el) => getComputedStyle(el, "::before").backgroundColor)).toBe(NEEDS_YOU);
});

test("Library: updates with what's new, Open only for what can open, and Saved", async ({ page }) => {
  await store(page, { store_updates: { apps: [UPDATE, { ...UPDATE, id: STARS.id, name: STARS.name, icon: STARS.icon, version: null, notes: [] }], unsure: false } }, { width: 1000, height: 900 });
  await tab(page, "Library, 2 updates").click();
  await expect(page.getByRole("list", { name: "Updates" }).locator(".row-sum")).toHaveText(["Version 3.2. Scales a recipe with one press.", "A newer version is ready."]);
  const here = page.getByRole("list", { name: "Installed apps" }).locator(":scope > li");
  await expect(here).toHaveCount(3);
  // Updating is in the list above; here the same app can be opened.
  await expect(here.nth(0).getByRole("button", { name: "Open Star map" })).toBeVisible();
  await expect(here.getByRole("button", { name: /^Update/ })).toHaveCount(0);
  // A snap without a window has nothing to open, and says it is installed.
  await expect(here.nth(2).getByRole("button", { name: /^Open/ })).toHaveCount(0);
  await expect(here.nth(2).locator(".installed-mark")).toHaveText("Installed");
  await expect(here.nth(2).getByRole("button", { name: "Remove Picture viewer" })).toBeVisible();
  await expect(page.getByText("Press Save on an app to keep it here.")).toBeVisible();
  expect(await serious(page)).toEqual([]);
  await drawn(page);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("store-library.png");
});

test("Update all asks one at a time, goes on after a failure and stops at a no", async ({ page }) => {
  const three = { apps: [UPDATE, { ...UPDATE, id: STARS.id, name: STARS.name }, { ...UPDATE, id: "org.example.Third", name: "Third" }], unsure: false };
  await store(page, { store_updates: three });
  await tab(page, /^Library/).click();
  await page.getByRole("button", { name: "Update all" }).click();
  const waiting = page.getByRole("list", { name: "Updates" }).getByText(/Then it updates/);
  await expect(waiting).toBeVisible();
  expect(await calls(page, "store_update")).toHaveLength(1);
  const done = (id: string, how: string, message: string) => settle(page, { action: "update", source: "flatpak", id, how, message, ...(how === "approved" ? { installed: INSTALLED } : {}) });
  await done(COOK.id, "failed", "The download stopped, so nothing was changed.");
  await expect.poll(async () => (await calls(page, "store_update")).length).toBe(2);
  await expect(waiting).toBeVisible();
  await done(STARS.id, "approved", "Updated.");
  await expect.poll(async () => (await calls(page, "store_update")).length).toBe(3);
  await expect(waiting).toBeVisible();
  await done("org.example.Third", "approved", "Updated.");
  await expect(page.getByRole("alert")).toHaveText("Not updated: Home cook. The download stopped, so nothing was changed.");
  await expect(tab(page, "Library, 1 update")).toBeVisible();
});

test("a no to the first of Update all asks nothing more", async ({ page }) => {
  await store(page, { store_updates: { apps: [UPDATE, { ...UPDATE, id: STARS.id, name: STARS.name }], unsure: false } });
  await tab(page, /^Library/).click();
  await page.getByRole("button", { name: "Update all" }).click();
  await expect(page.getByRole("list", { name: "Updates" }).getByText(/Then it updates/)).toBeVisible();
  await settle(page, { action: "update", source: "flatpak", id: COOK.id, how: "declined", message: "Not updated." });
  await expect(page.locator('[data-part="notice"]')).toHaveText("Not updated.");
  await expect(page.getByRole("button", { name: "Update all" })).not.toHaveAttribute("aria-disabled", "true");
  expect(await calls(page, "store_update")).toHaveLength(1);
});

test("Save keeps an app for later, and takes it out again", async ({ page }) => {
  await harbour(page, { store_save: { saved: [HARBOUR] } });
  await page.getByRole("button", { name: "Save Little Harbour for later" }).click();
  const saved = page.getByRole("button", { name: /^Saved/ });
  await expect(saved).toBeVisible();
  await tab(page, "Library").click();
  const list = page.getByRole("list", { name: "Saved for later" });
  await expect(list.getByRole("button", { name: "Install Little Harbour" })).toBeVisible();
  await list.getByRole("button", { name: /^Little Harbour/ }).click();
  await setReply(page, "store_save", { saved: [] });
  await saved.click();
  await expect(page.getByRole("button", { name: "Save Little Harbour for later" })).toBeVisible();
  expect(await calls(page, "store_save")).toEqual([true, false].map((on) => ({ call: "store_save", args: { source: "flatpak", id: HARBOUR.id, on } })));
});

test("the keyboard: arrows move the tabs, a page takes the focus, Back gives it back", async ({ page }) => {
  await store(page);
  await tab(page, "Today").focus();
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, "Games")).toBeFocused();
  await expect(tab(page, "Games")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(heading(page, "Library")).toBeVisible();
  await page.keyboard.press("Home");
  const row = page.getByRole("list", { name: "Picked for you" }).getByRole("button", { name: /^Colour Room/ });
  await row.focus();
  const body = page.locator(".body");
  const top = await body.evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await expect(page.locator("h1")).toBeFocused();
  expect(await body.evaluate((el) => el.scrollTop)).toBe(0);
  await page.getByRole("button", { name: "Back" }).press("Enter");
  await expect(row).toBeFocused();
  expect(await body.evaluate((el) => el.scrollTop)).toBe(top);
});

test("right to left: the page mirrors, and the left arrow goes on", async ({ page }) => {
  await store(page);
  await page.evaluate(() => (document.documentElement.dir = "rtl"));
  const x = async (l: ReturnType<Page["locator"]>) => (await l.boundingBox())!.x;
  expect(await x(tab(page, "Today"))).toBeGreaterThan(await x(tab(page, "Games")));
  const row = page.getByRole("list", { name: "Picked for you" }).locator(":scope > li").first();
  expect(await x(row.locator(".app-icon"))).toBeGreaterThan(await x(row.locator(".row-end")));
  expect(await page.locator(".body").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await drawn(page);
  // A name in the other direction still lines up with the page.
  const sides = await page.locator(".card.big .card-words > span").evaluateAll((all) => all.map((el) => getComputedStyle(el).textAlign));
  expect(sides.filter((s) => s !== "start" && s !== "right")).toEqual([]);
  await expect(page).toHaveScreenshot("store-rtl.png");
  await tab(page, "Today").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(tab(page, "Games")).toBeFocused();
});

test("larger text: nothing runs off the side", async ({ page }) => {
  await harbour(page);
  await page.evaluate(() => document.documentElement.style.setProperty("--text-scale", "1.5"));
  for (const name of [null, "Today", "Apps", "Library"]) {
    if (name) await tab(page, name).click();
    for (const part of [".body", ".top"]) {
      expect(await page.locator(part).evaluate((el) => el.scrollWidth <= el.clientWidth), `${name} ${part}`).toBe(true);
    }
  }
});

test("high contrast: the chosen source keeps an ink ring, lines turn ink, cards get an edge", async ({ page }) => {
  await harbour(page);
  await page.evaluate(() => document.documentElement.setAttribute("data-hc", ""));
  expect(await page.getByRole("radio", { name: /^Flathub/ }).evaluate((el) => getComputedStyle(el).boxShadow)).toContain(INK);
  await expect(page.locator(".detail-by")).toHaveCSS("color", "rgb(74, 80, 96)");
  await expect(page.locator(".perm + .perm").first()).toHaveCSS("border-top-color", INK);
  expect(await serious(page)).toEqual([]);
  await tab(page, "Today").click();
  await expect(page.locator(".card").first()).toHaveCSS("border-top-color", INK);
  expect(await serious(page)).toEqual([]);
});

const ready = (here: boolean) => [
  { id: "org.pikkoos.WebApp.GitHub", name: "GitHub", site: "https://github.com/", shown_site: "github.com", owner: "GitHub", here },
  { id: "org.pikkoos.WebApp.Gmail", name: "Gmail", site: "https://mail.google.com/", shown_site: "mail.google.com", owner: "Google", here: true },
];

test("websites: a ready-made app is removed and added back, and says whose website it is", async ({ page }) => {
  await store(page, {
    store_installed: { ...INSTALLED, ready_apps: ready(true) },
    store_web_app_remove: { web_apps: [], ready_apps: ready(false) },
    store_web_app_add: { web_apps: [], ready_apps: ready(true) },
  });
  await tab(page, "Apps").click();
  await page.getByRole("button", { name: "Websites" }).click();
  const list = page.getByRole("list", { name: "Ready-made apps" });
  await expect(list.locator(".row-sum")).toHaveText(["github.com, run by GitHub", "mail.google.com, run by Google"]);
  await expect(list.locator(".web-icon.art > svg")).toHaveCount(2);
  await expect(page.locator(".web-note")).toContainText("Plutos didn't make them");
  await page.mouse.move(0, 0);
  await expect(page.locator(".app-frame")).toHaveScreenshot("store-websites.png");
  expect(await serious(page)).toEqual([]);

  await page.getByRole("button", { name: "Remove GitHub" }).click();
  await page.getByRole("button", { name: "Add GitHub" }).click();
  await expect(page.getByRole("button", { name: "Remove GitHub" })).toBeVisible();
  const asked = (await appCalls(page)).filter((c) => c.call.startsWith("store_web_app"));
  expect(asked).toEqual([
    { call: "store_web_app_remove", args: { id: "org.pikkoos.WebApp.GitHub" } },
    { call: "store_web_app_add", args: { name: "GitHub", site: "https://github.com/" } },
  ]);
});

test("Made for you is under Library, and removing one is a question", async ({ page }) => {
  await store(page, { store_made_apps: { apps: [{ id: "tip-jar", name: "Tip jar" }] }, store_made_remove: { state: "waiting", message: "" } });
  await tab(page, "Library").click();
  await page.getByRole("button", { name: /^Made for you/ }).click();
  await page.getByRole("button", { name: "Remove Tip jar" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Waiting for your OK in the dock" })).toBeVisible();
  await settle(page, { action: "remove_made", source: null, id: "tip-jar", how: "approved", message: "Removed.", made: { apps: [] } });
  await expect(page.getByText(/^Apps Plutos makes for you will show up here/)).toBeVisible();
});

test("an app from a store is text, whatever it says", async ({ page }) => {
  const bad = '<img src=x onerror="document.title=1"><b>Free</b>';
  await harbour(page, {
    store_page: { ...PAGE, name: bad, summary: bad, publisher: bad, version: bad, license: bad, description: [{ kind: "text", text: bad }], releases: [{ version: bad, date_unix: null, notes: [{ kind: "item", text: bad }] }] },
  });
  await expect(heading(page, bad)).toBeVisible();
  await expect(page.locator(".store b")).toHaveCount(0);
  await expect(page.locator('.store img[src="x"]')).toHaveCount(0);
});
