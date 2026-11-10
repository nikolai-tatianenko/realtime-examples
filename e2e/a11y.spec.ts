import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { drawShape, readShape, readShapes, selectAt } from "./support/board";
import { createWorkspace, expect, openDashboard, openUser, test } from "./support/users";

/** Runs axe on the page and returns the serious and critical violations, one readable line each. */
async function seriousViolations(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .flatMap((v) => v.nodes.map((n) => `${v.id} (${v.impact}): ${n.target.join(" ")} - ${n.failureSummary ?? ""}`));
}

/** Presses Tab until the element with `testId` has focus; fails if it is not in the tab order. */
async function tabTo(page: Page, testId: string, max = 40) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => document.activeElement?.getAttribute("data-test-id") ?? null);
    if (focused === testId) return;
  }
  throw new Error(`${testId} was not reached with Tab`);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`the dashboard has no serious or critical axe violations in ${colorScheme} mode`, async ({ browser }) => {
    await createWorkspace("Accessible list");
    const { page } = await openDashboard(browser, "Reader");
    await page.emulateMedia({ colorScheme });
    await expect(page.getByTestId("workspace-row").first()).toBeVisible();

    expect(await seriousViolations(page)).toEqual([]);
  });

  test(`the workspace has no serious or critical axe violations in ${colorScheme} mode`, async ({ browser }) => {
    const workspace = await createWorkspace("Accessible board");
    const alice = await openUser(browser, "Alice", workspace.id);
    await openUser(browser, "Bob", workspace.id);
    await alice.page.emulateMedia({ colorScheme });
    await expect(alice.page.getByTestId("workspace-peers")).toContainText("Bob");
    await alice.page.getByTestId("workspace-editor").click();
    await alice.page.keyboard.type("Agenda for Monday");
    await drawShape(alice.page, "rect", { x: 100, y: 100 }, { x: 300, y: 250 });
    await selectAt(alice.page, { x: 200, y: 175 }); // the shape actions toolbar is on screen too

    expect(await seriousViolations(alice.page)).toEqual([]);
  });
}

test("every tool is reachable and operable by keyboard", async ({ browser }) => {
  const workspace = await createWorkspace("Keyboard only");
  const { page } = await openUser(browser, "Alice", workspace.id);

  // The tools are one radio group: Tab reaches the active tool, the arrow keys choose the others and wrap around.
  await page.getByTestId("workspace-username").focus();
  await tabTo(page, "tool-select");
  for (const tool of ["pen", "rect", "ellipse", "diamond", "arrow", "line", "text", "note", "select"]) {
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId(`tool-${tool}`)).toBeFocused();
    await expect(page.getByTestId(`tool-${tool}`)).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("board-surface")).toHaveAttribute("data-tool", tool);
  }
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("tool-note")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("tool-select")).toHaveAttribute("aria-checked", "true");

  // Drawing needs a pointer; everything done to the selected shape works from the keyboard.
  const id = await drawShape(page, "rect", { x: 100, y: 100 }, { x: 300, y: 250 });
  await selectAt(page, { x: 200, y: 175 });
  const start = (await readShape(page, id))!;

  await page.getByTestId("tool-select").focus();
  await tabTo(page, "board-surface");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => readShape(page, id)).toMatchObject({ x: start.x + 10, y: start.y + 1 });

  await tabTo(page, "color-menu"); // the colours open from the Color button
  await page.keyboard.press("Enter");
  await tabTo(page, "color-e14545");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId(`shape-${id}`)).toHaveAttribute("stroke", "#e14545");
  await expect(page.getByTestId("color-e14545")).toHaveAttribute("aria-pressed", "true");

  await tabTo(page, "bring-to-front");
  await page.keyboard.press("Enter");
  // Changes closer together than the undo manager's 500 ms capture window are one undo step. A person is slower than
  // this test, so wait it out to keep the delete a step of its own.
  await page.waitForTimeout(600);
  await tabTo(page, "delete-shape");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId(`shape-${id}`)).toHaveCount(0);

  // Undo and redo by keyboard: Ctrl+Z and Ctrl+Shift+Z on the focused board, and the Undo button.
  await expect(page.getByTestId("board-surface")).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId(`shape-${id}`)).toHaveAttribute("stroke", "#e14545");
  await page.keyboard.press("Control+Shift+z");
  await expect(page.getByTestId(`shape-${id}`)).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId(`shape-${id}`)).toBeVisible();
  await page.getByTestId("tool-select").focus();
  await tabTo(page, "undo");
  // How many steps draw, nudge, recolour and bring-to-front make depends on how fast this machine is (Yjs merges
  // changes closer than 500 ms into one), so press Undo until it disables instead of assuming one press. The number of
  // steps is 1 to 4; what must hold is the end state: the whole history is undone and the board is empty.
  const undo = page.getByTestId("undo");
  for (let step = 0; step < 4 && (await undo.isEnabled()); step++) {
    await undo.press("Enter");
    await expect.poll(async () => (await readShapes(page)).length).toBeLessThanOrEqual(1);
  }
  await expect(undo).toBeDisabled();
  expect(await readShapes(page)).toHaveLength(0);
});
