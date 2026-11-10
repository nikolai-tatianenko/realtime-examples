import type { Shape } from "@realtime/protocol";
import type { Camera, SurfaceSize } from "./camera";
import type { Rect } from "./geometry";

/**
 * How far outside the visible area, in screen pixels, a shape is still drawn. Covers stroke width, arrow heads and the
 * names above outlines, and means a short pan shows shapes that are already in the DOM.
 */
export const CULL_MARGIN_PX = 200;

/** The world rectangle the camera shows on a surface of `size` pixels, grown by `marginPx` screen pixels per side. */
export function visibleRect(camera: Camera, size: SurfaceSize, marginPx = CULL_MARGIN_PX): Rect {
  const m = marginPx / camera.zoom;
  return {
    x: camera.x - m,
    y: camera.y - m,
    w: size.width / camera.zoom + 2 * m,
    h: size.height / camera.zoom + 2 * m,
  };
}

/** Bounds per shape object. Unchanged shapes keep their object (see `reuseShapes`), so this is worked out once each. */
const bounds = new WeakMap<object, Rect>();

/**
 * The world box a shape draws in. A pen stroke is measured from its points rather than trusted from its stored box,
 * so a stroke whose points leave that box (a hostile or older client) is never culled while part of it is in view.
 */
export function shapeBounds(shape: Shape): Rect {
  const cached = bounds.get(shape);
  if (cached) return cached;
  let box: Rect = {
    x: Math.min(shape.x, shape.x + shape.w),
    y: Math.min(shape.y, shape.y + shape.h),
    w: Math.abs(shape.w),
    h: Math.abs(shape.h),
  };
  const pts = shape.type === "pen" ? shape.points : undefined;
  if (pts && pts.length >= 2) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i + 1 < pts.length; i += 2) {
      minX = Math.min(minX, pts[i]!);
      maxX = Math.max(maxX, pts[i]!);
      minY = Math.min(minY, pts[i + 1]!);
      maxY = Math.max(maxY, pts[i + 1]!);
    }
    box = { x: shape.x + minX, y: shape.y + minY, w: maxX - minX, h: maxY - minY };
  }
  bounds.set(shape, box);
  return box;
}

const touches = (a: Rect, b: Rect) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

/**
 * The shapes to draw: those whose box touches `view`, plus every shape in `keep` (the one being typed into, so its
 * field keeps focus, and the selection), in their original order. Returns `shapes` itself when nothing is dropped.
 */
export function cullShapes(shapes: Shape[], view: Rect, keep: ReadonlySet<string> = new Set()): Shape[] {
  const out = shapes.filter((s) => keep.has(s.id) || touches(shapeBounds(s), view));
  return out.length === shapes.length ? shapes : out;
}
