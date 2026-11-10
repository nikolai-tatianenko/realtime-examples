import type { Shape } from "@realtime/protocol";
import { describe, expect, it } from "vitest";
import {
  MIN_SIZE,
  WORLD_MAX,
  WORLD_MIN,
  changedKeys,
  clampGroupDelta,
  fitText,
  hitTest,
  isResizable,
  moveShapePatch,
  normalizeRect,
  placedShapeBox,
  resizeRect,
  resizeShapePatch,
  reuseShapes,
  shapesInRect,
  strokeToShape,
  TEXT_METRICS,
  textBox,
} from "./geometry";
import { screenToWorld } from "./camera";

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

describe("hitTest by shape (regression: a click in a shape's box but outside the shape selected it)", () => {
  // A rectangle under each shape: a click that misses the shape must reach it.
  const under = shape({ id: "under", x: -50, y: -50, w: 300, h: 300, z: 1 });

  it("hits an ellipse inside its outline and passes a click in the box corner to the shape behind", () => {
    const ellipse = shape({ id: "e", type: "ellipse", z: 2 });
    expect(hitTest([under, ellipse], 50, 50)).toBe("e");
    expect(hitTest([under, ellipse], 5, 5)).toBe("under");
    expect(hitTest([ellipse], 5, 5)).toBeNull();
    expect(hitTest([ellipse], 50, 2)).toBe("e"); // near the top edge, inside the slack
  });

  it("hits a diamond inside the rhombus, not in the corners of its box", () => {
    const diamond = shape({ id: "d", type: "diamond", z: 2 });
    expect(hitTest([under, diamond], 50, 50)).toBe("d");
    expect(hitTest([under, diamond], 50, 3)).toBe("d"); // the top vertex
    expect(hitTest([under, diamond], 10, 10)).toBe("under");
    expect(hitTest([under, diamond], 90, 90)).toBe("under");
  });

  it("hits a line near its segment only, in either direction", () => {
    const line = shape({ id: "l", type: "line", x: 100, y: 0, w: -100, h: 100, z: 2 });
    expect(hitTest([under, line], 50, 50)).toBe("l");
    expect(hitTest([under, line], 54, 50)).toBe("l");
    expect(hitTest([under, line], 10, 10)).toBe("under");
    expect(hitTest([under, line], 90, 90)).toBe("under");
    expect(hitTest([line], 120, -20)).toBeNull(); // past the end, beyond the slack
  });

  it("widens a line's hit band with its stroke width", () => {
    const thin = shape({ id: "l", type: "line", x: 0, y: 50, w: 100, h: 0, strokeWidth: 1 });
    const thick = { ...thin, strokeWidth: 4 as const };
    expect(hitTest([thin], 50, 58)).toBeNull();
    expect(hitTest([thick], 50, 57)).toBe("l");
  });

  it("hits an arrow on its shaft and its head, not elsewhere in its box", () => {
    const arrow = shape({ id: "a", type: "arrow", x: 0, y: 0, w: 200, h: 0, z: 2 });
    expect(hitTest([under, arrow], 100, 0)).toBe("a");
    expect(hitTest([under, arrow], 178, 13)).toBe("a"); // the end of a head stroke, beside the tip
    expect(hitTest([under, { ...arrow, h: 200 }], 180, 20)).toBe("under");
  });

  it("keeps rectangles, notes, text and pen strokes hit by their box", () => {
    for (const type of ["rect", "note", "text", "pen"] as const) {
      expect(hitTest([under, shape({ id: type, type, z: 2 })], 2, 2)).toBe(type);
    }
  });
});

