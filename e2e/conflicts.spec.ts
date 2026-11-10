import type { Page } from "@playwright/test";
import {
  addNote,
  centre,
  clickAt,
  drag,
  drawShape,
  drawnOrder,
  moveTo,
  pickTool,
  readShape,
  readShapes,
  selectAt,
  type RawShape,
} from "./support/board";
import { allowConsoleError, createWorkspace, disconnect, expect, openUser, reconnect, test } from "./support/users";

/** The parts of a shape that make up its look and place (not its id or stacking). */
const look = ({ type, x, y, w, h, color, text }: RawShape) => ({ type, x, y, w, h, color, text });

/** Presses on `p` (board coordinates) with the select tool and moves far enough to start a drag, without letting go. */
async function startDrag(page: Page, p: { x: number; y: number }, to: { x: number; y: number }) {
  await pickTool(page, "select");
  await drag(page, p, to, { release: false });
}

test("moving and recolouring one shape at once keeps both changes", async ({ browser }) => {
  const workspace = await createWorkspace("Move and recolour");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const id = await drawShape(alice.page, "rect", { x: 200, y: 200 }, { x: 400, y: 320 });
  await expect(bob.page.getByTestId(`shape-${id}`)).toBeVisible();
  await selectAt(bob.page, { x: 300, y: 260 });

  // Bob's connection is held while both edit, so neither edit can see the other: they are truly concurrent.
  await disconnect(bob.page);
  await bob.page.getByTestId("color-menu").click(); // the colours open from the Color button
  await bob.page.getByTestId("color-e14545").click();
  await pickTool(alice.page, "select");
  await drag(alice.page, { x: 300, y: 260 }, { x: 700, y: 560 });
  await reconnect(bob.page);

  for (const page of [alice.page, bob.page]) {
    await expect
      .poll(async () => look((await readShape(page, id))!))
      .toMatchObject({ x: 600, y: 500, color: "#e14545" });
    await expect(page.getByTestId(`shape-${id}`)).toHaveAttribute("stroke", "#e14545");
  }
});

test("dragging one shape from two windows shows the soft lock and ends on the same position on both screens, and the loser sees the notice", async ({
  browser,
}) => {
  const workspace = await createWorkspace("Same shape drag");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const id = await drawShape(alice.page, "rect", { x: 200, y: 200 }, { x: 400, y: 320 });
  await expect(bob.page.getByTestId(`shape-${id}`)).toBeVisible();

  // The lock only stops someone from *starting* a drag the other already started. To race anyway, both must start
  // before either sees the other's lock, which is what a slow network does; holding Bob's connection makes it certain.
  await disconnect(bob.page);
  await startDrag(alice.page, { x: 300, y: 260 }, { x: 350, y: 300 });
  await startDrag(bob.page, { x: 300, y: 260 }, { x: 250, y: 300 });
  await reconnect(bob.page);

  // Each sees the other's soft lock on the shape.
  await expect(alice.page.getByTestId("lock-outline")).toContainText("Bob");
  await expect(bob.page.getByTestId("lock-outline")).toContainText("Alice");

  // Alice moves, then Bob moves after her, so Bob's position is the last write; Alice lets go only once Bob's write
  // has reached her, so her lost-drag check (500 ms after she lets go) always sees it, however slow the machine.
  // After the reconnect the writes are sequential, so this test proves the lock outlines, the shared end position and
  // the loser's notice; convergence of truly concurrent writes of x/y is proven by the unit tests in
  // packages/whiteboard/src/board.test.ts ("concurrent edits").
  const expected = { x: 50, y: 440 }; // the shape's corner moved by Bob's (150 - 300, 500 - 260)
  await moveTo(alice.page, { x: 500, y: 400 });
  await expect.poll(async () => look((await readShape(bob.page, id))!)).toMatchObject({ x: 400, y: 340 }); // Alice: (500 - 300, 400 - 260)
  // Bob keeps his pointer moving until his position has reached Alice: a write throttled or delayed on a busy machine
  // is sent again, and the end position is the same either way.
  await expect(async () => {
    await moveTo(bob.page, { x: 170, y: 500 }, 1);
    await moveTo(bob.page, { x: 150, y: 500 }, 1);
    await expect.poll(async () => look((await readShape(alice.page, id))!), { timeout: 1_000 }).toMatchObject(expected);
  }).toPass({ timeout: 15_000 });
  await alice.page.mouse.up();
  await bob.page.mouse.up();
  for (const page of [alice.page, bob.page]) {
    await expect.poll(async () => look((await readShape(page, id))!)).toMatchObject(expected);
  }
  expect(look((await readShape(alice.page, id))!)).toEqual(look((await readShape(bob.page, id))!));
  // The rendered rectangle agrees with the model on both screens.
  for (const page of [alice.page, bob.page]) {
    await expect(page.getByTestId(`shape-${id}`)).toHaveAttribute("x", "50");
    await expect(page.getByTestId(`shape-${id}`)).toHaveAttribute("y", "440");
  }
  await expect(alice.page.getByTestId("notices")).toHaveText(
    "Bob moved that shape at the same time; the board kept their position",
  );
  await expect(alice.page.getByTestId("lock-outline")).toHaveCount(0);
  await expect(bob.page.getByTestId("lock-outline")).toHaveCount(0);
  await expect(bob.page.getByTestId("notices")).toHaveText("");
});

