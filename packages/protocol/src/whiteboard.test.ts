import { describe, expect, it } from "vitest";
import {
  awarenessStateSchema,
  BOARD_LIMITS,
  createWorkspaceInputSchema,
  parseShape,
  slugifyWorkspaceName,
  workspaceSchema,
} from "./index";

const rect = { type: "rect", x: 10, y: 20, w: 30, h: 40, color: "#aabbcc", z: 1 };

describe("parseShape", () => {
  it("accepts a valid rect", () => {
    expect(parseShape("s1", rect)).toEqual({ id: "s1", ...rect });
  });

  it("clamps coordinates to the board limit", () => {
    expect(parseShape("s1", { ...rect, x: 1e9 })?.x).toBe(BOARD_LIMITS.maxCoord);
    expect(parseShape("s1", { ...rect, y: -1e9 })?.y).toBe(-BOARD_LIMITS.maxCoord);
  });

  it.each([
    ["unknown type", { ...rect, type: "script" }],
    ["NaN", { ...rect, x: Number.NaN }],
    ["Infinity", { ...rect, x: Number.POSITIVE_INFINITY }],
    ["named colour", { ...rect, color: "red" }],
    ["not an object", "rect"],
    ["null", null],
  ])("returns null for %s", (_name, raw) => expect(parseShape("s1", raw)).toBeNull());

  it("truncates a 5000-point pen stroke to 2000 pairs", () => {
    const points = Array.from({ length: 10_000 }, (_, i) => i);
    const shape = parseShape("p1", { ...rect, type: "pen", points });
    expect(shape?.points).toHaveLength(BOARD_LIMITS.maxPoints * 2);
  });

  it("returns null when pen points are not finite numbers", () => {
    expect(parseShape("p1", { ...rect, type: "pen", points: [1, Number.NaN] })).toBeNull();
  });

  it("truncates pen points before validating them, so values past the cap are never read", () => {
    const points = Array.from({ length: 1_000_000 }, (_, i) => i % 500);
    points[900_000] = Number.NaN;
    const shape = parseShape("p1", { ...rect, type: "pen", points });
    expect(shape?.points).toHaveLength(BOARD_LIMITS.maxPoints * 2);
  });

  it("drops an unpaired trailing coordinate from pen points", () => {
    expect(parseShape("p1", { ...rect, type: "pen", points: [1, 2, 3] })?.points).toEqual([1, 2]);
  });

  it("drops points from non-pen shapes and text from non-note shapes", () => {
    const shape = parseShape("s1", { ...rect, points: [1, 2], text: "hi" });
    expect(shape).toEqual({ id: "s1", ...rect });
    expect(parseShape("n1", { ...rect, type: "note", points: [1, 2], text: "hi" })).not.toHaveProperty("points");
    expect(parseShape("p1", { ...rect, type: "pen", points: [1, 2], text: "hi" })).not.toHaveProperty("text");
  });

  it("accepts a line, a diamond and a free text shape", () => {
    expect(parseShape("l1", { ...rect, type: "line", w: -30 })).toEqual({ id: "l1", ...rect, type: "line", w: -30 });
    expect(parseShape("d1", { ...rect, type: "diamond" })).toEqual({ id: "d1", ...rect, type: "diamond" });
    expect(parseShape("t1", { ...rect, type: "text", text: "Hello" })).toEqual({
      id: "t1",
      ...rect,
      type: "text",
      text: "Hello",
    });
  });

  it("keeps text on a free text shape, capped like a note, and drops points from it", () => {
    const shape = parseShape("t1", { ...rect, type: "text", text: "x".repeat(10_000), points: [1, 2] });
    expect(shape?.text).toHaveLength(BOARD_LIMITS.maxNoteChars);
    expect(shape).not.toHaveProperty("points");
  });

  it("keeps a stroke width from the allowed list and a fill on closed shapes", () => {
    expect(parseShape("s1", { ...rect, strokeWidth: 2, fill: "solid" })).toEqual({
      id: "s1",
      ...rect,
      strokeWidth: 2,
      fill: "solid",
    });
    for (const strokeWidth of BOARD_LIMITS.strokeWidths) {
      expect(parseShape("s1", { ...rect, type: "line", strokeWidth })?.strokeWidth).toBe(strokeWidth);
    }
    expect(parseShape("d1", { ...rect, type: "diamond", fill: "none" })?.fill).toBe("none");
    expect(parseShape("e1", { ...rect, type: "ellipse", fill: "solid" })?.fill).toBe("solid");
  });

  it("reads a legacy shape without stroke width or fill unchanged", () => {
    const shape = parseShape("s1", rect);
    expect(shape).not.toHaveProperty("strokeWidth");
    expect(shape).not.toHaveProperty("fill");
  });

  it.each([
    ["a width off the list", { strokeWidth: 3 }],
    ["a huge width", { strokeWidth: 1e9 }],
    ["a negative width", { strokeWidth: -4 }],
    ["a NaN width", { strokeWidth: Number.NaN }],
    ["a width as a string", { strokeWidth: "4" }],
    ["an unknown fill", { fill: "hatch" }],
    ["a fill that is CSS", { fill: "url(javascript:alert(1))" }],
    ["a fill that is an object", { fill: { toString: "solid" } }],
  ])("drops %s but keeps the shape", (_name, style) => {
    const shape = parseShape("s1", { ...rect, ...style });
    expect(shape).toEqual({ id: "s1", ...rect });
  });

  it("drops a fill from open shapes and a stroke width from notes and free text", () => {
    for (const type of ["pen", "arrow", "line", "note", "text"]) {
      expect(parseShape("s1", { ...rect, type, fill: "solid" })).not.toHaveProperty("fill");
    }
    for (const type of ["note", "text"]) {
      expect(parseShape("s1", { ...rect, type, strokeWidth: 1 })).not.toHaveProperty("strokeWidth");
    }
    expect(parseShape("p1", { ...rect, type: "pen", strokeWidth: 1 })?.strokeWidth).toBe(1);
  });

  it("truncates a 10000-char note to 2000", () => {
    const shape = parseShape("n1", { ...rect, type: "note", text: "x".repeat(10_000) });
    expect(shape?.text).toHaveLength(BOARD_LIMITS.maxNoteChars);
  });
});

