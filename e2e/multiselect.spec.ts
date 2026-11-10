import { drag, drawShape, moveTo, pickTool, readShape, readShapes, type RawShape } from "./support/board";
import { createWorkspace, expect, openUser, test } from "./support/users";

/** The parts of a shape that make up its look and place (not its id or stacking). */
const look = ({ type, x, y, w, h, color }: RawShape) => ({ type, x, y, w, h, color });

/** Draws a marquee with the select tool from `from` to `to` (board coordinates) on empty space. */
async function marquee(page: Parameters<typeof pickTool>[0], from: { x: number; y: number }, to: typeof from) {
  await pickTool(page, "select");
  await drag(page, from, to);
}

test("a marquee selects two shapes, the group move shows the lock on both, refuses the other person and converges", async ({
  browser,
}) => {
  const workspace = await createWorkspace("Marquee group move");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const a = await drawShape(alice.page, "rect", { x: 200, y: 200 }, { x: 300, y: 280 });
  const b = await drawShape(alice.page, "ellipse", { x: 400, y: 200 }, { x: 500, y: 280 });
  await expect(bob.page.getByTestId(`shape-${b}`)).toBeVisible();

  // Alice's marquee touches both shapes; Bob sees her whole selection as dotted outlines, her name once.
  await marquee(alice.page, { x: 150, y: 150 }, { x: 450, y: 240 });
  await expect(alice.page.getByTestId("selection")).toHaveCount(2);
  await expect(alice.page.getByTestId("selection-status")).toHaveText("Selected 2 shapes");
  await expect(alice.page.getByTestId("handle-se")).toHaveCount(0); // no group resize
  await expect(bob.page.getByTestId("peer-selection")).toHaveAttribute("data-count", "2");
  await expect(bob.page.getByTestId("peer-selection")).toHaveText("Alice");

  // Alice starts moving the group and holds it: both shapes carry her lock on Bob's screen.
  const [aStart, bStart] = [(await readShape(alice.page, a))!, (await readShape(alice.page, b))!];
  await pickTool(alice.page, "select");
  await drag(alice.page, { x: 250, y: 240 }, { x: 300, y: 290 }, { release: false });
  await expect(bob.page.getByTestId("lock-outline")).toHaveCount(2);
  for (const outline of await bob.page.getByTestId("lock-outline").all()) await expect(outline).toHaveText("Alice");

  // Bob tries to drag one of them where he sees it now: the whole drag is refused and Alice is named.
  const bNow = (await readShape(bob.page, b))!;
  await pickTool(bob.page, "select");
  await drag(bob.page, { x: bNow.x + bNow.w / 2, y: bNow.y + bNow.h / 2 }, { x: 900, y: 700 });
  await expect(bob.page.getByTestId("drag-refused")).toHaveText(
    "Alice is moving one of these shapes, so nothing was moved",
  );

  // Alice finishes; both screens end on her positions, moved by the same (+150, +100).
  await moveTo(alice.page, { x: 400, y: 340 });
  await alice.page.mouse.up();
  const expected = [
    { ...look(aStart), x: aStart.x + 150, y: aStart.y + 100 },
    { ...look(bStart), x: bStart.x + 150, y: bStart.y + 100 },
  ];
  for (const page of [alice.page, bob.page]) {
    await expect.poll(async () => (await readShapes(page)).map(look)).toEqual(expected);
    await expect(page.getByTestId("lock-outline")).toHaveCount(0);
  }

  // The group move was one undo step: one Undo puts both shapes back, for both people.
  await alice.page.getByTestId("undo").click();
  for (const page of [alice.page, bob.page]) {
    await expect
      .poll(async () => (await readShapes(page)).map(({ x, y }) => [x, y]))
      .toEqual([
        [aStart.x, aStart.y],
        [bStart.x, bStart.y],
      ]);
  }
});

test("deleting two shapes someone has selected gives one notice, and Restore brings both back", async ({ browser }) => {
  const workspace = await createWorkspace("Multi delete");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const a = await drawShape(alice.page, "rect", { x: 200, y: 200 }, { x: 300, y: 280 });
  await drawShape(alice.page, "ellipse", { x: 400, y: 200 }, { x: 500, y: 280 });
  const before = (await readShapes(alice.page)).map(look);
  await expect(bob.page.getByTestId(`shape-${a}`)).toBeVisible();
  await expect.poll(async () => (await readShapes(bob.page)).length).toBe(2);

  // Bob has both selected (he is working on them) when Alice deletes both in one go.
  await marquee(bob.page, { x: 150, y: 150 }, { x: 550, y: 320 });
  await expect(bob.page.getByTestId("selection")).toHaveCount(2);
  await marquee(alice.page, { x: 150, y: 150 }, { x: 550, y: 320 });
  await expect(alice.page.getByTestId("selection")).toHaveCount(2);
  await alice.page.getByTestId("delete-shape").click();

  await expect(bob.page.getByTestId("notices")).toHaveText("Someone deleted 2 shapes you were editing");
  await expect(bob.page.locator('[data-test-id^="notice-restore-"]')).toHaveCount(1);
  await expect(bob.page.locator('[data-test-id^="shape-"]')).toHaveCount(0);
  await bob.page.locator('[data-test-id^="notice-restore-"]').click();

  for (const page of [alice.page, bob.page]) {
    await expect.poll(async () => (await readShapes(page)).map(look)).toEqual(before);
    const ids = (await readShapes(page)).map((s) => s.id);
    expect(ids).not.toContain(a);
  }
  await expect(bob.page.getByTestId("notices")).toHaveText("");
  await expect(bob.page.getByTestId("selection")).toHaveCount(2); // the restored shapes are selected
});