test("deleting a shape someone is editing shows the notice and Restore brings it back with the same look", async ({
  browser,
}) => {
  const workspace = await createWorkspace("Delete while editing");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const id = await addNote(alice.page, { x: 300, y: 300 }, "Keep this idea");
  const before = (await readShape(alice.page, id))!;
  await expect(bob.page.getByTestId(`shape-${id}`)).toContainText("Keep this idea");

  // Alice is editing the note when Bob deletes it.
  await pickTool(alice.page, "note");
  await clickAt(alice.page, centre(before));
  await expect(alice.page.getByTestId(`note-text-${id}`)).toBeFocused();
  await selectAt(bob.page, centre(before));
  await bob.page.getByTestId("delete-shape").click();

  await expect(alice.page.getByTestId("notices")).toHaveText("Someone deleted a shape you were editing");
  await expect(alice.page.getByTestId(`shape-${id}`)).toHaveCount(0);
  await alice.page.locator('[data-test-id^="notice-restore-"]').click();

  for (const page of [alice.page, bob.page]) {
    await expect.poll(async () => (await readShapes(page)).map(look)).toEqual([look(before)]);
    const [restored] = await readShapes(page);
    expect(restored!.id).not.toBe(id);
    await expect(page.getByTestId(`shape-${restored!.id}`)).toContainText("Keep this idea");
  }
  await expect(alice.page.getByTestId("notices")).toHaveText("");
});

test("bringing two shapes to front at once gives the same stacking on both screens", async ({ browser }) => {
  const workspace = await createWorkspace("Stacking");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const first = await drawShape(alice.page, "rect", { x: 100, y: 100 }, { x: 300, y: 250 });
  const second = await drawShape(alice.page, "ellipse", { x: 400, y: 100 }, { x: 600, y: 250 });
  const third = await drawShape(alice.page, "rect", { x: 700, y: 100 }, { x: 900, y: 250 });
  await expect(bob.page.getByTestId("board-count")).toHaveText("3 shapes");
  await selectAt(alice.page, { x: 200, y: 175 });
  await selectAt(bob.page, { x: 500, y: 175 });

  // Both bring a shape to front while unable to see each other, so both pick the same new top `z`.
  await disconnect(bob.page);
  await alice.page.getByTestId("bring-to-front").click();
  await bob.page.getByTestId("bring-to-front").click();
  await reconnect(bob.page);

  await expect.poll(async () => (await readShape(alice.page, second))?.z).toBe(4);
  await expect.poll(async () => (await readShape(bob.page, first))?.z).toBe(4);
  // Equal `z`: the id breaks the tie, the same way on every screen.
  const top = [first, second].sort();
  for (const page of [alice.page, bob.page]) {
    await expect.poll(() => drawnOrder(page)).toEqual([third, ...top]);
  }
});

