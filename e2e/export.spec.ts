import { readFile, writeFile } from "node:fs/promises";
import { drawShape, readShapes } from "./support/board";
import { createWorkspace, expect, openUser, test } from "./support/users";
import type { Page } from "@playwright/test";

/** The export and import items live in the File menu: open it (if closed) and return the item. */
async function fileItem(page: Page, id: string) {
  const menu = page.getByTestId("file-menu");
  if ((await menu.getAttribute("aria-expanded")) !== "true") await menu.click();
  return page.getByTestId(id);
}

test("export downloads SVG, PNG and JSON, and importing the JSON adds new shapes in one undo step", async ({
  browser,
}, testInfo) => {
  const workspace = await createWorkspace("Export");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  await expect(await fileItem(alice.page, "export-svg")).toBeDisabled();
  await alice.page.keyboard.press("Escape");

  const rect = await drawShape(alice.page, "rect", { x: 100, y: 100 }, { x: 300, y: 250 });
  await drawShape(alice.page, "ellipse", { x: 500, y: 100 }, { x: 700, y: 250 });
  await expect(await fileItem(alice.page, "export-svg")).toBeEnabled();

  const download = async (id: string) => {
    const pending = alice.page.waitForEvent("download");
    await (await fileItem(alice.page, id)).click();
    const file = await pending;
    const path = testInfo.outputPath(file.suggestedFilename());
    await file.saveAs(path);
    return { name: file.suggestedFilename(), path };
  };

  const svg = await download("export-svg");
  const svgText = await readFile(svg.path, "utf8");
  expect(svg.name).toBe("board.svg");
  expect(svgText).toContain("<rect");
  expect(svgText).toContain("<ellipse");

  const png = await download("export-png");
  expect((await readFile(png.path)).subarray(1, 4).toString()).toBe("PNG");

  const json = await download("export-json");
  expect(JSON.parse(await readFile(json.path, "utf8")).shapes).toHaveLength(2);

  // A hostile file: one valid shape, one invalid, one with an unknown field.
  const hostile = testInfo.outputPath("hostile.json");
  await writeFile(
    hostile,
    JSON.stringify({
      shapes: [
        { type: "rect", x: 0, y: 400, w: 50, h: 50, color: "#4277ee", z: 1, onclick: "alert(1)" },
        { type: "rect", x: 0, y: 0, w: 5, h: 5, color: "red", z: 1 },
      ],
    }),
  );
  await alice.page.getByTestId("import-file").setInputFiles(hostile);
  await expect(alice.page.getByTestId("file-status")).toHaveText("Imported 1 shape, skipped 1 invalid");
  await expect.poll(async () => (await readShapes(bob.page)).length).toBe(3);

  // Importing the real export adds two more under new ids; the original ids are untouched.
  await alice.page.getByTestId("import-file").setInputFiles(json.path);
  await expect.poll(async () => (await readShapes(bob.page)).length).toBe(5);
  const ids = (await readShapes(bob.page)).map((s) => s.id);
  expect(new Set(ids).size).toBe(5);
  expect(ids).toContain(rect);

  // One undo takes back the whole import.
  await alice.page.getByTestId("undo").click();
  await expect.poll(async () => (await readShapes(bob.page)).length).toBe(3);
});
