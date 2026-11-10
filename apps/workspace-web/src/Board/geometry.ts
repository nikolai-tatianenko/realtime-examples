import { BOARD_LIMITS, type Shape, type ShapeType } from "@realtime/protocol";

/** The world is unbounded for the user; shapes are kept within the limit the protocol accepts. */
export const WORLD_MIN = -BOARD_LIMITS.maxCoord;
export const WORLD_MAX = BOARD_LIMITS.maxCoord;

/** A point in world coordinates. */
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

/** The size, in screen pixels, of a shape placed by a click with a shape tool; a line or an arrow is `w` long. */
export const PLACED_SHAPE_PX = { w: 160, h: 100 } as const;

/**
 * The box of a shape placed by a click (no drag) with a shape tool at `at`: 160 x 100 screen pixels divided by the
 * zoom, so it looks the same size on screen at any zoom, centred on the click. A line or an arrow is a 160-pixel
 * horizontal segment pointing right. The whole box stays inside the world.
 */
export function placedShapeBox(kind: "rect" | "ellipse" | "diamond" | "arrow" | "line", at: Point, zoom: number): Rect {
  const clamp = (v: number, size: number) => Math.max(WORLD_MIN, Math.min(WORLD_MAX - size, v));
  const w = Math.min(PLACED_SHAPE_PX.w / zoom, WORLD_MAX - WORLD_MIN);
  const h = kind === "arrow" || kind === "line" ? 0 : Math.min(PLACED_SHAPE_PX.h / zoom, WORLD_MAX - WORLD_MIN);
  return { x: clamp(at.x - w / 2, w), y: clamp(at.y - h / 2, h), w, h };
}

/** Slack around a shape, in world units, so thin lines and dots are easy to hit. */
const HIT_SLACK = 6;

/** Stroke width of a shape that has none: the width every shape had before widths could be chosen. */
export const DEFAULT_STROKE_WIDTH = 4;

/** Distance from `p` to the segment from `a` to `b` (to the point itself when they coincide). */
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The two ends of an arrow head's strokes, back from the tip, in world units. Shared by drawing and hit-testing. */
export function arrowHead(shape: Pick<Shape, "x" | "y" | "w" | "h">): [Point, Point] {
  const tipX = shape.x + shape.w;
  const tipY = shape.y + shape.h;
  const angle = Math.atan2(shape.h, shape.w);
  const size = Math.min(28, Math.hypot(shape.w, shape.h) / 2);
  return [
    { x: tipX - size * Math.cos(angle - Math.PI / 6), y: tipY - size * Math.sin(angle - Math.PI / 6) },
    { x: tipX - size * Math.cos(angle + Math.PI / 6), y: tipY - size * Math.sin(angle + Math.PI / 6) },
  ];
}

/**
 * Whether the point is on the shape as drawn, with `HIT_SLACK` around it: an ellipse and a diamond by their outline
 * (filled or not, the inside counts), a line or an arrow near its strokes (wider strokes are easier to hit), and every
 * other shape by its box. A point outside the shape but inside its box is free for whatever lies behind.
 */
export function hitShape(shape: Shape, x: number, y: number): boolean {
  const r = boxOf(shape);
  const p = { x, y };
  switch (shape.type) {
    case "ellipse":
    case "diamond": {
      const dx = Math.abs(x - (r.x + r.w / 2)) / (r.w / 2 + HIT_SLACK);
      const dy = Math.abs(y - (r.y + r.h / 2)) / (r.h / 2 + HIT_SLACK);
      return shape.type === "ellipse" ? dx * dx + dy * dy <= 1 : dx + dy <= 1;
    }
    case "line":
    case "arrow": {
      const reach = HIT_SLACK + (shape.strokeWidth ?? DEFAULT_STROKE_WIDTH) / 2;
      const tail = { x: shape.x, y: shape.y };
      const tip = { x: shape.x + shape.w, y: shape.y + shape.h };
      if (distanceToSegment(p, tail, tip) <= reach) return true;
      return shape.type === "arrow" && arrowHead(shape).some((end) => distanceToSegment(p, end, tip) <= reach);
    }
    default:
      return x >= r.x - HIT_SLACK && x <= r.x + r.w + HIT_SLACK && y >= r.y - HIT_SLACK && y <= r.y + r.h + HIT_SLACK;
  }
}

/** The id of the topmost shape (highest `z`) under the point (see {@link hitShape}), or `null` on empty space. */
export function hitTest(shapes: Shape[], x: number, y: number): string | null {
  let best: Shape | null = null;
  for (const shape of shapes) {
    if ((!best || shape.z >= best.z) && hitShape(shape, x, y)) best = shape;
  }
  return best ? best.id : null;
}

/**
 * How free text is set, in world units: a monospace font, so the box can be worked out from the characters alone,
 * the same on every screen and without measuring the DOM. The view uses the same numbers.
 */