test("an edit made offline merges after reconnecting", async ({ browser }) => {
  const workspace = await createWorkspace("Offline edit");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  // While offline, the provider's reconnect attempts fail, and Chromium logs each failed WebSocket handshake.
  allowConsoleError(/WebSocket connection to 'ws:\/\/127\.0\.0\.1:\d+\/.*' failed/, "reconnect attempts while offline");

  // Chromium's offline mode fails new requests but leaves an open WebSocket alone, while a real network loss drops
  // it. So the socket is closed as well; the provider then retries on its own and fails until the network is back.
  await bob.context.setOffline(true);
  await bob.page.evaluate(() =>
    (window as unknown as { __workspace: { provider: { ws: WebSocket | null } } }).__workspace.provider.ws?.close(),
  );
  await expect(bob.page.getByTestId("workspace-status")).toHaveAttribute("data-status", "disconnected");
  const offline = await drawShape(bob.page, "rect", { x: 100, y: 100 }, { x: 300, y: 250 });
  const online = await drawShape(alice.page, "ellipse", { x: 500, y: 100 }, { x: 700, y: 250 });
  await expect(alice.page.getByTestId(`shape-${offline}`)).toHaveCount(0);

  await bob.context.setOffline(false);
  await expect(bob.page.getByTestId("workspace-status")).toHaveAttribute("data-status", "connected");

  for (const page of [alice.page, bob.page]) {
    await expect(page.getByTestId(`shape-${offline}`)).toBeVisible();
    await expect(page.getByTestId(`shape-${online}`)).toBeVisible();
    await expect(page.getByTestId("board-count")).toHaveText("2 shapes");
  }
});

test("undo changes only your own work", async ({ browser }) => {
  const workspace = await createWorkspace("Own undo");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const mine = await drawShape(alice.page, "rect", { x: 100, y: 100 }, { x: 300, y: 250 });
  await expect(bob.page.getByTestId(`shape-${mine}`)).toBeVisible();
  const theirs = await drawShape(bob.page, "ellipse", { x: 500, y: 100 }, { x: 700, y: 250 });
  await expect(alice.page.getByTestId(`shape-${theirs}`)).toBeVisible();

  // Bob's shape is the newest change on the board, but Alice's undo only knows her own.
  await alice.page.getByTestId("undo").click();

  for (const page of [alice.page, bob.page]) {
    await expect(page.getByTestId(`shape-${mine}`)).toHaveCount(0);
    await expect(page.getByTestId(`shape-${theirs}`)).toBeVisible();
  }
  await expect(alice.page.getByTestId("undo")).toBeDisabled();
  await expect(bob.page.getByTestId("undo")).toBeEnabled();

  await alice.page.getByTestId("redo").click();
  await expect(bob.page.getByTestId(`shape-${mine}`)).toBeVisible();
});

