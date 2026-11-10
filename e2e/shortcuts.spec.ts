import { drawShape, readShape, readShapes, selectAt, toClient } from "./support/board";
import { createWorkspace, expect, openUser, test } from "./support/users";

test("duplicate, undo, redo and paste work from the keyboard, per user, and reach the other browser", async ({
  browser,
}) => {
  const workspace = await createWorkspace("Shortcuts");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const surface = alice.page.getByTestId("board-surface");

  const original = await drawShape(alice.page, "rect", { x: 100, y: 100 }, { x: 300, y: 250 });
  const theirs = await drawShape(bob.page, "ellipse", { x: 800, y: 100 }, { x: 1000, y: 250 });
  await expect(alice.page.getByTestId(`shape-${theirs}`)).toBeVisible();

  // Cmd/Ctrl+D duplicates the selected shape, a little to the side, and Bob sees the copy.
  await selectAt(alice.page, { x: 200, y: 175 });
  await surface.focus();
  await alice.page.keyboard.press("ControlOrMeta+d");
  await expect.poll(async () => (await readShapes(bob.page)).length).toBe(3);
  const copy = (await readShapes(bob.page)).find((s) => s.id !== original && s.id !== theirs)!;
  expect(copy).toMatchObject({
    type: "rect",
    x: 120,
    y: 120,
    w: 200,
    h: 150,
    color: (await readShape(alice.page, original))!.color,
  });
  expect(copy.z).toBeGreaterThan((await readShape(bob.page, theirs))!.z);

  // Undo takes back Alice's duplicate only; Bob's ellipse stays. Redo brings the duplicate back, Bob's ellipse still there.
  await alice.page.keyboard.press("ControlOrMeta+z");
  for (const page of [alice.page, bob.page]) {
    await expect(page.getByTestId(`shape-${copy.id}`)).toHaveCount(0);
    await expect(page.getByTestId(`shape-${theirs}`)).toBeVisible();
  }
  await alice.page.keyboard.press("ControlOrMeta+Shift+z");
  for (const page of [alice.page, bob.page]) {
    await expect(page.getByTestId(`shape-${copy.id}`)).toBeVisible();
    await expect(page.getByTestId(`shape-${theirs}`)).toBeVisible();
  }

  // Alice nudges the original and undoes the nudge; Bob deletes the original meanwhile: redo must not bring it back.
  await selectAt(alice.page, { x: 110, y: 105 });
  await surface.focus();
  await alice.page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await readShape(bob.page, original))?.x).toBe(101);
  await alice.page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await readShape(bob.page, original))?.x).toBe(100);
  await selectAt(bob.page, { x: 110, y: 105 });
  await bob.page.getByTestId("board-surface").focus();
  await bob.page.keyboard.press("Delete");
  await expect(alice.page.getByTestId(`shape-${original}`)).toHaveCount(0);
  await surface.focus();
  await alice.page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(alice.page.getByTestId(`shape-${original}`)).toHaveCount(0);
  await expect(bob.page.getByTestId(`shape-${original}`)).toHaveCount(0);
  await expect(alice.page.getByTestId(`shape-${copy.id}`)).toBeVisible();
  await expect(alice.page.getByTestId(`shape-${theirs}`)).toBeVisible();

  // Copy, then paste at the pointer: a new shape with a new id lands under the pointer for both people.
  await selectAt(alice.page, { x: 310, y: 260 }); // only the duplicate is here now
  await surface.focus();
  await alice.page.keyboard.press("ControlOrMeta+c");
  const target = await toClient(alice.page, { x: 1000, y: 600 });
  await alice.page.mouse.move(target.x, target.y);
  await alice.page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await readShapes(bob.page)).length).toBe(3);
  const pasted = (await readShapes(bob.page)).find((s) => ![theirs, copy.id].includes(s.id))!;
  expect(pasted.x).toBeCloseTo(1000, -1);
  expect(pasted.y).toBeCloseTo(600, -1);
  expect(pasted).toMatchObject({ w: 200, h: 150, type: "rect" });
  await expect(bob.page.getByTestId(`shape-${pasted.id}`)).toBeVisible();
});

test("a keyboard-only user can select shapes with Tab and the other person sees the selection", async ({ browser }) => {
  const workspace = await createWorkspace("Tab select");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const first = await drawShape(alice.page, "rect", { x: 100, y: 100 }, { x: 300, y: 250 });
  const second = await drawShape(alice.page, "ellipse", { x: 500, y: 100 }, { x: 700, y: 250 });
  await expect(bob.page.getByTestId(`shape-${second}`)).toBeVisible();

  await alice.page.getByTestId("tool-select").click();
  await alice.page.getByTestId("board-surface").focus();
  // A new shape is selected when it is drawn; Escape clears that, so Tab starts from the bottom shape.
  await alice.page.keyboard.press("Escape");
  await expect(alice.page.getByTestId("shape-toolbar")).toHaveCount(0);
  await alice.page.keyboard.press("Tab");
  await expect(alice.page.getByTestId("selection-status")).toContainText("rectangle");
  await expect(bob.page.getByTestId("peer-selection")).toBeVisible();
  await alice.page.keyboard.press("Tab");
  await expect(alice.page.getByTestId("selection-status")).toContainText("ellipse");
  await alice.page.keyboard.press("Shift+Tab");
  await expect(alice.page.getByTestId("selection-status")).toContainText("rectangle");

  // Arrow keys nudge the selected shape by one unit, and Shift by ten.
  await alice.page.keyboard.press("ArrowRight");
  await alice.page.keyboard.press("Shift+ArrowDown");
  await expect.poll(async () => (await readShape(bob.page, first))!.x).toBe(101);
  expect((await readShape(bob.page, first))!.y).toBe(110);

  // Escape clears the selection; Tab past the last shape leaves the board instead of trapping focus.
  await alice.page.keyboard.press("Escape");
  await expect(alice.page.getByTestId("selection-status")).toHaveText("");
  await alice.page.keyboard.press("Tab");
  await alice.page.keyboard.press("Tab");
  await alice.page.keyboard.press("Tab");
  await expect(alice.page.getByTestId("board-surface")).not.toBeFocused();
});