describe("free text", () => {
  it("is as wide as its longest line and as tall as its lines", () => {
    const { charWidth, lineHeight, pad } = TEXT_METRICS;
    expect(textBox("Hello")).toEqual({ w: 5 * charWidth + 2 * pad, h: lineHeight + 2 * pad });
    expect(textBox("Hi\nthere\n!")).toEqual({ w: 5 * charWidth + 2 * pad, h: 3 * lineHeight + 2 * pad });
  });

  it("keeps room for the caret when empty, and a trailing new line adds a line", () => {
    const { charWidth, lineHeight, pad } = TEXT_METRICS;
    expect(textBox("")).toEqual({ w: charWidth + 2 * pad, h: lineHeight + 2 * pad });
    expect(textBox("a\n").h).toBe(2 * lineHeight + 2 * pad);
  });

  it("fits only free text to its content and leaves other shapes as they are", () => {
    const words = shape({ type: "text", w: 1, h: 1, text: "abc" });
    expect(fitText(words)).toMatchObject({ ...words, ...textBox("abc") });
    const box = shape({});
    expect(fitText(box)).toBe(box);
    expect(fitText(fitText(words))).toEqual(fitText(words));
  });

  it("cannot be resized, like a pen stroke; every other shape can", () => {
    expect(isResizable("text")).toBe(false);
    expect(isResizable("pen")).toBe(false);
    for (const type of ["rect", "ellipse", "diamond", "arrow", "line", "note"] as const) {
      expect(isResizable(type)).toBe(true);
    }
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
  it("sees a stroke width or fill change as a change", () => {
    expect(reuseShapes([a], [{ ...a, strokeWidth: 1 }])[0]).not.toBe(a);
    expect(reuseShapes([a], [{ ...a, fill: "solid" }])[0]).not.toBe(a);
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

describe("shapesInRect (marquee)", () => {
  const a = shape({ id: "a", x: 0, y: 0, w: 100, h: 100, z: 1 });
  const b = shape({ id: "b", x: 300, y: 0, w: 100, h: 100, z: 2 });
  // An arrow drawn up and to the left: its box is (400,400)-(500,500) although x,y is the bottom-right end.
  const arrow = shape({ id: "c", type: "arrow", x: 500, y: 500, w: -100, h: -100, z: 3 });
  const all = [a, b, arrow];

  it("selects every shape the rectangle touches, not only the ones it contains, bottom to top", () => {
    expect(shapesInRect(all, { x: 50, y: 50 }, { x: 350, y: 60 })).toEqual(["a", "b"]);
    expect(shapesInRect(all, { x: -10, y: -10 }, { x: 600, y: 600 })).toEqual(["a", "b", "c"]);
  });

  it("selects nothing on empty space, and a shape the rectangle only reaches the edge of", () => {
    expect(shapesInRect(all, { x: 150, y: 150 }, { x: 250, y: 250 })).toEqual([]);
    expect(shapesInRect(all, { x: 100, y: 100 }, { x: 200, y: 200 })).toEqual(["a"]); // corner to corner
  });

  it("gives the same result whichever way the drag went", () => {
    const forward = shapesInRect(all, { x: 50, y: 50 }, { x: 450, y: 450 });
    expect(forward).toEqual(["a", "b", "c"]);
    expect(shapesInRect(all, { x: 450, y: 450 }, { x: 50, y: 50 })).toEqual(forward);
    expect(shapesInRect(all, { x: 450, y: 50 }, { x: 50, y: 450 })).toEqual(forward);
    expect(shapesInRect(all, { x: 50, y: 450 }, { x: 450, y: 50 })).toEqual(forward);
  });

  it("uses an arrow's real box, not its signed corner", () => {
    expect(shapesInRect([arrow], { x: 410, y: 410 }, { x: 420, y: 420 })).toEqual(["c"]);
    expect(shapesInRect([arrow], { x: 510, y: 510 }, { x: 600, y: 600 })).toEqual([]);
  });

  it("selects the same shapes for the same screen drag at any zoom once the drag is in world units", () => {
    const rect = { left: 10, top: 20, width: 800, height: 600 };
    for (const zoom of [0.25, 1, 2, 8]) {
      // A camera that shows `b` at the same screen place whatever the zoom: its top-left corner at client (210, 120).
      const camera = { x: 300 - 200 / zoom, y: 0 - 100 / zoom, zoom };
      const from = screenToWorld(camera, rect, 205, 115); // just outside b's corner on screen
      const to = screenToWorld(camera, rect, 215, 125); // just inside
      expect(shapesInRect(all, from, to)).toEqual(["b"]);
      // The same 10 px drag one screen pixel further out misses at any zoom: world units, not pixels, are compared.
      const missFrom = screenToWorld(camera, rect, 195, 105);
      const missTo = screenToWorld(camera, rect, 209, 119);
      expect(shapesInRect(all, missFrom, missTo)).toEqual([]);
    }
  });
});

describe("clampGroupDelta", () => {
  it("keeps the whole group's box inside the world, so shapes keep their places relative to each other", () => {
    const group = [
      shape({ x: WORLD_MAX - 300, y: 0, w: 100, h: 100 }),
      shape({ x: WORLD_MAX - 150, y: 0, w: 100, h: 100 }),
    ];
    expect(clampGroupDelta(group, 500, 0)).toEqual({ dx: 50, dy: 0 });
    expect(clampGroupDelta(group, -20, 30)).toEqual({ dx: -20, dy: 30 });
    expect(clampGroupDelta([shape({ x: WORLD_MIN + 10, y: WORLD_MIN + 5, w: 10, h: 10 })], -100, -100)).toEqual({
      dx: -10,
      dy: -5,
    });
  });
});

describe("placedShapeBox (a click with a shape tool)", () => {
  it("centres a 160 x 100 screen-pixel box on the click at any zoom", () => {
    for (const zoom of [0.25, 1, 4]) {
      const box = placedShapeBox("rect", { x: 500, y: 300 }, zoom);
      expect(box.w * zoom).toBeCloseTo(160);
      expect(box.h * zoom).toBeCloseTo(100);
      expect(box.x + box.w / 2).toBeCloseTo(500);
      expect(box.y + box.h / 2).toBeCloseTo(300);
    }
    expect(placedShapeBox("ellipse", { x: 0, y: 0 }, 1)).toEqual({ x: -80, y: -50, w: 160, h: 100 });
    expect(placedShapeBox("diamond", { x: 0, y: 0 }, 4)).toEqual({ x: -20, y: -12.5, w: 40, h: 25 });
  });

  it("makes an arrow and a line 160 screen pixels long, left to right, centred on the click", () => {
    expect(placedShapeBox("arrow", { x: 100, y: 50 }, 1)).toEqual({ x: 20, y: 50, w: 160, h: 0 });
    expect(placedShapeBox("line", { x: 100, y: 50 }, 0.25)).toEqual({ x: -220, y: 50, w: 640, h: 0 });
    expect(placedShapeBox("line", { x: 100, y: 50 }, 4)).toEqual({ x: 80, y: 50, w: 40, h: 0 });
  });

  it("keeps the whole box inside the world near its edge", () => {
    const box = placedShapeBox("rect", { x: WORLD_MAX, y: WORLD_MIN }, 0.25);
    expect(box).toEqual({ x: WORLD_MAX - 640, y: WORLD_MIN, w: 640, h: 400 });
    const line = placedShapeBox("line", { x: WORLD_MIN - 5, y: WORLD_MAX + 5 }, 1);
    expect(line).toEqual({ x: WORLD_MIN, y: WORLD_MAX, w: 160, h: 0 });
  });
});