describe("workspaces", () => {
  it("slugifies names", () => {
    expect(slugifyWorkspaceName("  Team Plan #1! ")).toBe("team-plan-1");
    expect(slugifyWorkspaceName("")).toBe("workspace");
    expect(slugifyWorkspaceName("a".repeat(200)).length).toBeLessThanOrEqual(48);
  });

  it("validates workspace input and records", () => {
    expect(createWorkspaceInputSchema.parse({ name: "  Plan  " })).toEqual({ name: "Plan" });
    expect(createWorkspaceInputSchema.safeParse({ name: "   " }).success).toBe(false);
    expect(workspaceSchema.safeParse({ id: "plan", name: "Plan", createdAt: new Date().toISOString() }).success).toBe(
      true,
    );
    expect(workspaceSchema.safeParse({ id: "Bad Id", name: "Plan", createdAt: new Date().toISOString() }).success).toBe(
      false,
    );
  });
});

describe("whiteboard awareness", () => {
  const user = { name: "ann", color: "#ffffff" };

  it("accepts pointer, selection, drag and tool", () => {
    const state = {
      user,
      pointer: { x: 1, y: 2 },
      selection: { ids: ["a", "b"] },
      dragging: { ids: ["a", "b"], at: 1 },
      tool: "pen",
    };
    expect(awarenessStateSchema.safeParse(state).success).toBe(true);
    expect(
      awarenessStateSchema.safeParse({ user, pointer: null, selection: null, dragging: null, tool: null }).success,
    ).toBe(true);
    expect(awarenessStateSchema.safeParse({ user, selection: { ids: [] } }).success).toBe(true);
  });

  it("accepts the line, diamond and text tools", () => {
    for (const tool of ["line", "diamond", "text"])
      expect(awarenessStateSchema.safeParse({ user, tool }).success).toBe(true);
  });

  it("accepts a selection and a drag of exactly 50 full-length ids", () => {
    const ids = Array.from({ length: BOARD_LIMITS.maxSelection }, (_, i) => String(i).padStart(64, "f"));
    expect(awarenessStateSchema.safeParse({ user, selection: { ids }, dragging: { ids, at: 1 } }).success).toBe(true);
  });

  it.each([
    ["NaN pointer", { user, pointer: { x: Number.NaN, y: 0 } }],
    ["out-of-range pointer", { user, pointer: { x: 1e9, y: 0 } }],
    ["unknown tool", { user, tool: "lasso" }],
    ["over-long selected id", { user, selection: { ids: ["x".repeat(65)] } }],
    ["empty selected id", { user, selection: { ids: [""] } }],
    ["non-string selected id", { user, selection: { ids: [42] } }],
    ["object selected id", { user, selection: { ids: [{ toString: "a" }] } }],
    ["more than 50 selected ids", { user, selection: { ids: Array.from({ length: 51 }, (_, i) => `s${i}`) } }],
    ["selection that is not a list", { user, selection: { ids: "a" } }],
    ["bare list as selection", { user, selection: ["a"] }],
    ["extra key in selection", { user, selection: { ids: ["a"], owner: "eve" } }],
    ["the old single selected field", { user, selected: "a" }],
    ["empty drag", { user, dragging: { ids: [], at: 1 } }],
    ["more than 50 dragged ids", { user, dragging: { ids: Array.from({ length: 51 }, (_, i) => `s${i}`), at: 1 } }],
    ["non-string dragged id", { user, dragging: { ids: [null], at: 1 } }],
    ["drag without a time", { user, dragging: { ids: ["a"] } }],
    ["extra key in drag", { user, dragging: { ids: ["a"], at: 1, name: "Alice" } }],
    ["unknown key", { user, admin: true }],
  ])("rejects %s", (_name, state) => expect(awarenessStateSchema.safeParse(state).success).toBe(false));
});
