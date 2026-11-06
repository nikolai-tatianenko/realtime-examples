import type { Shape } from "@realtime/protocol";

/** The board is a fixed SVG `viewBox` of this size; there is no zoom or pan. */
export const BOARD_WIDTH = 1600;
export const BOARD_HEIGHT = 1000;

/** A point in board coordinates. */
export interface Point {
  x: number;
  y: number;
}

/** A rectangle with positive width and height. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The rectangle between two corners, whichever direction the drag went. */
export function normalizeRect(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

/** Maps a pointer position on the rendered SVG into board space. A zero-size element maps to the origin. */
export function clientToBoard(
  rect: Pick<DOMRect, "left" | "top" | "width" | "height">,
  clientX: number,
  clientY: number,
): Point {
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  return {
    x: ((clientX - rect.left) / rect.width) * BOARD_WIDTH,
    y: ((clientY - rect.top) / rect.height) * BOARD_HEIGHT,
  };
}

/** Slack around a shape, in board units, so thin lines and dots are easy to hit. */
const HIT_SLACK = 6;

/** The id of the topmost shape (highest `z`) whose bounds contain the point, or `null` on empty space. */
export function hitTest(shapes: Shape[], x: number, y: number): string | null {
  let best: Shape | null = null;
  for (const shape of shapes) {
    const r = normalizeRect({ x: shape.x, y: shape.y }, { x: shape.x + shape.w, y: shape.y + shape.h });
    const inside =
      x >= r.x - HIT_SLACK && x <= r.x + r.w + HIT_SLACK && y >= r.y - HIT_SLACK && y <= r.y + r.h + HIT_SLACK;
    if (inside && (!best || shape.z >= best.z)) best = shape;
  }
  return best ? best.id : null;
}

/**
 * Turns a flat absolute stroke into pen geometry: `x`,`y` the top-left of the bounding box, `w`,`h` its size, and
 * `points` relative to `x`,`y`.
 */
export function strokeToShape(points: number[]): Required<Pick<Shape, "points">> & Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    minX = Math.min(minX, points[i]!);
    maxX = Math.max(maxX, points[i]!);
    minY = Math.min(minY, points[i + 1]!);
    maxY = Math.max(maxY, points[i + 1]!);
  }
  const relative = points.map((v, i) => v - (i % 2 === 0 ? minX : minY));
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY, points: relative };
}

/** Smallest width or height, in board units, a resize may produce. */
export const MIN_SIZE = 10;

/** The eight resize handles, named by compass direction: the corner or edge they sit on. */
export const HANDLE_IDS = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export type HandleId = (typeof HANDLE_IDS)[number];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * The rectangle after dragging `handle` to `p`. The side or corner opposite the handle stays where it is, the size
 * never drops below `MIN_SIZE` and the result stays inside the board.
 */
export function resizeRect(r: Rect, handle: HandleId, p: Point): Rect {
  let left = r.x;
  let right = r.x + r.w;
  let top = r.y;
  let bottom = r.y + r.h;
  if (handle.includes("w")) left = clamp(p.x, 0, right - MIN_SIZE);
  if (handle.includes("e")) right = clamp(p.x, left + MIN_SIZE, BOARD_WIDTH);
  if (handle.includes("n")) top = clamp(p.y, 0, bottom - MIN_SIZE);
  if (handle.includes("s")) bottom = clamp(p.y, top + MIN_SIZE, BOARD_HEIGHT);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

type Box = Pick<Shape, "x" | "y" | "w" | "h">;

/** The `x`,`y` patch that moves a shape by (`dx`,`dy`) and keeps its whole box (also an arrow's) on the board. */
export function moveShapePatch(s: Box, dx: number, dy: number): { x: number; y: number } {
  const r = normalizeRect({ x: s.x, y: s.y }, { x: s.x + s.w, y: s.y + s.h });
  return {
    x: s.x + clamp(dx, -r.x, BOARD_WIDTH - r.x - r.w),
    y: s.y + clamp(dy, -r.y, BOARD_HEIGHT - r.y - r.h),
  };
}

/** The `x`,`y`,`w`,`h` patch for dragging `handle` to `p`; an arrow keeps the direction its signed size encodes. */
export function resizeShapePatch(s: Box, handle: HandleId, p: Point): Box {
  const r = resizeRect(normalizeRect({ x: s.x, y: s.y }, { x: s.x + s.w, y: s.y + s.h }), handle, p);
  return {
    x: s.w < 0 ? r.x + r.w : r.x,
    y: s.h < 0 ? r.y + r.h : r.y,
    w: s.w < 0 ? -r.w : r.w,
    h: s.h < 0 ? -r.h : r.h,
  };
}

function sameShape(a: Shape, b: Shape): boolean {
  if (
    a.id !== b.id ||
    a.type !== b.type ||
    a.x !== b.x ||
    a.y !== b.y ||
    a.w !== b.w ||
    a.h !== b.h ||
    a.color !== b.color ||
    a.z !== b.z ||
    a.text !== b.text
  ) {
    return false;
  }
  if (a.points === b.points) return true;
  return (
    !!a.points && !!b.points && a.points.length === b.points.length && a.points.every((v, i) => v === b.points![i])
  );
}

/**
 * Re-reading the board makes new objects for every shape. This keeps the previous object for each shape that did not
 * change (so memoised views skip it) and the previous array when nothing changed at all.
 */
export function reuseShapes(prev: Shape[], next: Shape[]): Shape[] {
  const byId = new Map(prev.map((s) => [s.id, s]));
  const merged = next.map((s) => {
    const old = byId.get(s.id);
    return old && sameShape(old, s) ? old : s;
  });
  return merged.length === prev.length && merged.every((s, i) => s === prev[i]) ? prev : merged;
}

/**
 * The entries of `patch` that differ from `orig`, plus any key in `keep` (written earlier in the same gesture, so a
 * drag back to the start still undoes it). Sending only these keeps every other property open to concurrent edits.
 */
export function changedKeys(
  orig: Partial<Box>,
  patch: Partial<Box>,
  keep: ReadonlySet<string> = new Set(),
): Partial<Box> {
  const out: Partial<Box> = {};
  for (const key of Object.keys(patch) as Array<keyof Box>) {
    if (patch[key] !== orig[key] || keep.has(key)) out[key] = patch[key];
  }
  return out;
}
