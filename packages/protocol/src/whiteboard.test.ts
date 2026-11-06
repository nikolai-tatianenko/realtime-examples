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
    const state = { user, pointer: { x: 1, y: 2 }, selected: "a", dragging: { id: "a", at: 1 }, tool: "pen" };
    expect(awarenessStateSchema.safeParse(state).success).toBe(true);
    expect(
      awarenessStateSchema.safeParse({ user, pointer: null, selected: null, dragging: null, tool: null }).success,
    ).toBe(true);
  });

  it.each([
    ["NaN pointer", { user, pointer: { x: Number.NaN, y: 0 } }],
    ["out-of-range pointer", { user, pointer: { x: 1e9, y: 0 } }],
    ["unknown tool", { user, tool: "lasso" }],
    ["long selection", { user, selected: "x".repeat(65) }],
    ["unknown key", { user, admin: true }],
  ])("rejects %s", (_name, state) => expect(awarenessStateSchema.safeParse(state).success).toBe(false));
});
