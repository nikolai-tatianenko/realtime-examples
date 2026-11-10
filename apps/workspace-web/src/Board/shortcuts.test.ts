import { describe, expect, it } from "vitest";
import { cycleSelection, shortcutFor, toolShortcut, type KeyInput } from "./shortcuts";

const key = (k: string, over: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...over,
});

describe("shortcutFor", () => {
  it("maps the tool keys, in either case", () => {
    const tools = {
      v: "select",
      r: "rect",
      o: "ellipse",
      d: "diamond",
      a: "arrow",
      l: "line",
      p: "pen",
      t: "text",
      n: "note",
    } as const;
    for (const [k, tool] of Object.entries(tools)) {
      expect(shortcutFor(key(k))).toEqual({ type: "tool", tool });
      expect(shortcutFor(key(k.toUpperCase()))).toEqual({ type: "tool", tool });
    }
  });

  it("has no dead keys for tools that do not exist yet", () => {
    for (const k of ["x", "1", "e", "h"]) expect(shortcutFor(key(k))).toBeNull();
  });

  it("keeps Cmd/Ctrl+D as duplicate while plain D is the diamond tool", () => {
    expect(shortcutFor(key("d"))).toEqual({ type: "tool", tool: "diamond" });
    expect(shortcutFor(key("d", { metaKey: true }))).toEqual({ type: "duplicate" });
    expect(shortcutFor(key("D", { shiftKey: true }))).toBeNull();
  });

  it("does not take a tool key together with a modifier or Shift", () => {
    expect(shortcutFor(key("r", { metaKey: true }))).toBeNull();
    expect(shortcutFor(key("r", { ctrlKey: true }))).toBeNull();
    expect(shortcutFor(key("r", { altKey: true }))).toBeNull();
    expect(shortcutFor(key("R", { shiftKey: true }))).toBeNull();
  });

  it("maps undo and redo with Cmd or Ctrl", () => {
    expect(shortcutFor(key("z", { metaKey: true }))).toEqual({ type: "undo" });
    expect(shortcutFor(key("z", { ctrlKey: true }))).toEqual({ type: "undo" });
    expect(shortcutFor(key("Z", { metaKey: true, shiftKey: true }))).toEqual({ type: "redo" });
    expect(shortcutFor(key("z", { ctrlKey: true, shiftKey: true }))).toEqual({ type: "redo" });
    expect(shortcutFor(key("y", { ctrlKey: true }))).toEqual({ type: "redo" });
    expect(shortcutFor(key("z"))).toBeNull();
  });

  it("maps duplicate, copy and paste with Cmd or Ctrl only", () => {
    expect(shortcutFor(key("d", { metaKey: true }))).toEqual({ type: "duplicate" });
    expect(shortcutFor(key("D", { ctrlKey: true }))).toEqual({ type: "duplicate" });
    expect(shortcutFor(key("c", { metaKey: true }))).toEqual({ type: "copy" });
    expect(shortcutFor(key("v", { ctrlKey: true }))).toEqual({ type: "paste" });
    expect(shortcutFor(key("c", { metaKey: true, altKey: true }))).toBeNull();
  });

  it("maps select all to Cmd or Ctrl+A, and plain A stays the arrow tool", () => {
    expect(shortcutFor(key("a", { metaKey: true }))).toEqual({ type: "selectAll" });
    expect(shortcutFor(key("A", { ctrlKey: true }))).toEqual({ type: "selectAll" });
    expect(shortcutFor(key("a"))).toEqual({ type: "tool", tool: "arrow" });
    expect(shortcutFor(key("a", { metaKey: true, altKey: true }))).toBeNull();
  });

  it("maps Delete, Backspace and Escape", () => {
    expect(shortcutFor(key("Delete"))).toEqual({ type: "delete" });
    expect(shortcutFor(key("Backspace"))).toEqual({ type: "delete" });
    expect(shortcutFor(key("Escape"))).toEqual({ type: "escape" });
  });

  it("maps arrows to a nudge of 1, or 10 with Shift", () => {
    expect(shortcutFor(key("ArrowLeft"))).toEqual({ type: "nudge", dx: -1, dy: 0 });
    expect(shortcutFor(key("ArrowRight"))).toEqual({ type: "nudge", dx: 1, dy: 0 });
    expect(shortcutFor(key("ArrowUp"))).toEqual({ type: "nudge", dx: 0, dy: -1 });
    expect(shortcutFor(key("ArrowDown", { shiftKey: true }))).toEqual({ type: "nudge", dx: 0, dy: 10 });
    expect(shortcutFor(key("ArrowLeft", { shiftKey: true }))).toEqual({ type: "nudge", dx: -10, dy: 0 });
  });

  it("maps Tab and Shift+Tab to cycling, but not Tab with Cmd, Ctrl or Alt", () => {
    expect(shortcutFor(key("Tab"))).toEqual({ type: "cycle", step: 1 });
    expect(shortcutFor(key("Tab", { shiftKey: true }))).toEqual({ type: "cycle", step: -1 });
    expect(shortcutFor(key("Tab", { ctrlKey: true }))).toBeNull();
    expect(shortcutFor(key("Tab", { altKey: true }))).toBeNull();
  });

  it("ignores a bare modifier key", () => {
    for (const k of ["Shift", "Control", "Meta", "Alt"]) expect(shortcutFor(key(k))).toBeNull();
  });
});

describe("cycleSelection", () => {
  const ids = ["a", "b", "c"];
  it("goes to the next and previous shape in z order", () => {
    expect(cycleSelection(ids, "a", 1)).toEqual({ id: "b", handled: true });
    expect(cycleSelection(ids, "c", -1)).toEqual({ id: "b", handled: true });
  });
  it("starts at the bottom shape going forward", () => {
    expect(cycleSelection(ids, null, 1)).toEqual({ id: "a", handled: true });
  });
  it("lets focus leave the board past either end and keeps the selection, so its actions stay reachable", () => {
    expect(cycleSelection(ids, "c", 1)).toEqual({ id: "c", handled: false });
    expect(cycleSelection(ids, "a", -1)).toEqual({ id: "a", handled: false });
  });
  it("lets focus move on when nothing is selected going backward, or the board is empty", () => {
    expect(cycleSelection(ids, null, -1)).toEqual({ id: null, handled: false });
    expect(cycleSelection([], null, 1)).toEqual({ id: null, handled: false });
  });
  it("treats a selection that no longer exists as nothing selected", () => {
    expect(cycleSelection(ids, "gone", 1)).toEqual({ id: "a", handled: true });
  });
});

describe("toolShortcut", () => {
  it("names the key that picks each tool, the same key the shortcut map reads", () => {
    const tools = ["select", "pen", "rect", "ellipse", "diamond", "arrow", "line", "text", "note"] as const;
    for (const tool of tools) {
      const letter = toolShortcut(tool);
      expect(letter).toMatch(/^[A-Z]$/);
      expect(shortcutFor(key(letter.toLowerCase()))).toEqual({ type: "tool", tool });
    }
    expect(toolShortcut("rect")).toBe("R");
  });
});
