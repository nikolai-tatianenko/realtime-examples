import type { Shape } from "@realtime/protocol";
import { describe, expect, it } from "vitest";
import {
  MIN_SIZE,
  WORLD_MAX,
  WORLD_MIN,
  changedKeys,
  hitTest,
  moveShapePatch,
  normalizeRect,
  resizeRect,
  resizeShapePatch,
  reuseShapes,
  strokeToShape,
} from "./geometry";

const shape = (over: Partial<Shape>): Shape => ({
  id: "a",
  type: "rect",
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  color: "#112233",
  z: 1,
  ...over,
});

describe("hitTest", () => {
  it("returns the topmost shape by z, whatever the array order", () => {
    const shapes = [shape({ id: "top", z: 5 }), shape({ id: "low", z: 1 }), shape({ id: "mid", z: 3 })];
    expect(hitTest(shapes, 50, 50)).toBe("top");
  });

  it("returns null on empty space", () => {
    expect(hitTest([shape({})], 500, 500)).toBeNull();
    expect(hitTest([], 1, 1)).toBeNull();
  });

  it("hits a shape drawn backwards (negative width and height)", () => {
    expect(hitTest([shape({ id: "arrow", type: "arrow", x: 200, y: 200, w: -100, h: -100 })], 150, 150)).toBe("arrow");
  });
});

describe("normalizeRect", () => {
  it.each([
    ["down-right", { x: 10, y: 20 }, { x: 40, y: 80 }],
    ["up-left", { x: 40, y: 80 }, { x: 10, y: 20 }],
    ["up-right", { x: 10, y: 80 }, { x: 40, y: 20 }],
    ["down-left", { x: 40, y: 20 }, { x: 10, y: 80 }],
  ])("handles a drag %s", (_name, a, b) => {
    expect(normalizeRect(a, b)).toEqual({ x: 10, y: 20, w: 30, h: 60 });
  });
});

describe("strokeToShape", () => {
  it("anchors the bounding box top-left and makes points relative to it", () => {
    expect(strokeToShape([30, 40, 50, 20, 70, 60])).toEqual({
      x: 30,
      y: 20,
      w: 40,
      h: 40,
      points: [0, 20, 20, 0, 40, 40],
    });
  });
});

describe("resizeRect", () => {
  const r = { x: 100, y: 100, w: 200, h: 100 };
  it("keeps the opposite corner fixed for each corner handle", () => {
    expect(resizeRect(r, "se", { x: 400, y: 250 })).toEqual({ x: 100, y: 100, w: 300, h: 150 });
    expect(resizeRect(r, "nw", { x: 50, y: 60 })).toEqual({ x: 50, y: 60, w: 250, h: 140 });
    expect(resizeRect(r, "ne", { x: 350, y: 60 })).toEqual({ x: 100, y: 60, w: 250, h: 140 });
    expect(resizeRect(r, "sw", { x: 50, y: 250 })).toEqual({ x: 50, y: 100, w: 250, h: 150 });
  });

  it("changes one axis only for an edge handle", () => {
    expect(resizeRect(r, "e", { x: 500, y: 999 })).toEqual({ x: 100, y: 100, w: 400, h: 100 });
    expect(resizeRect(r, "w", { x: 40, y: 999 })).toEqual({ x: 40, y: 100, w: 260, h: 100 });
    expect(resizeRect(r, "n", { x: 999, y: 20 })).toEqual({ x: 100, y: 20, w: 200, h: 180 });
    expect(resizeRect(r, "s", { x: 999, y: 400 })).toEqual({ x: 100, y: 100, w: 200, h: 300 });
  });

  it("never goes below the minimum size, and the fixed side stays put when dragged past it", () => {
    expect(resizeRect(r, "se", { x: 0, y: 0 })).toEqual({ x: 100, y: 100, w: MIN_SIZE, h: MIN_SIZE });
    expect(resizeRect(r, "nw", { x: 900, y: 900 })).toEqual({ x: 290, y: 190, w: MIN_SIZE, h: MIN_SIZE });
  });

  it("clamps to the world limits, which lie far outside the first screen", () => {
    expect(resizeRect(r, "se", { x: 5000, y: 5000 })).toEqual({
      x: 100,
      y: 100,
      w: 4900,
      h: 4900,
    });
    expect(resizeRect(r, "nw", { x: -50, y: -50 })).toEqual({ x: -50, y: -50, w: 350, h: 250 });
    expect(resizeRect(r, "se", { x: 1e9, y: 1e9 })).toEqual({ x: 100, y: 100, w: WORLD_MAX - 100, h: WORLD_MAX - 100 });
    expect(resizeRect(r, "nw", { x: -1e9, y: -1e9 })).toEqual({
      x: WORLD_MIN,
      y: WORLD_MIN,
      w: 300 - WORLD_MIN,
      h: 200 - WORLD_MIN,
    });
  });
});

