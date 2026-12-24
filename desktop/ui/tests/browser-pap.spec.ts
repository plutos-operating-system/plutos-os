// Plutos Browser's chrome as a PAP source (Task 45g): the chrome publishes its
// own tree on the app bridge, with stable keys on its controls, and a private
// window's chrome never does. The page in a tab is never here: the browser
// reads it from a script world of its own (desktop/apps/browser/src/inject.rs,
// tested in the rig: desktop/docker/cc-tests/t_browser_pap.sh). The host is
// src/lib/mock-appbridge.ts.
import { expect, test, type Page } from "@playwright/test";
import type { BrowserState } from "../src/gen/apps/BrowserState";
import type { TabView } from "../src/gen/apps/TabView";
import type { PapPageFrame, PapPageNode } from "@plutos/app/pap/types";
import { appCalls, emitApp, mountApp } from "./harness";

const tab = (t: Partial<TabView> = {}): TabView => ({
  id: 1,
  title: "Example Domain",
  url: "https://example.com/",
  loading: false,
  security: "secure",
  can_back: true,
  can_forward: true,
  ...t,
});

const state = (s: Partial<BrowserState> = {}): BrowserState => ({
  tabs: [tab(), tab({ id: 2, title: "Second", url: "https://second.example/" })],
  front: 1,
  refused: false,
  ...s,
});

function frames(page: Page): Promise<PapPageFrame[]> {
  return page.evaluate(
    () => structuredClone(window.__mockApp!.calls.flatMap((c) => (c.call === "pap_frame" ? [c.args.frame] : []))) as PapPageFrame[],
  );
}

/** The keys in the last whole snapshot and the diffs after it. */
async function keys(page: Page): Promise<string[]> {
  const nodes = new Map<number, PapPageNode>();
  for (const f of await frames(page)) {
    if (f.kind === "snapshot") {
      if (f.seq === 1 || nodes.size === 0) nodes.clear();
      for (const n of f.nodes) nodes.set(n.id, { ...n });
    } else if (f.kind === "diff") {
      for (const u of f.upserts) nodes.set(u.id, { ...nodes.get(u.id), ...u });
      for (const id of f.removed) nodes.delete(id);
    }
  }
  return [...nodes.values()].flatMap((n) => (n.key ? [n.key] : [])).sort();
}

test("the chrome's controls reach the assistant by their keys", async ({ page }) => {
  await mountApp(page, "browser", { replies: { browser_ready: state(), pap_open: { on: true } } });
  await page.waitForFunction(() => window.__mockApp!.calls.some((c) => c.call === "pap_open"));
  const open = (await appCalls(page)).find((c) => c.call === "pap_open");
  expect(open?.call === "pap_open" && /^[0-9a-f]{32}$/.test(open.args.token)).toBe(true);
  await emitApp(page, { event: "pap_observed", data: { on: true } });
  await expect
    .poll(() => keys(page))
    .toEqual(
      expect.arrayContaining([
        "browser.address",
        "browser.back",
        "browser.forward",
        "browser.new_tab",
        "browser.reload",
        "browser.tab.0",
        "browser.tab.1",
      ]),
    );
});

test("a private window's chrome publishes no tree", async ({ page }) => {
  await mountApp(page, "browser", { replies: { browser_ready: state({ private: true }), pap_open: { on: true } } });
  await page.waitForFunction(() => window.__mockApp!.calls.some((c) => c.call === "browser_ready"));
  await page.waitForTimeout(500);
  expect((await appCalls(page)).filter((c) => c.call.startsWith("pap_"))).toEqual([]);
});