test("a hostile shape written by one client leaves the other usable", async ({ browser }) => {
  const workspace = await createWorkspace("Hostile shape");
  const mallory = await openUser(browser, "Mallory", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const honest = await drawShape(bob.page, "rect", { x: 100, y: 100 }, { x: 300, y: 250 });
  await expect(mallory.page.getByTestId(`shape-${honest}`)).toBeVisible();

  // Straight into the shared document, past every check the UI makes.
  await mallory.page.evaluate(() => {
    type YMapCtor = new () => { set(key: string, value: unknown): void };
    const ws = (
      window as unknown as {
        __workspace: {
          doc: { transact(fn: () => void): void };
          board: { shapes: { set(id: string, v: unknown): void } };
        };
      }
    ).__workspace;
    const { shapes } = ws.board;
    const YMap = shapes.constructor as unknown as YMapCtor; // the shapes map is itself a Y.Map
    const put = (id: string, props: Record<string, unknown>) => {
      const map = new YMap();
      for (const [k, v] of Object.entries(props)) map.set(k, v);
      shapes.set(id, map);
    };
    // 30 times the 2 000-point cap, yet under the server's 1 MiB frame limit so it reaches Bob (a bigger frame closes
    // the sender's connection with 1009; apps/doc-server/src/server.test.ts covers that).
    const points: number[] = [];
    for (let i = 0; i < 60_000; i++) points.push(i % 1600, (i * 7) % 1000);
    ws.doc.transact(() => {
      put("nan", { type: "rect", x: NaN, y: 0, w: 10, h: 10, color: "#000000", z: 1 });
      put("inf", { type: "ellipse", x: 0, y: Infinity, w: 10, h: 10, color: "#000000", z: 1 });
      put("script", { type: "script", x: 0, y: 0, w: 10, h: 10, color: "#000000", z: 1 });
      put("huge", { type: "pen", x: 0, y: 0, w: 1600, h: 1000, color: "#ff0000", z: 2, points });
      put("far", { type: "rect", x: 1e12, y: -1e12, w: 1e12, h: 1e12, color: "#00ff00", z: 3 });
      put("essay", { type: "note", x: 0, y: 0, w: 100, h: 100, color: "#0000ff", z: 4, text: "x".repeat(100_000) });
      put("bad-line", { type: "line", x: 0, y: 0, w: NaN, h: 10, color: "#000000", z: 5 });
      put("loud", { type: "text", x: 0, y: 300, w: 1, h: 1, color: "#000000", z: 6, text: "y".repeat(100_000) });
      put("styled", {
        ...{ type: "diamond", x: 300, y: 300, w: 100, h: 100, color: "#000000", z: 7 },
        ...{ strokeWidth: 1e9, fill: "url(javascript:alert(1))" },
      });
    });
  });

  // Bob drops what cannot be made safe and clamps or truncates the rest.
  await expect(bob.page.getByTestId("shape-huge")).toBeVisible();
  await expect(bob.page.getByTestId("board-count")).toHaveText("6 shapes"); // honest, huge, far, essay, loud, styled
  for (const bad of ["nan", "inf", "script", "bad-line"]) {
    await expect(bob.page.getByTestId(`shape-${bad}`)).toHaveCount(0);
  }
  // A style off the list is dropped and the shape draws with the defaults.
  await expect(bob.page.getByTestId("shape-styled")).toHaveAttribute("stroke-width", "4");
  await expect(bob.page.getByTestId("shape-styled")).toHaveAttribute("fill", "none");
  expect(((await bob.page.getByTestId("shape-loud").textContent()) ?? "").length).toBeLessThanOrEqual(2000);
  const drawnPoints = await bob.page
    .getByTestId("shape-huge")
    .evaluate((el) => (el.getAttribute("points") ?? "").split(" ").length);
  expect(drawnPoints).toBeLessThanOrEqual(2000);
  expect(((await bob.page.getByTestId("shape-essay").textContent()) ?? "").length).toBeLessThanOrEqual(2000);

  // And Bob can keep working: draw, and Mallory's page receives it.
  const after = await drawShape(bob.page, "ellipse", { x: 900, y: 600 }, { x: 1100, y: 750 });
  await expect(mallory.page.getByTestId(`shape-${after}`)).toBeVisible();
  await expect(bob.page.getByTestId("workspace-status")).toHaveAttribute("data-status", "connected");
});

test("a user who closes the tab mid-drag releases the lock for others within 6 seconds", async ({ browser }) => {
  const workspace = await createWorkspace("Closed mid-drag");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const id = await drawShape(bob.page, "rect", { x: 200, y: 200 }, { x: 400, y: 320 });
  await expect(alice.page.getByTestId(`shape-${id}`)).toBeVisible();

  await startDrag(alice.page, { x: 300, y: 260 }, { x: 400, y: 300 });
  const lock = bob.page.getByTestId("lock-outline");
  await expect(lock).toContainText("Alice");

  const closedAt = Date.now();
  await alice.page.close();
  await expect(lock).toHaveCount(0, { timeout: 6000 });
  expect(Date.now() - closedAt).toBeLessThan(6000);

  // The shape is free again: Bob can drag it himself (from wherever Alice's last live write left it).
  const left = (await readShape(bob.page, id))!;
  await startDrag(bob.page, centre(left), { x: centre(left).x + 100, y: centre(left).y });
  await bob.page.mouse.up();
  await expect.poll(async () => (await readShape(bob.page, id))?.x).toBe(left.x + 100);
});
