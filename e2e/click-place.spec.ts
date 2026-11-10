import { clickAt, drag, pickTool, readShapes, type ToolName } from "./support/board";
import { createWorkspace, expect, openUser, test } from "./support/users";

const SHAPE_TOOLS = ["rect", "ellipse", "diamond", "arrow", "line"] as const satisfies readonly ToolName[];
/** What each tool draws as, in the SVG. */
const TAGS: Record<(typeof SHAPE_TOOLS)[number], string> = {
  rect: "rect",
  ellipse: "ellipse",
  diamond: "polygon",
  arrow: "g",
  line: "line",
};

test("a click with every shape tool places a shape the other person sees, and the tool returns to Select", async ({
  browser,
}) => {
  const workspace = await createWorkspace("Click to place");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  // The exact zoom (the label is rounded): screen pixels per world unit of the fitted view.
  const surface = alice.page.getByTestId("board-surface");
  const viewWidth = Number((await surface.getAttribute("viewBox"))!.split(" ")[2]);
  const zoom = (await surface.boundingBox())!.width / viewWidth;

  const placed: string[] = [];
  for (const [i, tool] of SHAPE_TOOLS.entries()) {
    const before = new Set((await readShapes(alice.page)).map((s) => s.id));
    await pickTool(alice.page, tool);
    const at = { x: 200 + i * 280, y: 300 };
    await clickAt(alice.page, at); // press and release without moving: a click, not a drag
    await expect.poll(async () => (await readShapes(alice.page)).length).toBe(before.size + 1);
    const shape = (await readShapes(alice.page)).find((s) => !before.has(s.id))!;
    expect(shape.type).toBe(tool);
    // 160 x 100 screen pixels (a line or arrow 160 long), centred on the click, in world units at this zoom.
    expect(shape.w).toBeCloseTo(160 / zoom, 0);
    expect(shape.h).toBeCloseTo(tool === "arrow" || tool === "line" ? 0 : 100 / zoom, 0);
    expect(shape.x + shape.w / 2).toBeCloseTo(at.x, -1);
    expect(shape.y + shape.h / 2).toBeCloseTo(at.y, -1);
    // The tool hands back to Select, with the new shape selected (its actions are on screen).
    await expect(alice.page.getByTestId("tool-select")).toHaveAttribute("aria-checked", "true");
    await expect(alice.page.getByTestId("board-surface")).toHaveAttribute("data-tool", "select");
    await expect(alice.page.getByTestId("shape-toolbar")).toBeVisible();
    placed.push(shape.id);
  }

  for (const [i, id] of placed.entries()) {
    // A horizontal line has a zero-height box, which Playwright counts as hidden; it is drawn by its stroke.
    if (SHAPE_TOOLS[i] === "line") await expect(bob.page.getByTestId(`shape-${id}`)).toBeAttached();
    else await expect(bob.page.getByTestId(`shape-${id}`)).toBeVisible();
    await expect(bob.page.getByTestId(`shape-${id}`)).toHaveJSProperty("tagName", TAGS[SHAPE_TOOLS[i]!]);
  }
  await expect.poll(async () => (await readShapes(bob.page)).map((s) => s.type)).toEqual([...SHAPE_TOOLS]);

  // A drag still draws the dragged size, and also returns to Select.
  const before = new Set((await readShapes(alice.page)).map((s) => s.id));
  await pickTool(alice.page, "rect");
  await drag(alice.page, { x: 300, y: 600 }, { x: 500, y: 700 });
  await expect.poll(async () => (await readShapes(bob.page)).length).toBe(before.size + 1);
  const dragged = (await readShapes(bob.page)).find((s) => !before.has(s.id))!;
  expect(dragged).toMatchObject({ type: "rect" });
  expect(dragged.w).toBeCloseTo(200, -1);
  expect(dragged.h).toBeCloseTo(100, -1);
  await expect(alice.page.getByTestId("tool-select")).toHaveAttribute("aria-checked", "true");

  // The pen stays the pen after a click (a dot).
  await pickTool(alice.page, "pen");
  await clickAt(alice.page, { x: 900, y: 480 }); // clear of the floating controls
  await expect.poll(async () => (await readShapes(bob.page)).length).toBe(before.size + 2);
  await expect(alice.page.getByTestId("tool-pen")).toHaveAttribute("aria-checked", "true");
});