describe("moveShapePatch", () => {
  it("moves by the delta", () => {
    expect(moveShapePatch({ x: 10, y: 10, w: 50, h: 50 }, 5, -3)).toEqual({ x: 15, y: 7 });
  });
  it("keeps the whole shape inside the world limits, also for an arrow with negative size", () => {
    expect(moveShapePatch({ x: 10, y: 10, w: 50, h: 50 }, -100, -100)).toEqual({ x: -90, y: -90 });
    expect(moveShapePatch({ x: 10, y: 10, w: 50, h: 50 }, -1e9, -1e9)).toEqual({ x: WORLD_MIN, y: WORLD_MIN });
    expect(moveShapePatch({ x: 1500, y: 900, w: 50, h: 50 }, 1e9, 1e9)).toEqual({
      x: WORLD_MAX - 50,
      y: WORLD_MAX - 50,
    });
    // an arrow's box is x 20..100, y 60..100
    expect(moveShapePatch({ x: 100, y: 100, w: -80, h: -40 }, -1e9, -1e9)).toEqual({
      x: WORLD_MIN + 80,
      y: WORLD_MIN + 40,
    });
    expect(moveShapePatch({ x: 100, y: 100, w: -80, h: -40 }, 1e9, 1e9)).toEqual({ x: WORLD_MAX, y: WORLD_MAX });
  });
});

describe("resizeShapePatch", () => {
  it("keeps an arrow's direction while resizing its box", () => {
    // an arrow from (300,300) to (200,250): box x 200..300, y 250..300
    expect(resizeShapePatch({ x: 300, y: 300, w: -100, h: -50 }, "nw", { x: 100, y: 200 })).toEqual({
      x: 300,
      y: 300,
      w: -200,
      h: -100,
    });
  });
  it("returns plain x, y, w, h for a rectangle", () => {
    expect(resizeShapePatch({ x: 10, y: 10, w: 100, h: 50 }, "se", { x: 210, y: 110 })).toEqual({
      x: 10,
      y: 10,
      w: 200,
      h: 100,
    });
  });
});

describe("reuseShapes", () => {
  const a: Shape = { id: "a", type: "rect", x: 1, y: 1, w: 5, h: 5, color: "#000000", z: 1 };
  const b: Shape = { id: "b", type: "pen", x: 1, y: 1, w: 5, h: 5, color: "#000000", z: 2, points: [0, 0, 1, 1] };
  it("keeps the previous object for every unchanged shape and the previous array when nothing changed", () => {
    const prev = [a, b];
    const next = [{ ...a }, { ...b, points: [0, 0, 1, 1] }];
    expect(reuseShapes(prev, next)).toBe(prev);
    const moved = [
      { ...a, x: 9 },
      { ...b, points: [0, 0, 1, 1] },
    ];
    const out = reuseShapes(prev, moved);
    expect(out).not.toBe(prev);
    expect(out[0]).toBe(moved[0]);
    expect(out[1]).toBe(b);
  });
  it("detects an added shape, a removed shape and an order change", () => {
    expect(reuseShapes([a], [a, b])).toHaveLength(2);
    expect(reuseShapes([a, b], [a])).toEqual([a]);
    expect(reuseShapes([a, b], [b, a])).not.toEqual([a, b]);
  });
});

describe("changedKeys", () => {
  it("keeps only keys that differ from the original, plus kept ones", () => {
    const orig = { x: 10, y: 20, w: 100, h: 50 };
    expect(Object.keys(changedKeys(orig, resizeShapePatch(orig as never, "e", { x: 300, y: 0 })))).toEqual(["w"]);
    expect(changedKeys(orig, { x: 10, y: 20, w: 100, h: 50 })).toEqual({});
    expect(changedKeys(orig, { x: 10, y: 20 }, new Set(["x"]))).toEqual({ x: 10 });
  });
});
