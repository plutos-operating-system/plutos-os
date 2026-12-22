// Numbers behind the motion tokens in packages/app/src/tokens.css. These do
// not assert a speed (a runner is not the founder's laptop and has no GPU);
// they print what they measured, prefixed FRAMETIMING, so a run's log is the
// evidence, and they fail only if a measurement could not be made. What they
// can say is about CPU work on the page's main thread (layout, script), which
// is the same on any machine; paint and composite on a real GPU are not
// measured here.
//
// A measurement is a number of frames, not a span of time: on a busy runner
// (software rendering, a shared CPU, other test workers) a frame can take
// 460 ms, so a fixed 600 ms window held two or three frames and the test
// failed on the runner's load, not on the page. Each one waits for FRAMES
// frames and at least the span the enter plays in, however long that takes,
// and fails only if the page stops drawing (fewer than FRAMES in LIMIT_MS).
import { expect, test, type Page } from "@playwright/test";
import { emit, mount } from "./harness";

const say = (what: string, data: unknown) => console.log(`FRAMETIMING ${what} ${JSON.stringify(data)}`);

/** Frames a measurement waits for (a calm runner draws about 36 in 600 ms). */
const FRAMES = 20;
/** The longest a measurement waits for them. The slowest runner seen drew a
 * frame every 463 ms (20 frames in about 9 s); a page that draws fewer than
 * FRAMES in this long has stopped (a hung main thread, a frame callback that
 * throws), which no load on a working computer explains. */
const LIMIT_MS = 20_000;

/** The gaps between animation frames, in milliseconds: at least `frames` of
 * them and at least `span` ms of them, or what came before `limit` ms. */
function frameGaps(page: Page, frames: number, span: number, limit = LIMIT_MS) {
  return page.evaluate(
    ([want, span, limit]) =>
      new Promise<number[]>((done) => {
        const gaps: number[] = [];
        let last = performance.now();
        const t0 = last;
        const tick = (now: number) => {
          gaps.push(now - last);
          last = now;
          const took = now - t0;
          if (took < limit && (gaps.length < want || took < span)) requestAnimationFrame(tick);
          else done(gaps);
        };
        requestAnimationFrame(tick);
      }),
    [frames, span, limit] as const,
  );
}

const stats = (gaps: number[]) => {
  const s = [...gaps].sort((a, b) => a - b);
  const q = (p: number) => Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]! * 10) / 10;
  return { frames: gaps.length, median: q(0.5), p95: q(0.95), max: q(1), over33: gaps.filter((g) => g > 33.4).length };
};

for (const surface of ["cmdbar", "control", "history", "wallpaper", "overview", "appsgrid"]) {
  test(`open ${surface}: time to ready and frame gaps while it enters`, async ({ page }) => {
    test.setTimeout(90_000);
    const t0 = Date.now();
    await mount(page, surface, surface === "history" ? [{ event: "history", data: [] }] : [], { motion: true });
    const ready = Date.now() - t0;
    // The first enter after the page loads also pays, once, for its first
    // paint (fonts, pictures, styles): measured and printed as `cold`. Then
    // the page at rest (what this computer gives right now, with nothing
    // moving: `idle`), and the enter again, the way a panel comes back (the
    // host hides a panel, it is not loaded again).
    await page.evaluate(() => window.__pikkoMotion!("enter"));
    const cold = await frameGaps(page, FRAMES, 600);
    const idle = await frameGaps(page, FRAMES, 0);
    await page.evaluate(() => window.__pikkoMotion!("enter"));
    const gaps = await frameGaps(page, FRAMES, 600);
    say(`open ${surface}`, {
      readyMs: ready,
      ...stats(gaps),
      cold: stats(cold),
      idleMedian: stats(idle).median,
    });
    for (const [what, g] of [["cold enter", cold], ["page at rest", idle], ["enter", gaps]] as const) {
      expect(g.length, `${what}: the page drew ${g.length} frames in ${LIMIT_MS} ms`).toBeGreaterThanOrEqual(FRAMES);
    }
  });
}

