import type { Page } from "@playwright/test";
import { expect } from "./users";

/** The board's SVG `viewBox` size (see apps/workspace-web/src/Board/geometry.ts). */
const BOARD = { width: 1600, height: 1000 };

export type Point = { x: number; y: number };
export type ToolName = "select" | "pen" | "rect" | "ellipse" | "diamond" | "arrow" | "line" | "text" | "note";

/** A shape as stored in the shared document (read raw, without the client's validation). */
export interface RawShape {
  id: string;
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  z: number;
  points?: number[];
  text?: string;
  strokeWidth?: number;
  fill?: string;
}

/** Client pixels of a point in board coordinates. */
export async function toClient(page: Page, p: Point): Promise<Point> {
  const box = await page.getByTestId("board-surface").boundingBox();
  if (!box) throw new Error("The board is not on screen.");
  return { x: box.x + (p.x / BOARD.width) * box.width, y: box.y + (p.y / BOARD.height) * box.height };
}

export async function pickTool(page: Page, tool: ToolName) {
  await page.getByTestId(`tool-${tool}`).click();
  await expect(page.getByTestId(`tool-${tool}`)).toHaveAttribute("aria-checked", "true");
}

/** Presses at `from`, moves to `to` in steps and, unless `release` is false, lets go. */
export async function drag(page: Page, from: Point, to: Point, { steps = 8, release = true } = {}) {
  const a = await toClient(page, from);
  const b = await toClient(page, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps });
  if (release) await page.mouse.up();
}

/** Moves the pressed pointer to `to` (board coordinates). */
export async function moveTo(page: Page, to: Point, steps = 8) {
  const b = await toClient(page, to);
  await page.mouse.move(b.x, b.y, { steps });
}

export async function clickAt(page: Page, p: Point) {
  const c = await toClient(page, p);
  await page.mouse.click(c.x, c.y);
}

/** Draws a rectangle, ellipse, diamond, arrow, line or pen stroke from `from` to `to`; returns the new shape's id. */
export async function drawShape(
  page: Page,
  tool: "rect" | "ellipse" | "diamond" | "arrow" | "line" | "pen",
  from: Point,
  to: Point,
) {
  const before = new Set((await readShapes(page)).map((s) => s.id));
  await pickTool(page, tool);
  await drag(page, from, to);
  return newShapeId(page, before);
}

/** Places a note at `at`, types `text` into it and leaves the field. Returns the note's id. */
export async function addNote(page: Page, at: Point, text: string) {
  const before = new Set((await readShapes(page)).map((s) => s.id));
  await pickTool(page, "note");
  await clickAt(page, at);
  const id = await newShapeId(page, before);
  const field = page.getByTestId(`note-text-${id}`);
  await expect(field).toBeFocused();
  await field.pressSequentially(text);
  await pickTool(page, "select");
  return id;
}

/** Waits for exactly one shape that is not in `before` and returns its id. */
async function newShapeId(page: Page, before: Set<string>): Promise<string> {
  let id = "";
  await expect
    .poll(async () => {
      const added = (await readShapes(page)).filter((s) => !before.has(s.id));
      id = added[0]?.id ?? "";
      return added.length;
    })
    .toBe(1);
  return id;
}

/** Every shape in the page's copy of the document, bottom to top (by `z`, ties by id, like the board). */
export async function readShapes(page: Page): Promise<RawShape[]> {
  return page.evaluate(() => {
    const ws = (window as unknown as { __workspace?: { board: { shapes: { toJSON(): Record<string, object> } } } })
      .__workspace;
    if (!ws) throw new Error("window.__workspace is missing: the app was not built with NEXT_PUBLIC_E2E=1");
    const all = Object.entries(ws.board.shapes.toJSON()).map(([id, s]) => ({ id, ...s }) as RawShape);
    return all.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  });
}

export async function readShape(page: Page, id: string): Promise<RawShape | undefined> {
  return (await readShapes(page)).find((s) => s.id === id);
}

/** The shape ids in the order the SVG draws them (later is on top). */
export async function drawnOrder(page: Page): Promise<string[]> {
  return page
    .locator('[data-test-id="board-surface"] > [data-test-id^="shape-"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-test-id")!.slice("shape-".length)));
}

/** The centre of a shape's box, in board coordinates. */
export const centre = (s: Pick<RawShape, "x" | "y" | "w" | "h">): Point => ({ x: s.x + s.w / 2, y: s.y + s.h / 2 });

/** Selects the shape under `p` with the select tool. */
export async function selectAt(page: Page, p: Point) {
  await pickTool(page, "select");
  await clickAt(page, p);
  await expect(page.getByTestId("shape-toolbar")).toBeVisible();
}

/** Opens an existing note's text field with the note tool and puts the caret at the end. */
export async function openNote(page: Page, note: RawShape) {
  await pickTool(page, "note");
  await clickAt(page, centre(note));
  const field = page.getByTestId(`note-text-${note.id}`);
  await expect(field).toBeFocused();
  await field.press("End");
  return field;
}
