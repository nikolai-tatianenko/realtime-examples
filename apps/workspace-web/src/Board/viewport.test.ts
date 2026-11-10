import type { Shape } from "@realtime/protocol";
import { describe, expect, it } from "vitest";
import { CULL_MARGIN_PX, cullShapes, shapeBounds, visibleRect } from "./viewport";

const shape = (over: Partial<Shape>): Shape => ({
  id: "s",
  type: "rect",
  x: 0,
  y: 0,
  w: 100,
  h: 50,
  color: "#4277ee",
  z: 0,
  ...over,
});

describe("visibleRect", () => {
  it("is the world rectangle the camera shows, grown by the margin in screen pixels", () => {
    expect(visibleRect({ x: 100, y: 50, zoom: 2 }, { width: 800, height: 400 }, 20)).toEqual({
      x: 90,
      y: 40,
      w: 420,
      h: 220,
    });
  });
});

describe("shapeBounds", () => {
  it("normalises a box drawn backwards (a line or arrow keeps a signed size)", () => {
    expect(shapeBounds(shape({ type: "line", x: 100, y: 100, w: -60, h: -40 }))).toEqual({
      x: 40,
      y: 60,
      w: 60,
      h: 40,
    });
  });

  it("covers every point of a pen stroke, even one outside its stored box", () => {
    const pen = shape({ type: "pen", x: 10, y: 10, w: 5, h: 5, points: [0, 0, 300, -20, 40, 80] });
    expect(shapeBounds(pen)).toEqual({ x: 10, y: -10, w: 300, h: 100 });
  });

  it("returns the same answer for the same shape object", () => {
    const s = shape({});
    expect(shapeBounds(s)).toBe(shapeBounds(s));
  });
});

describe("cullShapes", () => {
  const view = { x: 0, y: 0, w: 1000, h: 600 };
  const inside = shape({ id: "in", x: 10, y: 10 });
  const edge = shape({ id: "edge", x: 990, y: 590, w: 100, h: 100 });
  const far = shape({ id: "far", x: 5000, y: 5000 });
  const left = shape({ id: "left", x: -500, y: 10, w: 100 });

  it("keeps shapes that touch the view, drops the rest, and keeps the order", () => {
    expect(cullShapes([far, edge, left, inside], view).map((s) => s.id)).toEqual(["edge", "in"]);
  });

  it("always keeps shapes named in `keep` (the shape being edited, the selection)", () => {
    expect(cullShapes([far, inside], view, new Set(["far"])).map((s) => s.id)).toEqual(["far", "in"]);
  });

  it("returns the same array when nothing is culled, so memoised children see no change", () => {
    const list = [inside, edge];
    expect(cullShapes(list, view)).toBe(list);
  });

  it("has a margin of a few hundred screen pixels, wide enough for strokes, arrow heads and labels", () => {
    expect(CULL_MARGIN_PX).toBeGreaterThanOrEqual(100);
  });
});