/** Makes every frame cost `ms` of main-thread work, the way a busy runner
 * (a shared CPU, other test workers) makes this page's frames slow. */
function busy(page: Page, ms: number) {
  return page.evaluate((cost) => {
    const hog = () => {
      const t = performance.now();
      while (performance.now() - t < cost) {
        // the runner's load
      }
      requestAnimationFrame(hog);
    };
    requestAnimationFrame(hog);
  }, ms);
}

test("on a busy computer (a frame every 250 ms) the enter is still measured", async ({ page }) => {
  test.setTimeout(60_000);
  await mount(page, "cmdbar", [], { motion: true });
  await busy(page, 250);
  await page.evaluate(() => window.__pikkoMotion!("enter"));
  const gaps = await frameGaps(page, FRAMES, 600);
  say("open cmdbar, busy", stats(gaps));
  expect(gaps.length).toBeGreaterThanOrEqual(FRAMES);
});

test("a page that stops drawing is still caught: a frame every second is too few", async ({ page }) => {
  await mount(page, "cmdbar", [], { motion: true });
  await busy(page, 1000);
  await page.evaluate(() => window.__pikkoMotion!("enter"));
  // The same check as the open tests, with a 3 s limit in place of LIMIT_MS.
  const gaps = await frameGaps(page, FRAMES, 600, 3000);
  expect(gaps.length).toBeLessThan(FRAMES);
});

test("a slider drag: width and left against translate, same page (translate was tried and not adopted: see the doc)", async ({ page }) => {
  await mount(page, "control", [], { motion: true });
  const result = await page.evaluate(() => {
    const make = (kind: "old" | "new") => {
      const track = document.createElement("div");
      Object.assign(track.style, { position: "fixed", left: "100px", top: kind === "old" ? "100px" : "200px", width: "300px", height: "6px" });
      const fill = document.createElement("div");
      const thumb = document.createElement("div");
      Object.assign(fill.style, { position: "absolute", inset: "0", background: "#eaf0f5" });
      Object.assign(thumb.style, { position: "absolute", top: "50%", left: "0", width: "18px", height: "18px", margin: "-9px 0 0 -9px", background: "#eaf0f5" });
      track.append(fill, thumb);
      document.body.append(track);
      return { track, fill, thumb };
    };
    const run = (kind: "old" | "new") => {
      const { track, fill, thumb } = make(kind);
      const t0 = performance.now();
      for (let i = 0; i < 3000; i++) {
        const v = (i * 7) % 101;
        if (kind === "old") {
          fill.style.width = `${v}%`;
          thumb.style.left = `${v}%`;
        } else {
          fill.style.translate = `${(v - 100) * 3}px 0`;
          thumb.style.translate = `${v * 3}px 0`;
        }
        // What the page does on a pointer move: reads where the track is.
        track.getBoundingClientRect();
      }
      return performance.now() - t0;
    };
    run("old");
    run("new"); // warm up both
    return { oldMs: run("old"), newMs: run("new") };
  });
  say("slider 3000 moves, each followed by a layout read", result);
  expect(result.oldMs).toBeGreaterThan(0);
});

test("a banner list that changes: reports to the host", async ({ page }) => {
  await mount(page, "banners", [], { motion: true });
  const note = (id: number) => ({ id, app: "Mail", summary: `Mail ${id}`, body: "Hello", actions: [], clickable: false });
  const t0 = Date.now();
  for (let i = 1; i <= 6; i++) {
    await emit(page, { event: "banners", data: [note(i), note(i + 1), note(i + 2)] });
  }
  const gaps = await frameGaps(page, FRAMES, 500);
  const sent = await page.evaluate(() => window.__mockBridge!.calls.map((c) => c.call));
  say("six banner changes", {
    ms: Date.now() - t0,
    setInputRects: sent.filter((c) => c === "surface_set_input_rects").length,
    requestHeight: sent.filter((c) => c === "surface_request_height").length,
    ...stats(gaps),
  });
});
