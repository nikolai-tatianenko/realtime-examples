import { writeFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { centre, readShapes, selectAt } from "./support/board";
import { createWorkspace, expect, openUser, test } from "./support/users";

/**
 * Load test: 2000 shapes seeded through the sync server, two browsers. It measures, in the browser, how long a frame
 * takes while the board pans, and how long a move made by one user takes to be drawn on the other user's screen.
 * The numbers are printed and attached to the report; the README quotes a measured run, and the budgets below are the
 * claims it makes.
 */

const SHAPES = 2000;
const COLS = 50;
/**
 * Grid pitch in world units: 50 x 40 cells, 5000 x 2800 units, about 9 times the fitted 1600 x 1000 view, and small
 * enough at 10 % zoom (500 x 280 px) to stay whole on the board while it pans.
 */
const PITCH = { x: 100, y: 70 };
const TYPES = ["rect", "ellipse", "diamond", "arrow", "line", "pen", "note", "text"] as const;
const COLOR = "#4277ee";

/** Median frame time while panning, in milliseconds: one 60 Hz frame plus a little slack. */
const PAN_FRAME_BUDGET_MS = 20;
/** Median frame time while panning with every one of the 2000 shapes on screen (zoomed out to 10 %). */
const PAN_ALL_VISIBLE_BUDGET_MS = 50;
/** Median time from a nudge in one browser to the moved shape being drawn in the other. */
const REMOTE_MOVE_BUDGET_MS = 100;

/** The import file: 2000 shapes of every kind on a grid, in valid board JSON. */
function seedFile() {
  const shapes = Array.from({ length: SHAPES }, (_, i) => {
    const type = TYPES[i % TYPES.length]!;
    const x = 40 + (i % COLS) * PITCH.x;
    const y = 40 + Math.floor(i / COLS) * PITCH.y;
    const base = { type, x, y, w: 70, h: 45, color: COLOR, z: i };
    if (type === "pen") return { ...base, points: [0, 0, 14, 22, 28, 8, 42, 38, 56, 15, 70, 45] };
    if (type === "note") return { ...base, text: `Note ${i}` };
    if (type === "text") return { ...base, text: `Text ${i}` };
    return base;
  });
  return JSON.stringify({ shapes });
}

/** Shape elements the board currently draws (culling keeps the rest out of the DOM). */
const drawnCount = (page: Page) =>
  page.locator('[data-test-id="board-surface"] > [data-test-id^="shape-"]').evaluateAll((els) => els.length);

/**
 * Pans the board by dispatching one wheel event per animation frame for `frames` frames, `step` screen pixels each
 * (content moves right for a positive step, then back every 60 frames). Returns, in milliseconds, the time between
 * frames (`frame`: render, style, layout and paint of each pan step make it longer) and the script time of each step
 * (`work`: from the wheel event until a task queued right after it runs, which is after React's render and commit).
 */
function panFrames(page: Page, frames: number, step: number) {
  return page.evaluate(
    async ([count, px]) => {
      const surface = document.querySelector('[data-test-id="board-surface"]')!;
      const box = surface.getBoundingClientRect();
      const frame: number[] = [];
      const work: number[] = [];
      const channel = new MessageChannel();
      await new Promise<void>((done) => {
        let last = 0;
        let n = 0;
        let started = 0;
        channel.port1.onmessage = () => work.push(performance.now() - started);
        const tick = (t: number) => {
          if (last) frame.push(t - last);
          last = t;
          if (n++ === count) return done();
          // Back and forth across the grid, so the set of visible shapes keeps changing.
          const dx = Math.floor(n / 60) % 2 === 0 ? px : -px;
          started = performance.now();
          surface.dispatchEvent(
            new WheelEvent("wheel", {
              bubbles: true,
              cancelable: true,
              deltaX: -dx,
              deltaY: -dx / 2,
              clientX: box.left + box.width / 2,
              clientY: box.top + box.height / 2,
            }),
          );
          channel.port2.postMessage(null);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      channel.port1.close();
      return { frame, work };
    },
    [frames, step] as const,
  );
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};
const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * 0.95))]!;
const round = (n: number) => Math.round(n * 10) / 10;
const stats = (xs: number[]) => ({ median: round(median(xs)), p95: round(p95(xs)) });

/** Bob's main thread is slowed this many times, a stand-in for a mid-range laptop: on a fast desktop every frame fits. */
const CPU_SLOWDOWN = 4;

type Clock = { __perf?: number[] };

test("2000 shapes: panning stays within a frame budget and a remote move reaches the other browser fast", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const workspace = await createWorkspace("Perf");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);

  // Seed through the app's import: one transaction, sent through the sync server to Bob.
  const file = testInfo.outputPath("seed.json");
  await writeFile(file, seedFile());
  await alice.page.getByTestId("import-file").setInputFiles(file);
  await expect(alice.page.getByTestId("file-status")).toHaveText(`Imported ${SHAPES} shapes`);
  await expect.poll(async () => (await readShapes(bob.page)).length, { timeout: 30_000 }).toBe(SHAPES);
  await expect(bob.page.getByTestId("board-count")).toContainText(String(SHAPES));
  await alice.page.getByTestId("board-surface").focus();
  await alice.page.keyboard.press("Escape");

  const cdp = await bob.context.newCDPSession(bob.page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });

  // Panning in Bob's window at the fitted zoom: only the shapes in view are drawn.
  const drawnFitted = await drawnCount(bob.page);
  const fitted = await panFrames(bob.page, 240, -15);

  // Zoomed out to 10 %: the whole grid, every shape, is on screen.
  // Anchored at the surface's top-left corner, so the world origin (where the grid starts) stays there.
  await bob.page.evaluate(() => {
    const surface = document.querySelector('[data-test-id="board-surface"]')!;
    const { left, top } = surface.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, ctrlKey: true, deltaY: 5000, clientX: left, clientY: top };
    surface.dispatchEvent(new WheelEvent("wheel", init));
  });
  await expect(bob.page.getByTestId("zoom-level")).toHaveText("10%");
  const drawnAll = await drawnCount(bob.page);
  const all = await panFrames(bob.page, 240, 1);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await bob.page.getByTestId("reset-view").click();

  // A remote move: Alice nudges the first shape (on both screens at the fitted view); Bob's board draws it moved.
  const first = (await readShapes(alice.page))[0]!;
  await selectAt(alice.page, centre(first));
  await alice.page.getByTestId("board-surface").focus();
  await alice.page.evaluate(() => {
    const w = window as Clock;
    w.__perf = [];
    document.addEventListener("keydown", () => w.__perf!.push(performance.timeOrigin + performance.now()), true);
  });
  await bob.page.evaluate((id) => {
    const w = window as Clock;
    w.__perf = [];
    new MutationObserver((records) => {
      if (records.some((r) => (r.target as Element).getAttribute?.("data-test-id") === `shape-${id}`)) {
        w.__perf!.push(performance.timeOrigin + performance.now());
      }
    }).observe(document.querySelector('[data-test-id="board-surface"]')!, { attributes: true, subtree: true });
  }, first.id);
  const MOVES = 20;
  for (let i = 0; i < MOVES; i++) {
    await alice.page.keyboard.press("ArrowRight");
    await expect.poll(() => bob.page.evaluate(() => (window as Clock).__perf!.length)).toBe(i + 1);
  }
  const sent = await alice.page.evaluate(() => (window as Clock).__perf!);
  const seen = await bob.page.evaluate(() => (window as Clock).__perf!);
  const latency = seen.map((t, i) => t - sent[i]!);
  expect((await readShapes(bob.page)).find((s) => s.id === first.id)!.x).toBe(first.x + MOVES);

  const surface = (await bob.page.getByTestId("board-surface").boundingBox())!;
  const result = {
    shapes: SHAPES,
    surfacePx: `${Math.round(surface.width)}x${Math.round(surface.height)}`,
    drawnAtFittedZoom: drawnFitted,
    drawnAt10Percent: drawnAll,
    cpuSlowdown: CPU_SLOWDOWN,
    panFitted: { frameMs: stats(fitted.frame), workMs: stats(fitted.work) },
    panAllVisible: { frameMs: stats(all.frame), workMs: stats(all.work) },
    remoteMoveMs: { median: round(median(latency)), p95: round(p95(latency)), max: round(Math.max(...latency)) },
  };
  console.log(`perf ${JSON.stringify(result)}`);
  await testInfo.attach("perf.json", { body: JSON.stringify(result, null, 2), contentType: "application/json" });

  expect(drawnFitted, "culling: the fitted view draws a small part of the board").toBeLessThan(SHAPES / 4);
  expect(drawnAll, "zoomed out, every shape is drawn").toBe(SHAPES);
  expect(result.panFitted.frameMs.median).toBeLessThan(PAN_FRAME_BUDGET_MS);
  expect(result.panAllVisible.frameMs.median).toBeLessThan(PAN_ALL_VISIBLE_BUDGET_MS);
  expect(result.remoteMoveMs.median).toBeLessThan(REMOTE_MOVE_BUDGET_MS);
});