export const TEXT_METRICS = { fontSize: 20, lineHeight: 26, charWidth: 12, pad: 4 } as const;

/** The size of free text: as wide as its longest line (room for the caret when empty), as tall as its lines. */
export function textBox(text: string): { w: number; h: number } {
  const lines = text.split("\n");
  const longest = Math.max(1, ...lines.map((line) => line.length));
  const { charWidth, lineHeight, pad } = TEXT_METRICS;
  return { w: longest * charWidth + 2 * pad, h: lines.length * lineHeight + 2 * pad };
}

/**
 * Free text with its box worked out from its text; any other shape unchanged (the same object). The box is never
 * written to the document: it follows from the merged text, so two people typing at once cannot race on a width.
 */
export function fitText(shape: Shape): Shape {
  if (shape.type !== "text") return shape;
  const { w, h } = textBox(shape.text ?? "");
  return shape.w === w && shape.h === h ? shape : { ...shape, w, h };
}

/** Whether a shape gets resize handles: not a pen stroke (immutable) and not free text (it is sized by its text). */
export const isResizable = (type: ShapeType): boolean => type !== "pen" && type !== "text";

/** A shape's box with positive width and height (an arrow's `w`/`h` are signed). */
const boxOf = (s: Pick<Shape, "x" | "y" | "w" | "h">): Rect =>
  normalizeRect({ x: s.x, y: s.y }, { x: s.x + s.w, y: s.y + s.h });

/**
 * The ids of the shapes a marquee from `a` to `b` touches (intersects, edges included), bottom to top. Both corners
 * are world coordinates, so the result depends only on what the user sees under the rectangle, at any zoom, and the
 * corners can come in any order (a drag up and to the left works the same).
 */
export function shapesInRect(shapes: readonly Shape[], a: Point, b: Point): string[] {
  const m = normalizeRect(a, b);
  return shapes
    .filter((s) => {
      const r = boxOf(s);
      return r.x <= m.x + m.w && r.x + r.w >= m.x && r.y <= m.y + m.h && r.y + r.h >= m.y;
    })
    .map((s) => s.id);
}

/**
 * The part of (`dx`,`dy`) a group move may use so the box around every shape stays inside the world: at a world edge
 * the whole group stops, instead of the shapes nearest the edge stopping while the others go on.
 */
export function clampGroupDelta(
  shapes: ReadonlyArray<Pick<Shape, "x" | "y" | "w" | "h">>,
  dx: number,
  dy: number,
): { dx: number; dy: number } {
  if (shapes.length === 0) return { dx, dy };
  const boxes = shapes.map(boxOf);
  const left = Math.min(...boxes.map((r) => r.x));
  const top = Math.min(...boxes.map((r) => r.y));
  const right = Math.max(...boxes.map((r) => r.x + r.w));
  const bottom = Math.max(...boxes.map((r) => r.y + r.h));
  return {
    dx: Math.max(WORLD_MIN - left, Math.min(dx, WORLD_MAX - right)),
    dy: Math.max(WORLD_MIN - top, Math.min(dy, WORLD_MAX - bottom)),
  };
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

/** Smallest width or height, in world units, a resize may produce. */
export const MIN_SIZE = 10;

/** The eight resize handles, named by compass direction: the corner or edge they sit on. */
export const HANDLE_IDS = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export type HandleId = (typeof HANDLE_IDS)[number];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * The rectangle after dragging `handle` to `p`. The side or corner opposite the handle stays where it is, the size
 * never drops below `MIN_SIZE` and the result stays inside the world limits.
 */
export function resizeRect(r: Rect, handle: HandleId, p: Point): Rect {
  let left = r.x;
  let right = r.x + r.w;
  let top = r.y;
  let bottom = r.y + r.h;
  if (handle.includes("w")) left = clamp(p.x, WORLD_MIN, right - MIN_SIZE);
  if (handle.includes("e")) right = clamp(p.x, left + MIN_SIZE, WORLD_MAX);
  if (handle.includes("n")) top = clamp(p.y, WORLD_MIN, bottom - MIN_SIZE);
  if (handle.includes("s")) bottom = clamp(p.y, top + MIN_SIZE, WORLD_MAX);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

type Box = Pick<Shape, "x" | "y" | "w" | "h">;

/** The `x`,`y` patch that moves a shape by (`dx`,`dy`) and keeps its whole box (also an arrow's) inside the world limits. */
export function moveShapePatch(s: Box, dx: number, dy: number): { x: number; y: number } {
  const r = normalizeRect({ x: s.x, y: s.y }, { x: s.x + s.w, y: s.y + s.h });
  return {
    x: s.x + clamp(dx, WORLD_MIN - r.x, WORLD_MAX - r.x - r.w),
    y: s.y + clamp(dy, WORLD_MIN - r.y, WORLD_MAX - r.y - r.h),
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
    a.text !== b.text ||
    a.strokeWidth !== b.strokeWidth ||
    a.fill !== b.fill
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
