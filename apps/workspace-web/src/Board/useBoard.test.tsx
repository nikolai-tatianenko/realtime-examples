import { act, renderHook } from "@testing-library/react";
import { awarenessStateSchema, BOARD_LIMITS, type DocPeer, type Shape } from "@realtime/protocol";
import {
  addShape,
  createBoard,
  deleteShape,
  observeShapes,
  readShapes,
  updateShape,
  type Board,
} from "@realtime/whiteboard";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { textBox } from "./geometry";
import { toolAfterCreate, useBoard } from "./useBoard";
import { shortcutFor } from "./shortcuts";

/** A test that fills the board to `maxShapes`; see its comment. */
const FULL_BOARD_TIMEOUT_MS = 30_000;

const me: DocPeer = { name: "Ada", color: "#aa3300" };
let board: Board;
let awareness: Awareness;

beforeEach(() => {
  const doc = new Y.Doc();
  board = createBoard(doc);
  awareness = new Awareness(doc);
  awareness.setLocalState({ user: me });
});
afterEach(() => vi.useRealTimers());

const setup = (zoom?: number) => renderHook(() => useBoard(board, awareness, me, zoom));

/** Presses a plain key (with or without Shift) the way the view does: through the shortcut map. */
const press = (
  result: { current: ReturnType<typeof useBoard> },
  key: string,
  shift = false,
  mods: { metaKey?: boolean; ctrlKey?: boolean } = {},
) =>
  result.current.handlers.onAction(
    shortcutFor({ key, shiftKey: shift, metaKey: false, ctrlKey: false, altKey: false, ...mods })!,
  );

describe("useBoard drawing", () => {
  it("creates exactly one rectangle on pointer-up, none before", () => {
    const { result } = setup();
    act(() => result.current.setTool("rect"));
    act(() => result.current.handlers.onPointerDown({ x: 300, y: 200 }));
    act(() => result.current.handlers.onPointerMove({ x: 100, y: 120 }));
    expect(readShapes(board)).toHaveLength(0);
    expect(result.current.draftShape).toMatchObject({ type: "rect", x: 100, y: 120, w: 200, h: 80 });
    act(() => result.current.handlers.onPointerUp({ x: 100, y: 120 }));
    expect(readShapes(board)).toMatchObject([{ type: "rect", x: 100, y: 120, w: 200, h: 80, color: me.color }]);
    expect(result.current.shapes).toHaveLength(1);
    expect(result.current.draftShape).toBeNull();
  });

  it("keeps an arrow's direction as signed width and height", () => {
    const { result } = setup();
    act(() => result.current.setTool("arrow"));
    act(() => result.current.handlers.onPointerDown({ x: 300, y: 300 }));
    act(() => result.current.handlers.onPointerUp({ x: 200, y: 250 }));
    expect(readShapes(board)).toMatchObject([{ type: "arrow", x: 300, y: 300, w: -100, h: -50 }]);
  });

  it("places a default-size shape centred on a click (no drag) with every shape tool (regression)", () => {
    for (const zoom of [0.25, 1, 4]) {
      board.shapes.clear();
      const { result, unmount } = setup(zoom);
      for (const tool of ["rect", "ellipse", "diamond", "arrow", "line"] as const) {
        act(() => result.current.setTool(tool));
        act(() => result.current.handlers.onPointerDown({ x: 400, y: 300 }));
        act(() => result.current.handlers.onPointerUp({ x: 400, y: 300 }));
      }
      const placed = readShapes(board);
      expect(placed.map((x) => x.type)).toEqual(["rect", "ellipse", "diamond", "arrow", "line"]);
      for (const shape of placed) {
        // The same size on screen at any zoom: 160 x 100 screen pixels, a line or an arrow 160 pixels long.
        expect(shape.w * zoom).toBeCloseTo(160);
        expect(shape.h * zoom).toBeCloseTo(shape.type === "arrow" || shape.type === "line" ? 0 : 100);
        expect(shape.x + shape.w / 2).toBeCloseTo(400);
        expect(shape.y + shape.h / 2).toBeCloseTo(300);
        expect(shape.color).toBe(me.color);
      }
      unmount();
    }
  });

  it("returns to Select after a shape tool creates a shape, and selects the new shape; the pen stays", () => {
    const { result } = setup();
    act(() => result.current.setTool("rect"));
    act(() => result.current.handlers.onPointerDown({ x: 100, y: 100 }));
    act(() => result.current.handlers.onPointerMove({ x: 300, y: 200 }));
    act(() => result.current.handlers.onPointerUp({ x: 300, y: 200 }));
    const [dragged] = readShapes(board);
    expect(dragged).toMatchObject({ type: "rect", x: 100, y: 100, w: 200, h: 100 });
    expect(result.current.tool).toBe("select");
    expect(result.current.selectedIds).toEqual([dragged!.id]);

    act(() => result.current.setTool("arrow"));
    act(() => result.current.handlers.onPointerDown({ x: 600, y: 600 }));
    act(() => result.current.handlers.onPointerUp({ x: 600, y: 600 }));
    const clicked = readShapes(board)[1]!;
    expect(result.current.tool).toBe("select");
    expect(result.current.selectedIds).toEqual([clicked.id]);

    act(() => result.current.setTool("pen"));
    act(() => result.current.handlers.onPointerDown({ x: 10, y: 10 }));
    act(() => result.current.handlers.onPointerUp({ x: 10, y: 10 }));
    expect(readShapes(board)).toHaveLength(3);
    expect(result.current.tool).toBe("pen");
    expect(result.current.selectedIds).toEqual([]);
  });

  it("makes a placed shape one undo step of its own, apart from an edit just before it", () => {
    const { result } = setup();
    const id = addShape(board, { type: "rect", x: 0, y: 0, w: 10, h: 10, color: "#112233" });
    updateShape(board, id, { color: "#445566" }); // moments before the click
    act(() => result.current.setTool("ellipse"));
    act(() => result.current.handlers.onPointerDown({ x: 400, y: 300 }));
    act(() => result.current.handlers.onPointerUp({ x: 400, y: 300 }));
    expect(readShapes(board)).toHaveLength(2);
    act(() => result.current.history.undo());
    expect(readShapes(board)).toMatchObject([{ id, color: "#445566" }]);
    expect(result.current.selectedIds).toEqual([]);
  });

  it("toolAfterCreate: a shape tool hands back to Select; the pen, text, note and select keep their tool", () => {
    for (const tool of ["rect", "ellipse", "diamond", "arrow", "line"] as const)
      expect(toolAfterCreate(tool)).toBe("select");
    for (const tool of ["pen", "text", "note", "select"] as const) expect(toolAfterCreate(tool)).toBe(tool);
  });

  it("keeps a pen stroke local while drawing and commits one shape on pointer-up", () => {
    const { result } = setup();
    act(() => result.current.setTool("pen"));
    act(() => result.current.handlers.onPointerDown({ x: 50, y: 60 }));
    act(() => result.current.handlers.onPointerMove({ x: 70, y: 40 }));
    act(() => result.current.handlers.onPointerMove({ x: 90, y: 80 }));
    expect(result.current.draftStroke).toEqual([50, 60, 70, 40, 90, 80]);
    expect(board.shapes.size).toBe(0);
    act(() => result.current.handlers.onPointerUp({ x: 90, y: 80 }));
    expect(result.current.draftStroke).toBeNull();
    expect(readShapes(board)).toMatchObject([
      { type: "pen", x: 50, y: 40, w: 40, h: 40, points: [0, 20, 20, 0, 40, 40] },
    ]);
  });

  it("turns a click with the pen into a dot", () => {
    const { result } = setup();
    act(() => result.current.setTool("pen"));
    act(() => result.current.handlers.onPointerDown({ x: 5, y: 6 }));
    act(() => result.current.handlers.onPointerUp({ x: 5, y: 6 }));
    expect(readShapes(board)).toMatchObject([{ type: "pen", points: [0, 0, 0, 0] }]);
  });

  it("splits a stroke over the point limit into several shapes", () => {
    const { result } = setup();
    act(() => result.current.setTool("pen"));
    act(() => result.current.handlers.onPointerDown({ x: 0, y: 0 }));
    const count = BOARD_LIMITS.maxPoints + 500;
    for (let i = 1; i < count; i++) act(() => result.current.handlers.onPointerMove({ x: i % 1500, y: 10 + (i % 7) }));
    act(() => result.current.handlers.onPointerUp({ x: 1, y: 1 }));
    const shapes = readShapes(board);
    expect(shapes.length).toBeGreaterThan(1);
    for (const s of shapes) expect(s.points!.length / 2).toBeLessThanOrEqual(BOARD_LIMITS.maxPoints);
  });

  it("commits every chunk of a split stroke in one transaction (one observer call, one undo step)", () => {
    const { result } = setup();
    act(() => result.current.setTool("pen"));
    act(() => result.current.handlers.onPointerDown({ x: 0, y: 0 }));
    for (let i = 1; i < BOARD_LIMITS.maxPoints + 500; i++) {
      act(() => result.current.handlers.onPointerMove({ x: i % 1500, y: 10 + (i % 7) }));
    }
    board.undo.clear();
    const calls = vi.fn();
    const stop = observeShapes(board, calls);
    act(() => result.current.handlers.onPointerUp({ x: 1, y: 1 }));
    stop();
    expect(readShapes(board).length).toBeGreaterThan(1);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(board.undo.undoStack).toHaveLength(1);
  });

  it.each(["pen", "rect"] as const)("discards a %s drag on cancel without committing", (tool) => {
    const { result } = setup();
    act(() => result.current.setTool(tool));
    act(() => result.current.handlers.onPointerDown({ x: 50, y: 60 }));
    act(() => result.current.handlers.onPointerMove({ x: 150, y: 160 }));
    act(() => result.current.handlers.onPointerCancel());
    expect(result.current.draftStroke).toBeNull();
    expect(result.current.draftShape).toBeNull();
    act(() => result.current.handlers.onPointerUp({ x: 300, y: 300 }));
    expect(readShapes(board)).toHaveLength(0);
  });

  it("discards a drag in progress when the window loses focus", () => {
    const { result } = setup();
    act(() => result.current.setTool("pen"));
    act(() => result.current.handlers.onPointerDown({ x: 50, y: 60 }));
    act(() => result.current.handlers.onPointerMove({ x: 70, y: 80 }));
    expect(result.current.draftStroke).not.toBeNull();
    act(() => void window.dispatchEvent(new Event("blur")));
    expect(result.current.draftStroke).toBeNull();
    act(() => result.current.handlers.onPointerUp({ x: 90, y: 90 }));
    expect(readShapes(board)).toHaveLength(0);
  });

  it("draws nothing with the select tool", () => {
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 0, y: 0 }));
    act(() => result.current.handlers.onPointerMove({ x: 100, y: 100 }));
    act(() => result.current.handlers.onPointerUp({ x: 100, y: 100 }));
    expect(readShapes(board)).toHaveLength(0);
  });

  it("drops a drag in progress when the tool changes", () => {
    const { result } = setup();
    act(() => result.current.setTool("rect"));
    act(() => result.current.handlers.onPointerDown({ x: 0, y: 0 }));
    act(() => result.current.setTool("pen"));
    expect(result.current.draftShape).toBeNull();
    act(() => result.current.handlers.onPointerUp({ x: 100, y: 100 }));
    expect(readShapes(board)).toHaveLength(0);
  });

  it("shows shapes that arrive from another peer", () => {
    const { result } = setup();
    const other = new Y.Doc();
    const otherBoard = createBoard(other);
    addShape(otherBoard, { type: "rect", x: 1, y: 2, w: 3, h: 4, color: "#000000" });
    act(() => Y.applyUpdate(board.doc, Y.encodeStateAsUpdate(other), "remote"));
    expect(result.current.shapes).toMatchObject([{ type: "rect", x: 1, y: 2 }]);
  });
});

describe("useBoard notes", () => {
  it("opens a note for editing on pointer-up and binds its text to the model", () => {
    const { result } = setup();
    act(() => result.current.setTool("note"));
    act(() => result.current.handlers.onPointerDown({ x: 400, y: 300 }));
    expect(readShapes(board)).toHaveLength(0);
    act(() => result.current.handlers.onPointerUp({ x: 400, y: 300 }));
    const [note] = readShapes(board);
    expect(note).toMatchObject({ type: "note", x: 400, y: 300, text: "" });
    expect(result.current.editingNoteId).toBe(note!.id);
    act(() => result.current.setNoteText(note!.id, "Ship it"));
    expect(readShapes(board)[0]!.text).toBe("Ship it");
    expect(result.current.shapes[0]!.text).toBe("Ship it");
    act(() => result.current.stopEditing());
    expect(result.current.editingNoteId).toBeNull();
  });

  it("edits an existing note instead of stacking a new one on it", () => {
    const { result } = setup();
    act(() => result.current.setTool("note"));
    act(() => result.current.handlers.onPointerUp({ x: 400, y: 300 }));
    act(() => result.current.stopEditing());
    act(() => result.current.handlers.onPointerUp({ x: 450, y: 330 }));
    expect(readShapes(board)).toHaveLength(1);
    expect(result.current.editingNoteId).toBe(readShapes(board)[0]!.id);
  });
});

describe("useBoard line, diamond and free text", () => {
  it("draws a line with its direction as signed width and height, and a diamond as its box", () => {
    const { result } = setup();
    act(() => result.current.setTool("line"));
    act(() => result.current.handlers.onPointerDown({ x: 300, y: 300 }));
    act(() => result.current.handlers.onPointerMove({ x: 250, y: 360 }));
    expect(result.current.draftShape).toMatchObject({ type: "line", x: 300, y: 300, w: -50, h: 60 });
    act(() => result.current.handlers.onPointerUp({ x: 200, y: 400 }));
    act(() => result.current.setTool("diamond"));
    act(() => result.current.handlers.onPointerDown({ x: 600, y: 500 }));
    act(() => result.current.handlers.onPointerUp({ x: 500, y: 450 }));
    expect(readShapes(board)).toMatchObject([
      { type: "line", x: 300, y: 300, w: -100, h: 100, color: me.color },
      { type: "diamond", x: 500, y: 450, w: 100, h: 50, color: me.color },
    ]);
  });

  it("places free text on click, opens it for editing and sizes it to what is typed", () => {
    const { result } = setup();
    act(() => result.current.setTool("text"));
    act(() => result.current.handlers.onPointerDown({ x: 400, y: 300 }));
    act(() => result.current.handlers.onPointerUp({ x: 400, y: 300 }));
    const [text] = readShapes(board);
    expect(text).toMatchObject({ type: "text", x: 400, y: 300, text: "", ...textBox("") });
    expect(result.current.editingNoteId).toBe(text!.id);

    act(() => result.current.setNoteText(text!.id, "Ship it\ntoday"));
    expect(result.current.shapes[0]).toMatchObject({ text: "Ship it\ntoday", ...textBox("Ship it\ntoday") });
    // The box follows the text on every screen and is never written: no width race between two typists.
    expect(readShapes(board)[0]).toMatchObject(textBox(""));
  });

  it("edits existing free text on click instead of stacking new text on it", () => {
    const id = addShape(board, { type: "text", x: 100, y: 100, w: 1, h: 1, color: me.color, text: "Hello" });
    const { result } = setup();
    act(() => result.current.setTool("text"));
    act(() => result.current.handlers.onPointerUp({ x: 110, y: 110 }));
    expect(readShapes(board)).toHaveLength(1);
    expect(result.current.editingNoteId).toBe(id);
  });

  it("removes free text left empty when editing ends, and keeps text that has words", () => {
    const { result } = setup();
    act(() => result.current.setTool("text"));
    act(() => result.current.handlers.onPointerUp({ x: 100, y: 100 }));
    act(() => result.current.stopEditing());
    expect(readShapes(board)).toHaveLength(0);

    act(() => result.current.handlers.onPointerUp({ x: 100, y: 100 }));
    const id = result.current.editingNoteId!;
    act(() => result.current.setNoteText(id, "Keep"));
    act(() => result.current.stopEditing());
    expect(readShapes(board)).toMatchObject([{ id, text: "Keep" }]);
  });

  it("removes empty free text when the tool changes or another spot is clicked", () => {
    const { result } = setup();
    act(() => result.current.setTool("text"));
    act(() => result.current.handlers.onPointerUp({ x: 100, y: 100 }));
    act(() => result.current.handlers.onPointerUp({ x: 900, y: 900 }));
    expect(readShapes(board)).toMatchObject([{ x: 900, y: 900 }]);
    act(() => result.current.setTool("select"));
    expect(readShapes(board)).toHaveLength(0);
  });

  it("never removes a note left empty, as before", () => {
    const { result } = setup();
    act(() => result.current.setTool("note"));
    act(() => result.current.handlers.onPointerUp({ x: 100, y: 100 }));
    act(() => result.current.stopEditing());
    expect(readShapes(board)).toMatchObject([{ type: "note", text: "" }]);
  });

  it("does not resize free text from a handle press", () => {
    const id = addShape(board, { type: "text", x: 100, y: 100, w: 1, h: 1, color: me.color, text: "Hello" });
    const { result } = setup();
    act(() => result.current.select(id));
    act(() => result.current.handlers.onPointerDown({ x: 200, y: 140 }, "se"));
    act(() => result.current.handlers.onPointerMove({ x: 400, y: 400 }));
    act(() => result.current.handlers.onPointerUp({ x: 400, y: 400 }));
    expect(readShapes(board)[0]).toMatchObject({ x: 100, y: 100, w: 1, h: 1 });
  });

  it("selects the shape behind an ellipse when the click is in the ellipse's box but outside it (regression)", () => {
    const behind = addShape(board, { type: "rect", x: 0, y: 0, w: 300, h: 300, color: me.color });
    const ellipse = addShape(board, { type: "ellipse", x: 0, y: 0, w: 200, h: 200, color: me.color });
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 8, y: 8 }));
    act(() => result.current.handlers.onPointerUp({ x: 8, y: 8 }));
    expect(result.current.selectedIds).toEqual([behind]);
    act(() => result.current.handlers.onPointerDown({ x: 100, y: 100 }));
    act(() => result.current.handlers.onPointerUp({ x: 100, y: 100 }));
    expect(result.current.selectedIds).toEqual([ellipse]);
  });

  it("picks the line, diamond and text tools with L, D and T", () => {
    const { result } = setup();
    for (const [key, tool] of [
      ["l", "line"],
      ["d", "diamond"],
      ["t", "text"],
    ] as const) {
      act(() => void press(result, key));
      expect(result.current.tool).toBe(tool);
    }
  });
});

describe("useBoard stroke width and fill", () => {
  it("writes the stroke width only to selected shapes that have a stroke, as one property, in one undo step", () => {
    const box = addShape(board, { type: "rect", x: 0, y: 0, w: 50, h: 50, color: me.color });
    const line = addShape(board, { type: "line", x: 0, y: 0, w: 50, h: 50, color: me.color });
    const note = addShape(board, { type: "note", x: 0, y: 0, w: 50, h: 50, color: me.color, text: "" });
    board.undo.clear();
    const { result } = setup();
    act(() => result.current.select([box, line, note]));
    act(() => result.current.actions.setStrokeWidth(1));
    const byId = new Map(readShapes(board).map((s) => [s.id, s]));
    expect(byId.get(box)?.strokeWidth).toBe(1);
    expect(byId.get(line)?.strokeWidth).toBe(1);
    expect(board.shapes.get(note)?.has("strokeWidth")).toBe(false);
    expect(board.shapes.get(box)?.has("fill")).toBe(false);
    expect(board.undo.undoStack).toHaveLength(1);
    act(() => result.current.history.undo());
    expect(readShapes(board).every((s) => s.strokeWidth === undefined)).toBe(true);
  });

  it("writes the fill only to selected closed shapes", () => {
    const diamond = addShape(board, { type: "diamond", x: 0, y: 0, w: 50, h: 50, color: me.color });
    const arrow = addShape(board, { type: "arrow", x: 0, y: 0, w: 50, h: 50, color: me.color });
    const { result } = setup();
    act(() => result.current.select([diamond, arrow]));
    act(() => result.current.actions.setFill("solid"));
    expect(readShapes(board).find((s) => s.id === diamond)?.fill).toBe("solid");
    expect(board.shapes.get(arrow)?.has("fill")).toBe(false);
  });

  it("keeps a move someone else made while this user changes the stroke width", () => {
    const id = addShape(board, { type: "rect", x: 0, y: 0, w: 50, h: 50, color: me.color });
    const other = createBoard(new Y.Doc());
    Y.applyUpdate(other.doc, Y.encodeStateAsUpdate(board.doc));
    const { result } = setup();
    act(() => result.current.select(id));
    updateShape(other, id, { x: 500 });
    act(() => result.current.actions.setStrokeWidth(2));
    act(() => Y.applyUpdate(board.doc, Y.encodeStateAsUpdate(other.doc)));
    Y.applyUpdate(other.doc, Y.encodeStateAsUpdate(board.doc));
    for (const b of [board, other]) expect(readShapes(b)[0]).toMatchObject({ x: 500, strokeWidth: 2 });
  });
});

describe("useBoard awareness", () => {
  it("publishes the pointer at most 30 times per second, merging into the state without touching user", () => {
    vi.useFakeTimers();
    const { result } = setup();
    const spy = vi.spyOn(awareness, "setLocalStateField");
    for (let i = 0; i < 100; i++) {
      act(() => result.current.handlers.onPointerMove({ x: i, y: i }));
      act(() => void vi.advanceTimersByTime(10)); // 100 moves over one second
    }
    const pointerWrites = spy.mock.calls.filter(([field]) => field === "pointer").length;
    expect(pointerWrites).toBeLessThanOrEqual(30);
    expect(pointerWrites).toBeGreaterThan(10);
    act(() => void vi.advanceTimersByTime(40));
    expect(awareness.getLocalState()).toMatchObject({ user: me, pointer: { x: 99, y: 99 } });
  });

  it("publishes the last pointer position after the throttle window", () => {
    vi.useFakeTimers();
    const { result } = setup();
    act(() => result.current.handlers.onPointerMove({ x: 1, y: 1 }));
    act(() => result.current.handlers.onPointerMove({ x: 2, y: 2 }));
    expect(awareness.getLocalState()!.pointer).toEqual({ x: 1, y: 1 });
    act(() => void vi.advanceTimersByTime(40));
    expect(awareness.getLocalState()!.pointer).toEqual({ x: 2, y: 2 });
  });

  it("keeps the published pointer inside the board limit, so the server accepts the state", () => {
    const { result } = setup();
    act(() => result.current.handlers.onPointerMove({ x: 150_000, y: -150_000 }));
    expect(awareness.getLocalState()!.pointer).toEqual({ x: BOARD_LIMITS.maxCoord, y: -BOARD_LIMITS.maxCoord });
    expect(awarenessStateSchema.safeParse(awareness.getLocalState()).success).toBe(true);
  });

  it("clears the pointer when it leaves the board and publishes the tool", () => {
    const { result } = setup();
    expect(awareness.getLocalState()!.tool).toBe("select");
    act(() => result.current.setTool("pen"));
    expect(awareness.getLocalState()!.tool).toBe("pen");
    act(() => result.current.handlers.onPointerMove({ x: 5, y: 5 }));
    act(() => result.current.handlers.onPointerLeave());
    expect(awareness.getLocalState()!.pointer).toBeNull();
  });

  const remote = (id: number, state: unknown) => {
    awareness.states.set(id, state as Record<string, unknown>);
    awareness.emit("change", [{ added: [id], updated: [], removed: [] }, "test"]);
  };

  it("lists valid remote pointers with names and ignores invalid or own states", () => {
    const { result } = setup();
    act(() => {
      remote(2, { user: { name: "Grace", color: "#0044aa" }, pointer: { x: 10, y: 20 } });
      remote(3, { user: { name: "Evil", color: "red; background:url(x)" }, pointer: { x: 1, y: 1 } });
      remote(4, { user: { name: "Nan", color: "#000000" }, pointer: { x: "1", y: 1 } });
      remote(5, { user: { name: "Extra", color: "#000000" }, pointer: { x: 1, y: 1 }, admin: true });
      remote(6, { user: { name: "Idle", color: "#000000" }, pointer: null });
    });
    expect(result.current.pointers).toEqual([{ id: 2, name: "Grace", color: "#0044aa", x: 10, y: 20, tool: null }]);
  });

  it("carries each person's current tool with their pointer, and ignores an invalid one", () => {
    const { result } = setup();
    act(() => {
      remote(2, { user: { name: "Grace", color: "#0044aa" }, pointer: { x: 10, y: 20 }, tool: "pen" });
      remote(3, { user: { name: "Evil", color: "#000000" }, pointer: { x: 1, y: 1 }, tool: "<script>" });
    });
    expect(result.current.pointers).toEqual([{ id: 2, name: "Grace", color: "#0044aa", x: 10, y: 20, tool: "pen" }]);
  });

  it("lists the shapes other people have selected, from validated states only, never your own", () => {
    const { result } = setup();
    act(() => {
      remote(2, { user: { name: "Grace", color: "#0044aa" }, selection: { ids: ["s1"] } });
      remote(3, { user: { name: "Evil", color: "red" }, selection: { ids: ["s2"] } });
      remote(4, { user: { name: "Idle", color: "#000000" }, selection: null });
      remote(5, { selection: { ids: ["s3"] } }); // no identity to show
      awareness.setLocalStateField("selection", { ids: ["mine"] });
    });
    expect(result.current.peerSelections).toEqual([{ clientId: 2, shapeIds: ["s1"], name: "Grace", color: "#0044aa" }]);
  });
});

describe("useBoard selection and moving", () => {
  const rect = (over: Partial<Parameters<typeof addShape>[1]> = {}) =>
    addShape(board, { type: "rect", x: 100, y: 100, w: 200, h: 100, color: "#112233", ...over });
  const shapeOf = (id: string) => readShapes(board).find((s) => s.id === id)!;
  const localState = () => awareness.getLocalState() as Record<string, unknown>;
  const lockedByGrace = (id: string) => {
    awareness
      .getStates()
      .set(9, { user: { name: "Grace", color: "#0044aa" }, dragging: { ids: [id], at: Date.now() } } as never);
    act(() => awareness.emit("change", [{ added: [9], updated: [], removed: [] }, "test"]));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);
  });

  it("selects the topmost shape under the pointer, publishes it, and deselects on empty space", () => {
    const low = rect();
    const top = rect({ x: 150, y: 120 });
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 200, y: 150 }));
    act(() => result.current.handlers.onPointerUp({ x: 200, y: 150 }));
    expect(result.current.selectedId).toBe(top);
    expect(low).not.toBe(top);
    expect(localState().selection).toEqual({ ids: [top] });
    act(() => result.current.handlers.onPointerDown({ x: 900, y: 900 }));
    act(() => result.current.handlers.onPointerUp({ x: 900, y: 900 }));
    expect(result.current.selectedId).toBeNull();
    expect(localState().selection).toBeNull();
  });

  it("moves a shape live through the model, throttled to about 30 writes per second, and lands the last position", () => {
    const id = rect();
    const { result } = setup();
    const writes: number[] = [];
    const stop = observeShapes(board, () => writes.push(shapeOf(id).x));
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 160, y: 150 }));
    expect(localState().dragging).toEqual({ ids: [id], at: 2_000_000 });
    expect(shapeOf(id).x).toBe(110); // first write goes out at once
    act(() => result.current.handlers.onPointerMove({ x: 170, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 180, y: 160 }));
    expect(shapeOf(id).x).toBe(110); // throttled
    act(() => void vi.advanceTimersByTime(33));
    expect(shapeOf(id)).toMatchObject({ x: 130, y: 110 }); // trailing write carries the latest position
    act(() => result.current.handlers.onPointerMove({ x: 200, y: 170 }));
    act(() => result.current.handlers.onPointerUp({ x: 200, y: 170 }));
    expect(shapeOf(id)).toMatchObject({ x: 150, y: 120 });
    expect(writes.length).toBeLessThanOrEqual(3);
    expect(localState().dragging).toBeNull();
    act(() => void vi.advanceTimersByTime(500)); // the moved-notice check, which finds nothing to report
    expect(result.current.notices).toEqual([]);
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1);
    stop();
  });

  it("keeps the last written position and frees the lock when a move is interrupted", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 170, y: 150 }));
    expect(shapeOf(id).x).toBe(120);
    act(() => result.current.handlers.onPointerCancel());
    expect(shapeOf(id).x).toBe(120);
    expect(localState().dragging).toBeNull();
    act(() => result.current.handlers.onPointerMove({ x: 300, y: 300 }));
    act(() => void vi.advanceTimersByTime(100));
    expect(shapeOf(id).x).toBe(120); // the gesture is over
  });

  it("ends a move on window blur too", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 170, y: 150 }));
    expect(localState().dragging).toMatchObject({ ids: [id] });
    act(() => void window.dispatchEvent(new Event("blur")));
    expect(localState().dragging).toBeNull();
    act(() => result.current.handlers.onPointerMove({ x: 300, y: 300 }));
    expect(shapeOf(id).x).toBe(120); // the position written before the blur stays
  });

  it("cannot start a move on a shape another user is dragging, but may still select it", () => {
    const id = rect();
    lockedByGrace(id);
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 300, y: 300 }));
    act(() => result.current.handlers.onPointerUp({ x: 300, y: 300 }));
    expect(shapeOf(id)).toMatchObject({ x: 100, y: 100 });
    expect(result.current.selectedId).toBe(id);
    expect(result.current.locks[id]).toEqual({ name: "Grace" });
    expect(localState().dragging).toBeUndefined();
  });

  it("moves a pen stroke freely, even to negative coordinates, but never past the world limit", () => {
    const id = addShape(board, { type: "pen", x: 10, y: 10, w: 50, h: 50, color: "#112233", points: [0, 0, 50, 50] });
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 30, y: 30 }));
    act(() => result.current.handlers.onPointerMove({ x: -500, y: -500 }));
    act(() => result.current.handlers.onPointerUp({ x: -500, y: -500 }));
    expect(shapeOf(id)).toMatchObject({ x: -520, y: -520, points: [0, 0, 50, 50] });
    act(() => result.current.handlers.onPointerDown({ x: -500, y: -500 }));
    act(() => result.current.handlers.onPointerMove({ x: -1e9, y: -1e9 }));
    act(() => result.current.handlers.onPointerUp({ x: -1e9, y: -1e9 }));
    expect(shapeOf(id)).toMatchObject({ x: -100_000, y: -100_000 });
  });

  it("resizes from a handle with the opposite corner fixed, within limits", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerUp({ x: 150, y: 150 }));
    act(() => void vi.advanceTimersByTime(40));
    act(() => result.current.handlers.onPointerDown({ x: 100, y: 100 }, "nw"));
    act(() => result.current.handlers.onPointerMove({ x: 60, y: 40 }));
    expect(localState().dragging).toMatchObject({ ids: [id] });
    expect(shapeOf(id)).toMatchObject({ x: 60, y: 40, w: 240, h: 160 });
    act(() => void vi.advanceTimersByTime(50));
    act(() => result.current.handlers.onPointerMove({ x: 9000, y: 9000 }));
    act(() => result.current.handlers.onPointerUp({ x: 9000, y: 9000 }));
    expect(shapeOf(id)).toMatchObject({ x: 290, y: 190, w: 10, h: 10 }); // minimum size, far corner untouched
    expect(localState().dragging).toBeNull();
  });

  it("gives pen strokes no resize", () => {
    const id = addShape(board, { type: "pen", x: 10, y: 10, w: 50, h: 50, color: "#112233", points: [0, 0, 50, 50] });
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 30, y: 30 }));
    act(() => result.current.handlers.onPointerUp({ x: 30, y: 30 }));
    act(() => result.current.handlers.onPointerDown({ x: 10, y: 10 }, "nw"));
    act(() => result.current.handlers.onPointerMove({ x: 0, y: 0 }));
    expect(shapeOf(id)).toMatchObject({ x: 10, y: 10, w: 50, h: 50 });
  });

  it("recolours by writing only color, so a concurrent move survives", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.select(id));
    const keys: string[][] = [];
    (board.shapes.get(id) as Y.Map<unknown>).observe((e) => keys.push([...e.keysChanged]));
    act(() => result.current.actions.setColor("#00aa55"));
    expect(keys).toEqual([["color"]]);
    expect(shapeOf(id)).toMatchObject({ color: "#00aa55", x: 100, y: 100 });
  });

  it("deletes the selected shape and brings it to the front", () => {
    const a = rect();
    const b = rect({ x: 500 });
    const { result } = setup();
    act(() => result.current.select(a));
    act(() => result.current.actions.bringToFront());
    expect(readShapes(board).map((s) => s.id)).toEqual([b, a]);
    act(() => result.current.actions.deleteSelected());
    expect(readShapes(board).map((s) => s.id)).toEqual([b]);
    expect(result.current.selectedId).toBeNull();
  });

  it("handles Delete, Backspace, Escape and arrow nudges from the keyboard", () => {
    const id = rect();
    const { result } = setup();
    expect(press(result, "Delete", false)).toBe(false); // nothing selected
    act(() => result.current.select(id));
    act(() => void press(result, "ArrowRight", false));
    act(() => void press(result, "ArrowDown", true));
    expect(shapeOf(id)).toMatchObject({ x: 101, y: 110 });
    act(() => void press(result, "ArrowLeft", true));
    act(() => void press(result, "ArrowUp", false));
    expect(shapeOf(id)).toMatchObject({ x: 91, y: 109 });
    act(() => void press(result, "Escape", false));
    expect(result.current.selectedId).toBeNull();
    act(() => result.current.select(id));
    act(() => void press(result, "Backspace", false));
    expect(readShapes(board)).toHaveLength(0);
  });

  it("nudges past the old board edge, but not while someone else drags the shape", () => {
    const id = rect({ x: 0, y: 0 });
    const { result } = setup();
    act(() => result.current.select(id));
    act(() => void press(result, "ArrowLeft", true));
    expect(shapeOf(id).x).toBe(-10);
    lockedByGrace(id);
    act(() => void press(result, "ArrowRight", false));
    expect(shapeOf(id).x).toBe(-10);
  });

  it("makes one drag one undo step, apart from edits just before and after it", () => {
    const id = rect();
    const { result } = setup();
    board.undo.stopCapturing(); // the shape's creation is its own step
    updateShape(board, id, { color: "#445566" }); // moments before the drag
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 160, y: 150 }));
    act(() => void vi.advanceTimersByTime(40));
    act(() => result.current.handlers.onPointerMove({ x: 190, y: 190 }));
    act(() => result.current.handlers.onPointerUp({ x: 190, y: 190 }));
    updateShape(board, id, { color: "#778899" }); // moments after the drag
    expect(shapeOf(id)).toMatchObject({ x: 140, y: 140, color: "#778899" });
    board.undo.undo();
    expect(shapeOf(id)).toMatchObject({ x: 140, y: 140, color: "#445566" });
    board.undo.undo();
    expect(shapeOf(id)).toMatchObject({ x: 100, y: 100, color: "#445566" });
    board.undo.undo();
    expect(shapeOf(id).color).toBe("#112233");
  });

  it("clears its timers and the drag lock on unmount", () => {
    rect();
    const { result, unmount } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 160, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 170, y: 150 }));
    unmount();
    expect(localState().dragging).toBeNull();
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1);
  });

  it("keeps one drag one undo step even when the pointer rests longer than the capture window", async () => {
    // Yjs reads the real clock (it keeps its own reference to Date.now), so this test really waits.
    vi.useRealTimers();
    const id = rect();
    const { result } = setup();
    board.undo.stopCapturing();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 170, y: 150 }));
    await new Promise((r) => setTimeout(r, 560));
    act(() => result.current.handlers.onPointerMove({ x: 220, y: 190 }));
    await new Promise((r) => setTimeout(r, 60));
    act(() => result.current.handlers.onPointerUp({ x: 250, y: 200 }));
    expect(shapeOf(id)).toMatchObject({ x: 200, y: 150 });
    board.undo.undo();
    expect(shapeOf(id)).toMatchObject({ x: 100, y: 100 });
  });

  it.each([
    ["pointer-up", (r: ReturnType<typeof setup>) => r.result.current.handlers.onPointerUp({ x: 200, y: 200 })],
    ["cancel", (r: ReturnType<typeof setup>) => r.result.current.handlers.onPointerCancel()],
    ["window blur", () => void window.dispatchEvent(new Event("blur"))],
    ["tool switch", (r: ReturnType<typeof setup>) => r.result.current.setTool("pen")],
    ["unmount", (r: ReturnType<typeof setup>) => r.unmount()],
  ])("restores the undo capture timeout when a gesture ends by %s", (_name, end) => {
    rect();
    const r = setup();
    const before = board.undo.captureTimeout;
    act(() => r.result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => r.result.current.handlers.onPointerMove({ x: 200, y: 200 }));
    expect(board.undo.captureTimeout).toBe(Infinity);
    act(() => void end(r));
    expect(board.undo.captureTimeout).toBe(before);
  });

  it("treats a click as nothing: no write, no lock, and a remote change in between survives", () => {
    const id = rect();
    const { result } = setup();
    const localWrites: unknown[] = [];
    (board.shapes.get(id) as Y.Map<unknown>).observe((e) => {
      if (e.transaction.origin === board.origin) localWrites.push([...e.keysChanged]);
    });
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    expect(localState().dragging).toBeUndefined();
    // a peer moves the shape between pointer-down and pointer-up
    act(() => void board.doc.transact(() => (board.shapes.get(id) as Y.Map<unknown>).set("x", 400), "remote"));
    act(() => result.current.handlers.onPointerUp({ x: 150, y: 150 }));
    act(() => void vi.advanceTimersByTime(100));
    expect(shapeOf(id).x).toBe(400);
    expect(localWrites).toEqual([]);
    expect(localState().dragging).toBeUndefined();
    expect(result.current.selectedId).toBe(id);
    expect(board.undo.captureTimeout).toBe(500);
  });

  it("does not write again on release when the pointer has not moved since its last write, so a later remote move stands", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 250, y: 150 }));
    act(() => void vi.advanceTimersByTime(100)); // my last position is written
    expect(shapeOf(id).x).toBe(200);
    // a peer moves the shape while I hold still
    act(() => void board.doc.transact(() => (board.shapes.get(id) as Y.Map<unknown>).set("x", 400), "remote"));
    act(() => result.current.handlers.onPointerUp({ x: 250, y: 150 }));
    act(() => void vi.advanceTimersByTime(100));
    expect(shapeOf(id).x).toBe(400);
  });

  it("still writes the release point when the pointer moved on the way up", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 250, y: 150 }));
    act(() => result.current.handlers.onPointerUp({ x: 260, y: 150 }));
    expect(shapeOf(id).x).toBe(210);
  });

  it("starts the drag only after 3 board units of movement", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 152, y: 151 }));
    expect(localState().dragging).toBeUndefined();
    expect(shapeOf(id).x).toBe(100);
    act(() => result.current.handlers.onPointerMove({ x: 153, y: 150 }));
    expect(localState().dragging).toMatchObject({ ids: [id] });
    expect(shapeOf(id).x).toBe(103);
  });

  it("writes only w for an east-edge resize, and keeps a remote move made meanwhile", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerUp({ x: 150, y: 150 }));
    const keys: string[][] = [];
    (board.shapes.get(id) as Y.Map<unknown>).observe((e) => {
      if (e.transaction.origin === board.origin) keys.push([...e.keysChanged].sort());
    });
    act(() => result.current.handlers.onPointerDown({ x: 300, y: 150 }, "e"));
    act(() => result.current.handlers.onPointerMove({ x: 340, y: 150 }));
    act(
      () =>
        void board.doc.transact(() => {
          const shape = board.shapes.get(id) as Y.Map<unknown>;
          shape.set("x", 500);
          shape.set("y", 600);
        }, "remote"),
    );
    act(() => void vi.advanceTimersByTime(40));
    act(() => result.current.handlers.onPointerMove({ x: 380, y: 150 }));
    act(() => result.current.handlers.onPointerUp({ x: 380, y: 150 }));
    expect(keys).toEqual([["w"], ["w"]]);
    expect(shapeOf(id)).toMatchObject({ x: 500, y: 600, w: 280, h: 100 });
  });

  it("writes only the moved axis, and still undoes it when the pointer returns to the start", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 250, y: 150 }));
    expect(shapeOf(id)).toMatchObject({ x: 200, y: 100 });
    act(() => void vi.advanceTimersByTime(40));
    act(() => result.current.handlers.onPointerMove({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerUp({ x: 150, y: 150 }));
    expect(shapeOf(id)).toMatchObject({ x: 100, y: 100 });
  });

  it("does not select or move with a drawing tool", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.setTool("rect"));
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    // Not selected or moved while the tool is held; a click places a new rectangle on top instead (and selects it).
    expect(result.current.selectedId).toBeNull();
    act(() => result.current.handlers.onPointerUp({ x: 150, y: 150 }));
    expect(result.current.selectedId).not.toBe(id);
    expect(shapeOf(id).x).toBe(100);
  });
});

describe("useBoard conflicts and history", () => {
  const rect = (over: Partial<Parameters<typeof addShape>[1]> = {}) =>
    addShape(board, { type: "rect", x: 100, y: 100, w: 200, h: 100, color: "#112233", ...over });
  const shapeOf = (id: string) => readShapes(board).find((s) => s.id === id)!;
  const localState = () => awareness.getLocalState() as Record<string, unknown>;
  /** A second replica of the same board; `fromThem` brings its changes here as a remote update. */
  const replica = () => {
    const theirs = createBoard(new Y.Doc());
    Y.applyUpdate(theirs.doc, Y.encodeStateAsUpdate(board.doc), "remote");
    const fromThem = () => act(() => Y.applyUpdate(board.doc, Y.encodeStateAsUpdate(theirs.doc), "remote"));
    return { theirs, fromThem };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(3_000_000);
  });

  it("shows a deleted notice and ends the gesture when someone deletes the shape I am dragging", () => {
    const id = rect();
    const { theirs, fromThem } = replica();
    const { result } = setup();
    const before = board.undo.captureTimeout;
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 170, y: 150 }));
    expect(localState().dragging).toMatchObject({ ids: [id] });
    expect(board.undo.captureTimeout).toBe(Infinity);
    act(() => void deleteShape(theirs, id));
    fromThem();
    expect(result.current.notices).toMatchObject([{ kind: "deleted", copies: [{ type: "rect", x: 120 }] }]);
    expect(localState().dragging).toBeNull();
    expect(board.undo.captureTimeout).toBe(before);
    act(() => result.current.handlers.onPointerMove({ x: 300, y: 300 }));
    expect(localState().dragging).toBeNull(); // the gesture is over, nothing keeps publishing a dead id
    act(() => result.current.handlers.onPointerUp({ x: 300, y: 300 }));
    expect(result.current.notices).toHaveLength(1);
    expect(readShapes(board)).toHaveLength(0);
  });

  it("shows a deleted notice when someone deletes the shape I have selected, and Restore selects the new one", () => {
    const id = rect();
    const { theirs, fromThem } = replica();
    const { result } = setup();
    act(() => result.current.select(id));
    act(() => void deleteShape(theirs, id));
    fromThem();
    expect(result.current.selectedId).toBeNull();
    expect(result.current.notices).toHaveLength(1);
    act(() => result.current.restoreNotice(result.current.notices[0]!.id));
    const [restored] = readShapes(board);
    expect(restored).toMatchObject({ type: "rect", x: 100, y: 100, w: 200, h: 100, color: "#112233" });
    expect(restored!.id).not.toBe(id);
    expect(result.current.selectedId).toBe(restored!.id);
    expect(localState().selection).toEqual({ ids: [restored!.id] });
    expect(result.current.notices).toEqual([]);
  });

  it("shows a deleted notice for a note I am editing, and for one I edited a moment ago", () => {
    const id = addShape(board, { type: "note", x: 0, y: 0, w: 240, h: 140, color: "#ca8a04", text: "Plan" });
    const { theirs, fromThem } = replica();
    const { result } = setup();
    act(() => result.current.setTool("note"));
    act(() => result.current.handlers.onPointerUp({ x: 10, y: 10 })); // opens the existing note for editing
    expect(result.current.editingNoteId).toBe(id);
    act(() => result.current.setNoteText(id, "Plan B"));
    act(() => result.current.stopEditing());
    act(() => void vi.advanceTimersByTime(1_500));
    act(() => void deleteShape(theirs, id));
    fromThem();
    expect(result.current.notices).toMatchObject([{ kind: "deleted", copies: [{ type: "note", text: "Plan B" }] }]);
  });

  it("shows nothing when someone deletes a shape I never touched", () => {
    const id = rect();
    const { theirs, fromThem } = replica();
    const { result } = setup();
    act(() => void deleteShape(theirs, id));
    fromThem();
    expect(result.current.notices).toEqual([]);
  });

  it("shows exactly one moved notice naming the peer when another drag won the position", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 170, y: 150 }));
    awareness
      .getStates()
      .set(9, { user: { name: "Ben", color: "#0044aa" }, dragging: { ids: [id], at: Date.now() } } as never);
    act(() => awareness.emit("change", [{ added: [9], updated: [], removed: [] }, "test"]));
    act(() => result.current.handlers.onPointerUp({ x: 250, y: 200 }));
    expect(shapeOf(id)).toMatchObject({ x: 200, y: 150 });
    const { theirs, fromThem } = replica(); // sees my drag, then writes after it
    updateShape(theirs, id, { x: 640, y: 480 }); // Ben's write lands after mine
    fromThem();
    act(() => void vi.advanceTimersByTime(499));
    expect(result.current.notices).toEqual([]);
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current.notices).toMatchObject([
      { kind: "moved", message: "Ben moved that shape at the same time; the board kept their position" },
    ]);
    act(() => void vi.advanceTimersByTime(5_000));
    expect(result.current.notices).toHaveLength(1);
  });

  it("shows no moved notice when my drag's position stood, or for a click", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 170, y: 150 }));
    act(() => result.current.handlers.onPointerUp({ x: 250, y: 200 }));
    act(() => result.current.handlers.onPointerDown({ x: 250, y: 200 }));
    act(() => result.current.handlers.onPointerUp({ x: 250, y: 200 }));
    act(() => void vi.advanceTimersByTime(2_000));
    expect(shapeOf(id)).toMatchObject({ x: 200, y: 150 });
    expect(result.current.notices).toEqual([]);
  });

  /** Drags the rectangle from (150,150) to (250,200), so it ends at x 200, y 150. */
  const dragAway = (result: ReturnType<typeof setup>["result"]) => {
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 170, y: 150 }));
    act(() => result.current.handlers.onPointerUp({ x: 250, y: 200 }));
  };

  it("does not blame anyone when my own arrow-key nudge moved the shape after the drag", () => {
    const id = rect();
    const { result } = setup();
    dragAway(result);
    act(() => void press(result, "ArrowRight", false));
    expect(shapeOf(id).x).toBe(201);
    act(() => void vi.advanceTimersByTime(2_000));
    expect(result.current.notices).toEqual([]);
  });

  it("does not blame anyone when I undo the drag within 500 ms", () => {
    const id = rect();
    const { result } = setup();
    dragAway(result);
    act(() => result.current.history.undo());
    expect(shapeOf(id).x).toBe(100);
    act(() => void vi.advanceTimersByTime(2_000));
    expect(result.current.notices).toEqual([]);
  });

  it("does not blame anyone when I drag the same shape again within 500 ms", () => {
    const id = rect();
    const { result } = setup();
    dragAway(result);
    act(() => void vi.advanceTimersByTime(200));
    act(() => result.current.handlers.onPointerDown({ x: 250, y: 200 }));
    act(() => result.current.handlers.onPointerMove({ x: 270, y: 200 }));
    act(() => result.current.handlers.onPointerUp({ x: 350, y: 250 }));
    act(() => void vi.advanceTimersByTime(2_000));
    expect(shapeOf(id).x).toBe(300);
    expect(result.current.notices).toEqual([]);
  });

  it("ignores undo and redo while a drag is in progress", () => {
    const id = rect();
    const { result } = setup();
    act(() => void updateShape(board, id, { color: "#445566" }));
    board.undo.stopCapturing();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 170, y: 150 }));
    act(() => result.current.history.undo());
    expect(shapeOf(id)).toMatchObject({ x: 120, color: "#445566" });
    act(() => result.current.handlers.onPointerUp({ x: 250, y: 200 }));
    act(() => result.current.history.undo());
    expect(shapeOf(id)).toMatchObject({ x: 100, color: "#445566" });
  });

  it("clears the moved timer on unmount", () => {
    rect();
    const { result, unmount } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 170, y: 150 }));
    act(() => result.current.handlers.onPointerUp({ x: 250, y: 200 }));
    unmount();
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1); // the Awareness interval
  });

  it("tracks whether there is anything to undo or redo from the undo manager's events", () => {
    const { result } = setup();
    expect(result.current.history).toMatchObject({ canUndo: false, canRedo: false });
    act(() => result.current.setTool("rect"));
    act(() => result.current.handlers.onPointerDown({ x: 10, y: 10 }));
    act(() => result.current.handlers.onPointerUp({ x: 100, y: 100 }));
    expect(result.current.history).toMatchObject({ canUndo: true, canRedo: false });
    act(() => result.current.history.undo());
    expect(readShapes(board)).toHaveLength(0);
    expect(result.current.history).toMatchObject({ canUndo: false, canRedo: true });
    act(() => result.current.history.redo());
    expect(readShapes(board)).toHaveLength(1);
    expect(result.current.history).toMatchObject({ canUndo: true, canRedo: false });
    act(() => board.undo.clear());
    expect(result.current.history).toMatchObject({ canUndo: false, canRedo: false });
  });

  it("undoes only my own changes: another user's survives, and my earlier delete and move still undo", () => {
    const mineA = rect({ x: 10 });
    const mineB = rect({ x: 500 });
    board.undo.clear();
    const { theirs, fromThem } = replica();
    const { result } = setup();
    act(() => void updateShape(board, mineA, { x: 50 }));
    board.undo.stopCapturing();
    act(() => void deleteShape(board, mineB));
    board.undo.stopCapturing();
    const theirShape = addShape(theirs, { type: "ellipse", x: 1, y: 1, w: 5, h: 5, color: "#445566" });
    fromThem();
    expect(result.current.shapes).toHaveLength(2);
    act(() => result.current.history.undo()); // my delete comes back; their ellipse stays
    expect(
      readShapes(board)
        .map((s) => s.id)
        .sort(),
    ).toEqual([mineA, mineB, theirShape].sort());
    act(() => result.current.history.undo()); // my move is reverted
    expect(shapeOf(mineA).x).toBe(10);
    expect(shapeOf(theirShape)).toBeDefined();
    expect(result.current.history.canUndo).toBe(false);
  });

  it("deselects a shape that undo removed", () => {
    const { result } = setup();
    act(() => result.current.setTool("rect"));
    act(() => result.current.handlers.onPointerDown({ x: 10, y: 10 }));
    act(() => result.current.handlers.onPointerUp({ x: 100, y: 100 }));
    act(() => result.current.setTool("select"));
    act(() => result.current.select(readShapes(board)[0]!.id));
    act(() => result.current.history.undo());
    expect(result.current.selectedId).toBeNull();
    expect(localState().selection).toBeNull();
  });

  it("undoes a whole split stroke in one step", () => {
    const { result } = setup();
    act(() => result.current.setTool("pen"));
    act(() => result.current.handlers.onPointerDown({ x: 0, y: 0 }));
    for (let i = 1; i < BOARD_LIMITS.maxPoints + 500; i++) {
      act(() => result.current.handlers.onPointerMove({ x: i % 1500, y: 10 + (i % 7) }));
    }
    act(() => result.current.handlers.onPointerUp({ x: 1, y: 1 }));
    expect(readShapes(board).length).toBeGreaterThan(1);
    act(() => result.current.history.undo());
    expect(readShapes(board)).toHaveLength(0);
    expect(result.current.history.canUndo).toBe(false);
  });
});

describe("useBoard shortcuts, redo, duplicate, copy and paste", () => {
  const rect = (over: Partial<Parameters<typeof addShape>[1]> = {}) =>
    addShape(board, { type: "rect", x: 100, y: 100, w: 200, h: 100, color: "#112233", ...over });
  const shapeOf = (id: string) => readShapes(board).find((s) => s.id === id)!;
  const mod = { metaKey: true };
  const replica = () => {
    const theirs = createBoard(new Y.Doc());
    Y.applyUpdate(theirs.doc, Y.encodeStateAsUpdate(board.doc), "remote");
    const fromThem = () => act(() => Y.applyUpdate(board.doc, Y.encodeStateAsUpdate(theirs.doc), "remote"));
    const toThem = () => Y.applyUpdate(theirs.doc, Y.encodeStateAsUpdate(board.doc), "remote");
    return { theirs, fromThem, toThem };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(4_000_000);
  });

  it("picks a tool from its key and returns to select on Escape, even with nothing selected", () => {
    const { result } = setup();
    act(() => void press(result, "r"));
    expect(result.current.tool).toBe("rect");
    act(() => void press(result, "P"));
    expect(result.current.tool).toBe("pen");
    let used = false;
    act(() => void (used = press(result, "Escape")));
    expect(used).toBe(true);
    expect(result.current.tool).toBe("select");
    act(() => void (used = press(result, "Escape")));
    expect(used).toBe(false);
  });

  it("redoes my own undone change through redo(), and the buttons' history agrees", () => {
    const id = rect();
    const { result } = setup();
    board.undo.stopCapturing();
    act(() => void updateShape(board, id, { x: 300 }));
    act(() => result.current.history.undo());
    expect(shapeOf(id).x).toBe(100);
    act(() => result.current.redo());
    expect(shapeOf(id).x).toBe(300);
    expect(result.current.history).toMatchObject({ canUndo: true, canRedo: false });
  });

  it("redo never re-applies someone else's change and never resurrects a shape they deleted", () => {
    const mine = rect();
    const other = rect({ x: 600 });
    board.undo.clear();
    const { theirs, fromThem, toThem } = replica();
    const { result } = setup();
    act(() => void updateShape(board, mine, { x: 300 }));
    board.undo.stopCapturing();
    act(() => void result.current.history.undo());
    toThem();
    updateShape(theirs, other, { x: 700 }); // their move, never part of my history
    deleteShape(theirs, mine); // and they delete the shape I just undid a move on
    fromThem();
    act(() => void result.current.history.redo());
    expect(readShapes(board).map((s) => s.id)).toEqual([other]);
    expect(shapeOf(other).x).toBe(700);
  });

  it("duplicates the selection offset, on top, with a new id, selects the copy and undoes in one step", () => {
    const id = rect();
    const { result } = setup();
    board.undo.stopCapturing();
    act(() => result.current.select(id));
    act(() => void press(result, "d", false, mod));
    const shapes = readShapes(board);
    expect(shapes).toHaveLength(2);
    const copy = shapes[1]!;
    expect(copy.id).not.toBe(id);
    expect(copy).toMatchObject({ x: 120, y: 120, w: 200, h: 100, color: "#112233", z: shapeOf(id).z + 1 });
    expect(result.current.selectedId).toBe(copy.id);
    act(() => result.current.history.undo());
    expect(readShapes(board)).toHaveLength(1);
  });

  it("duplicates nothing when nothing is selected", () => {
    rect();
    const { result } = setup();
    expect(press(result, "d", false, mod)).toBe(false);
    expect(readShapes(board)).toHaveLength(1);
  });

  it("copies a pen stroke and a note and pastes them as new data at the pointer", () => {
    const pen = addShape(board, {
      type: "pen",
      x: 100,
      y: 100,
      w: 40,
      h: 40,
      color: "#000000",
      points: [0, 0, 40, 40],
    });
    const sticky = addShape(board, { type: "note", x: 200, y: 100, w: 240, h: 140, color: "#aa3300", text: "Hi" });
    board.undo.clear();
    const { result } = setup();
    act(() => result.current.handlers.onPointerMove({ x: 1000, y: 500 }));
    act(() => void result.current.copy([pen, sticky]));
    act(() => void press(result, "v", false, mod));
    const all = readShapes(board);
    expect(all).toHaveLength(4);
    const [penCopy, noteCopy] = all.slice(2) as [Shape, Shape];
    // the top-left of the copied group lands on the pointer
    expect([penCopy.x, penCopy.y]).toEqual([1000, 500]);
    expect([noteCopy.x, noteCopy.y]).toEqual([1100, 500]);
    expect(penCopy.points).toEqual([0, 0, 40, 40]);
    expect(noteCopy.text).toBe("Hi");
    expect(new Set(all.map((s) => s.id)).size).toBe(4);
    expect(all.map((s) => s.z)).toEqual([1, 2, 3, 4]);
    // a paste of several shapes selects every copy, so the next drag or Delete acts on the whole pasted group
    expect(result.current.selectedIds).toEqual([penCopy.id, noteCopy.id]);
    // the copy is its own data
    board.undo.stopCapturing();
    act(() => result.current.setNoteText(noteCopy.id, "Changed"));
    expect(shapeOf(sticky).text).toBe("Hi");
    act(() => result.current.history.undo()); // the text edit
    act(() => result.current.history.undo()); // the whole paste
    expect(readShapes(board)).toHaveLength(2);
  });

  it("pastes the same copy again at the same pointer a little further along, so copies do not hide each other", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.handlers.onPointerMove({ x: 50, y: 60 }));
    act(() => void result.current.copy([id]));
    act(() => void press(result, "v", false, mod));
    act(() => void press(result, "v", false, mod));
    const [, first, second] = readShapes(board);
    expect([first!.x, first!.y]).toEqual([50, 60]);
    expect([second!.x, second!.y]).toEqual([70, 80]);
  });

  it("pastes beside the original when the pointer has never been on the board, and nothing when the clipboard is empty", () => {
    const id = rect();
    const { result } = setup();
    expect(press(result, "v", false, mod)).toBe(false);
    act(() => void result.current.copy([id]));
    act(() => void press(result, "v", false, mod));
    expect(readShapes(board)[1]).toMatchObject({ x: 120, y: 120 });
  });

  it("copy keeps working after the original is deleted", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.select(id));
    expect(press(result, "c", false, mod)).toBe(true);
    act(() => void press(result, "Delete"));
    expect(readShapes(board)).toHaveLength(0);
    act(() => void press(result, "v", false, mod));
    expect(readShapes(board)).toHaveLength(1);
  });

  it("makes a burst of nudges one undo step, apart from an edit before a pause, and writes only x and y", () => {
    const id = rect();
    const { result } = setup();
    board.undo.stopCapturing();
    act(() => void updateShape(board, id, { color: "#445566" }));
    board.undo.stopCapturing(); // a pause (Yjs reads the real clock, which fake timers do not move)
    act(() => result.current.select(id));
    for (let i = 0; i < 5; i++) {
      act(() => void press(result, "ArrowRight"));
      act(() => void vi.advanceTimersByTime(30));
    }
    act(() => void press(result, "ArrowDown", true));
    expect(shapeOf(id)).toMatchObject({ x: 105, y: 110, color: "#445566" });
    act(() => result.current.history.undo());
    expect(shapeOf(id)).toMatchObject({ x: 100, y: 100, color: "#445566" });
    act(() => result.current.history.undo());
    expect(shapeOf(id).color).toBe("#112233");
  });

  it("makes a nudge after a pause a new undo step", () => {
    const id = rect();
    const { result } = setup();
    board.undo.stopCapturing();
    act(() => result.current.select(id));
    act(() => void press(result, "ArrowRight"));
    board.undo.stopCapturing();
    act(() => void press(result, "ArrowRight"));
    act(() => result.current.history.undo());
    expect(shapeOf(id).x).toBe(101);
  });

  it("a nudge keeps a remote recolour made between two nudges", () => {
    const id = rect();
    const { theirs, fromThem, toThem } = replica();
    const { result } = setup();
    act(() => result.current.select(id));
    act(() => void press(result, "ArrowRight"));
    toThem();
    updateShape(theirs, id, { color: "#abcdef" });
    fromThem();
    act(() => void press(result, "ArrowRight"));
    expect(shapeOf(id)).toMatchObject({ x: 102, color: "#abcdef" });
  });

  it("Tab and Shift+Tab walk the selection through the shapes in z order, and release focus past the ends", () => {
    const a = rect();
    const b = rect({ x: 400 });
    const c = rect({ x: 700 });
    const { result } = setup();
    let used = false;
    act(() => void (used = press(result, "Tab", true))); // nothing selected: Shift+Tab leaves
    expect(used).toBe(false);
    act(() => void (used = press(result, "Tab")));
    expect(used).toBe(true);
    expect(result.current.selectedId).toBe(a);
    act(() => void press(result, "Tab"));
    act(() => void press(result, "Tab"));
    expect(result.current.selectedId).toBe(c);
    act(() => void press(result, "Tab", true));
    expect(result.current.selectedId).toBe(b);
    act(() => void press(result, "Tab"));
    act(() => void (used = press(result, "Tab")));
    expect(used).toBe(false);
    expect(result.current.selectedId).toBe(c); // kept: the shape actions below the board stay reachable
    act(() => void (used = press(result, "Escape")));
    expect(result.current.selectedId).toBeNull();
  });

  it("does not cycle the selection while a drawing tool is held", () => {
    rect();
    const { result } = setup();
    act(() => result.current.setTool("rect"));
    expect(press(result, "Tab")).toBe(false);
    expect(result.current.selectedId).toBeNull();
  });

  it("starts a drag after 3 screen pixels, which is fewer world units when zoomed in and more when zoomed out", () => {
    const id = rect();
    const zoomedIn = setup(4);
    act(() => zoomedIn.result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => zoomedIn.result.current.handlers.onPointerMove({ x: 150.7, y: 150 })); // 2.8 px
    expect(shapeOf(id).x).toBe(100);
    act(() => zoomedIn.result.current.handlers.onPointerMove({ x: 150.8, y: 150 })); // 3.2 px
    expect(shapeOf(id).x).toBeCloseTo(100.8);
    act(() => zoomedIn.result.current.handlers.onPointerUp({ x: 150.8, y: 150 }));
    zoomedIn.unmount();

    const zoomedOut = setup(0.25);
    act(() => zoomedOut.result.current.handlers.onPointerDown({ x: 150, y: 150 }));
    act(() => zoomedOut.result.current.handlers.onPointerMove({ x: 160, y: 150 })); // 10 world units = 2.5 px
    expect(shapeOf(id).x).toBeCloseTo(100.8);
    act(() => zoomedOut.result.current.handlers.onPointerMove({ x: 162, y: 150 })); // 12 world units = 3 px
    expect(shapeOf(id).x).toBeCloseTo(112.8);
  });

  it("draws a shape only when the drag is 3 screen pixels, not 3 world units, at the current zoom", () => {
    const zoomedOut = setup(0.25);
    // A drag under 3 screen pixels is a click, which places the default size; 3 pixels or more draws the dragged size.
    // The tool returns to Select after each shape, so it is picked again before each press.
    const widths = () => readShapes(board).map((x) => x.w);
    act(() => zoomedOut.result.current.setTool("rect"));
    act(() => zoomedOut.result.current.handlers.onPointerDown({ x: 0, y: 0 }));
    act(() => zoomedOut.result.current.handlers.onPointerUp({ x: 10, y: 0 })); // 10 units = 2.5 px: a click
    expect(widths()).toEqual([160 / 0.25]);
    act(() => zoomedOut.result.current.setTool("rect"));
    act(() => zoomedOut.result.current.handlers.onPointerDown({ x: 0, y: 0 }));
    act(() => zoomedOut.result.current.handlers.onPointerUp({ x: 12, y: 0 }));
    expect(widths()).toEqual([160 / 0.25, 12]);
    zoomedOut.unmount();

    const zoomedIn = setup(4);
    act(() => zoomedIn.result.current.setTool("rect"));
    act(() => zoomedIn.result.current.handlers.onPointerDown({ x: 0, y: 0 }));
    act(() => zoomedIn.result.current.handlers.onPointerUp({ x: 0.7, y: 0 })); // 2.8 px: a click
    expect(widths()).toEqual([160 / 0.25, 12, 160 / 4]);
    act(() => zoomedIn.result.current.setTool("rect"));
    act(() => zoomedIn.result.current.handlers.onPointerDown({ x: 0, y: 0 }));
    act(() => zoomedIn.result.current.handlers.onPointerUp({ x: 0.8, y: 0 }));
    expect(widths()[3]).toBeCloseTo(0.8);
  });
});

describe("useBoard multi-select", () => {
  const rect = (over: Partial<Parameters<typeof addShape>[1]> = {}) =>
    addShape(board, { type: "rect", x: 100, y: 100, w: 100, h: 100, color: "#112233", ...over });
  const shapeOf = (id: string) => readShapes(board).find((s) => s.id === id);
  const localState = () => awareness.getLocalState() as Record<string, unknown>;
  const cmd = { metaKey: true };
  /** A second replica of the same board, in step with this one; `fromThem` brings its changes here. */
  const replica = () => {
    const theirs = createBoard(new Y.Doc());
    Y.applyUpdate(theirs.doc, Y.encodeStateAsUpdate(board.doc), "remote");
    const fromThem = () => act(() => Y.applyUpdate(board.doc, Y.encodeStateAsUpdate(theirs.doc), "remote"));
    const toThem = () => Y.applyUpdate(theirs.doc, Y.encodeStateAsUpdate(board.doc), "remote");
    return { theirs, fromThem, toThem };
  };
  const click = (result: { current: ReturnType<typeof useBoard> }, p: { x: number; y: number }, shift = false) => {
    act(() => result.current.handlers.onPointerDown(p, undefined, { shiftKey: shift }));
    act(() => result.current.handlers.onPointerUp(p));
  };
  const dragFrom = (
    result: { current: ReturnType<typeof useBoard> },
    from: { x: number; y: number },
    to: { x: number; y: number },
    shift = false,
  ) => {
    act(() => result.current.handlers.onPointerDown(from, undefined, { shiftKey: shift }));
    act(() => result.current.handlers.onPointerMove(to));
    act(() => result.current.handlers.onPointerUp(to));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(4_000_000);
  });

  it("Shift-click adds and removes shapes; a plain click on one shape of the set selects it alone", () => {
    const a = rect();
    const b = rect({ x: 300 });
    const { result } = setup();
    click(result, { x: 150, y: 150 });
    click(result, { x: 350, y: 150 }, true);
    expect(result.current.selectedIds).toEqual([a, b]);
    expect(result.current.selectedId).toBeNull();
    expect(localState().selection).toEqual({ ids: [a, b] });
    click(result, { x: 150, y: 150 }, true);
    expect(result.current.selectedIds).toEqual([b]);
    click(result, { x: 150, y: 150 }, true);
    click(result, { x: 350, y: 150 });
    expect(result.current.selectedIds).toEqual([b]);
    click(result, { x: 900, y: 900 }, true); // Shift on empty space keeps the selection
    expect(result.current.selectedIds).toEqual([b]);
  });

  it("selects every shape a marquee on empty space touches, whichever way it is dragged, and shows it while dragging", () => {
    const a = rect({ x: 0, y: 0 });
    const b = rect({ x: 300, y: 0 });
    const far = rect({ x: 2000, y: 2000 });
    const { result } = setup();
    act(() => result.current.handlers.onPointerDown({ x: 350, y: 150 }));
    act(() => result.current.handlers.onPointerUp({ x: 350, y: 150 }));
    expect(result.current.selectedIds).toEqual([]); // 350,150 is empty space
    act(() => result.current.handlers.onPointerDown({ x: 350, y: 150 }));
    act(() => result.current.handlers.onPointerMove({ x: 50, y: 50 }));
    expect(result.current.marquee).toEqual({ x: 50, y: 50, w: 300, h: 100 });
    expect(readShapes(board).map((s) => s.x)).toEqual([0, 300, 2000]); // a marquee never moves anything
    act(() => result.current.handlers.onPointerUp({ x: 50, y: 50 }));
    expect(result.current.marquee).toBeNull();
    expect(result.current.selectedIds).toEqual([a, b]);
    expect(localState().dragging).toBeUndefined();
    dragFrom(result, { x: 1900, y: 1900 }, { x: 2050, y: 2050 }, true); // Shift adds
    expect(result.current.selectedIds).toEqual([a, b, far]);
    dragFrom(result, { x: 1000, y: 1000 }, { x: 1100, y: 1100 }); // a marquee over nothing clears
    expect(result.current.selectedIds).toEqual([]);
  });

  it("counts a marquee's 3-pixel threshold on screen at any zoom", () => {
    rect({ x: 0, y: 0 });
    const shown = (zoom: number) => {
      const { result, unmount } = setup(zoom);
      act(() => result.current.handlers.onPointerDown({ x: 500, y: 500 }));
      act(() => result.current.handlers.onPointerMove({ x: 500.5, y: 500.5 }));
      const marquee = result.current.marquee;
      unmount();
      return marquee;
    };
    expect(shown(8)).toEqual({ x: 500, y: 500, w: 0.5, h: 0.5 }); // 4 screen pixels at zoom 8: a marquee
    expect(shown(1)).toBeNull(); // half a pixel at zoom 1: still a click
  });

  it("Cmd+A selects every shape, at most the 50 topmost", () => {
    const ids = Array.from({ length: 60 }, (_, i) => rect({ x: i * 10 }));
    const { result } = setup();
    act(() => result.current.setTool("rect"));
    act(() => void press(result, "a", false, cmd));
    expect(result.current.tool).toBe("select");
    expect(result.current.selectedIds).toEqual(ids.slice(10));
    expect((localState().selection as { ids: string[] }).ids).toHaveLength(50);
  });

  it("moves the whole selection in one transaction per write and one undo step, writing only x and y", () => {
    const a = rect({ x: 0, y: 0 });
    const b = rect({ x: 300, y: 0 });
    const other = rect({ x: 600, y: 0 });
    board.undo.clear();
    const { result } = setup();
    act(() => result.current.select([a, b]));
    let transactions = 0;
    const count = () => transactions++;
    board.doc.on("afterTransaction", count);
    act(() => result.current.handlers.onPointerDown({ x: 50, y: 50 }));
    act(() => result.current.handlers.onPointerMove({ x: 60, y: 70 }));
    expect(transactions).toBe(1); // both shapes in one write
    expect(localState().dragging).toEqual({ ids: [a, b], at: 4_000_000 });
    act(() => void vi.advanceTimersByTime(40));
    act(() => result.current.handlers.onPointerMove({ x: 150, y: 250 }));
    act(() => result.current.handlers.onPointerUp({ x: 150, y: 250 }));
    board.doc.off("afterTransaction", count);
    expect(transactions).toBe(2);
    expect(result.current.selectedIds).toEqual([a, b]); // a drag of the set keeps the set
    expect([shapeOf(a), shapeOf(b), shapeOf(other)].map((s) => [s!.x, s!.y])).toEqual([
      [100, 200],
      [400, 200],
      [600, 0],
    ]);
    expect(localState().dragging).toBeNull();
    act(() => result.current.history.undo());
    expect([shapeOf(a), shapeOf(b)].map((s) => [s!.x, s!.y])).toEqual([
      [0, 0],
      [300, 0],
    ]);
    expect(result.current.history.canUndo).toBe(false);
  });

  it("keeps a concurrent recolour of a member during a group move, and undo of the move keeps it too", () => {
    const a = rect({ x: 0, y: 0 });
    const b = rect({ x: 300, y: 0 });
    board.undo.clear();
    const { theirs, fromThem, toThem } = replica();
    const { result } = setup();
    act(() => result.current.select([a, b]));
    act(() => result.current.handlers.onPointerDown({ x: 50, y: 50 }));
    act(() => result.current.handlers.onPointerMove({ x: 150, y: 50 }));
    updateShape(theirs, b, { color: "#e14545" }); // they recolour b while my move is in flight, unseen
    act(() => void vi.advanceTimersByTime(40));
    act(() => result.current.handlers.onPointerMove({ x: 250, y: 50 }));
    act(() => result.current.handlers.onPointerUp({ x: 250, y: 50 }));
    fromThem();
    toThem();
    for (const replicaBoard of [board, theirs]) {
      const shapes = readShapes(replicaBoard);
      expect(shapes.map(({ x, color }) => ({ x, color }))).toEqual([
        { x: 200, color: "#112233" },
        { x: 500, color: "#e14545" },
      ]);
    }
    act(() => result.current.history.undo());
    expect(readShapes(board).map(({ x, color }) => ({ x, color }))).toEqual([
      { x: 0, color: "#112233" },
      { x: 300, color: "#e14545" },
    ]);
  });

  it("refuses the whole drag of a mixed selection when someone else holds any member, and names the holder", () => {
    const a = rect({ x: 0, y: 0 });
    const b = rect({ x: 300, y: 0 });
    const { result } = setup();
    act(() => result.current.select([a, b]));
    awareness
      .getStates()
      .set(9, { user: { name: "Grace", color: "#0044aa" }, dragging: { ids: [b], at: Date.now() } } as never);
    act(() => awareness.emit("change", [{ added: [9], updated: [], removed: [] }, "test"]));
    expect(result.current.locks).toEqual({ [b]: { name: "Grace" } });
    act(() => result.current.handlers.onPointerDown({ x: 50, y: 50 })); // on a, which is free
    act(() => result.current.handlers.onPointerMove({ x: 150, y: 150 }));
    act(() => result.current.handlers.onPointerUp({ x: 150, y: 150 }));
    expect([shapeOf(a)!.x, shapeOf(b)!.x]).toEqual([0, 300]); // not even the free shape moved
    expect(localState().dragging).toBeUndefined();
    expect(result.current.refusedBy).toBe("Grace");
    expect(result.current.selectedIds).toEqual([a, b]);
    act(() => result.current.handlers.onPointerDown({ x: 900, y: 900 }));
    expect(result.current.refusedBy).toBeNull(); // the next press clears the message
  });

  it("deletes, duplicates, copies, pastes and nudges the whole set, each one undo step", () => {
    const a = rect({ x: 0, y: 0 });
    const b = rect({ x: 300, y: 0 });
    board.undo.clear();
    const { result } = setup();
    act(() => result.current.select([a, b]));
    act(() => void press(result, "ArrowRight", true));
    act(() => void press(result, "ArrowDown", true));
    expect([shapeOf(a), shapeOf(b)].map((s) => [s!.x, s!.y])).toEqual([
      [10, 10],
      [310, 10],
    ]);
    act(() => result.current.history.undo()); // one nudge burst
    expect([shapeOf(a)!.x, shapeOf(b)!.x]).toEqual([0, 300]);

    board.undo.stopCapturing();
    act(() => void press(result, "d", false, cmd));
    expect(readShapes(board)).toHaveLength(4);
    expect(result.current.selectedIds).toHaveLength(2);
    expect(result.current.selectedIds).not.toContain(a);
    act(() => result.current.history.undo());
    expect(readShapes(board).map((s) => s.id)).toEqual([a, b]);

    act(() => result.current.select([a, b]));
    act(() => void press(result, "c", false, cmd));
    act(() => result.current.handlers.onPointerMove({ x: 1000, y: 1000 }));
    board.undo.stopCapturing();
    act(() => void press(result, "v", false, cmd));
    expect(readShapes(board).map((s) => [s.x, s.y])).toEqual([
      [0, 0],
      [300, 0],
      [1000, 1000],
      [1300, 1000],
    ]);
    act(() => result.current.history.undo());
    expect(readShapes(board)).toHaveLength(2);

    act(() => result.current.select([a, b]));
    board.undo.stopCapturing();
    act(() => void press(result, "Delete"));
    expect(readShapes(board)).toEqual([]);
    expect(result.current.selectedIds).toEqual([]);
    act(() => result.current.history.undo());
    expect(readShapes(board).map((s) => s.id)).toEqual([a, b]);
  });

  it("recolours and brings the whole set to front in one step each, keeping their order among themselves", () => {
    const a = rect({ x: 0, y: 0 });
    const b = rect({ x: 300, y: 0 });
    const top = rect({ x: 600, y: 0 });
    board.undo.clear();
    const { result } = setup();
    act(() => result.current.select([b, a]));
    act(() => result.current.actions.bringToFront());
    expect(readShapes(board).map((s) => s.id)).toEqual([top, a, b]);
    board.undo.stopCapturing();
    act(() => result.current.actions.setColor("#e14545"));
    expect(readShapes(board).map((s) => s.color)).toEqual(["#112233", "#e14545", "#e14545"]);
    act(() => result.current.history.undo());
    expect(readShapes(board).map((s) => s.color)).toEqual(["#112233", "#112233", "#112233"]);
  });

  it("gives one deleted notice when someone deletes several selected shapes, and Restore brings back and selects each", () => {
    const a = rect({ x: 0, y: 0 });
    const b = rect({ x: 300, y: 0, color: "#e14545" });
    const { theirs, fromThem } = replica();
    const { result } = setup();
    act(() => result.current.select([a, b]));
    theirs.doc.transact(() => [a, b].forEach((id) => deleteShape(theirs, id)), theirs.origin);
    fromThem();
    expect(result.current.selectedIds).toEqual([]);
    expect(result.current.notices).toHaveLength(1);
    expect(result.current.notices[0]).toMatchObject({
      kind: "deleted",
      message: "Someone deleted 2 shapes you were editing",
    });
    act(() => result.current.restoreNotice(result.current.notices[0]!.id));
    const restored = readShapes(board);
    expect(restored.map(({ x, color }) => ({ x, color }))).toEqual([
      { x: 0, color: "#112233" },
      { x: 300, color: "#e14545" },
    ]);
    expect(restored.map((s) => s.id)).not.toContain(a);
    expect(result.current.selectedIds).toEqual(restored.map((s) => s.id));
    expect(result.current.notices).toEqual([]);
  });

  it("keeps Tab cycling one shape at a time out of a multi-selection", () => {
    const a = rect({ x: 0, y: 0 });
    const b = rect({ x: 300, y: 0 });
    const { result } = setup();
    act(() => result.current.select([a, b]));
    act(() => void press(result, "Tab"));
    expect(result.current.selectedIds).toEqual([a]);
    act(() => void press(result, "Tab"));
    expect(result.current.selectedIds).toEqual([b]);
  });

  it("shows resize handles only for a single selection: a handle press with several selected does nothing", () => {
    const a = rect({ x: 0, y: 0 });
    const b = rect({ x: 300, y: 0 });
    const { result } = setup();
    act(() => result.current.select([a, b]));
    act(() => result.current.handlers.onPointerDown({ x: 100, y: 100 }, "se"));
    act(() => result.current.handlers.onPointerMove({ x: 300, y: 300 }));
    act(() => result.current.handlers.onPointerUp({ x: 300, y: 300 }));
    expect([shapeOf(a), shapeOf(b)].map((s) => [s!.w, s!.h])).toEqual([
      [100, 100],
      [100, 100],
    ]);
    expect(localState().dragging).toBeUndefined();
  });
});

describe("useBoard importShapes", () => {
  const imported = (n: number): Shape[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `import-${i}`,
      type: "rect",
      x: i * 10,
      y: 0,
      w: 5,
      h: 5,
      color: "#4277ee",
      z: i,
    }));

  it("adds the shapes under new ids, selects them and undoes in one step, even right after another edit", () => {
    const { result } = setup();
    act(() => void addShape(board, { type: "rect", x: 0, y: 0, w: 9, h: 9, color: me.color }));
    let added: number | "doc-full" = 0;
    act(() => void (added = result.current.importShapes(imported(3))));
    expect(added).toBe(3);
    const all = readShapes(board);
    expect(all).toHaveLength(4);
    expect(all.some((s) => s.id.startsWith("import-"))).toBe(false);
    expect(result.current.selectedIds).toHaveLength(3);
    act(() => result.current.history.undo());
    expect(readShapes(board)).toHaveLength(1); // only the import went; the earlier shape stayed
  });

  // Importing 4 999 shapes (measured, then written) takes about 2 s under v8 coverage on an idle machine, and several
  // times that while every package's tests share the CPU; the default 5 s timeout failed it on load alone.
  it(
    "never grows the board past maxShapes",
    () => {
      const { result } = setup();
      let added: number | "doc-full" = 0;
      act(() => void (added = result.current.importShapes(imported(BOARD_LIMITS.maxShapes - 1))));
      expect(added).toBe(BOARD_LIMITS.maxShapes - 1);
      act(() => void (added = result.current.importShapes(imported(5))));
      expect(added).toBe(1);
      expect(readShapes(board)).toHaveLength(BOARD_LIMITS.maxShapes);
    },
    FULL_BOARD_TIMEOUT_MS,
  );

  it("refuses, and writes nothing, an import the server would refuse as too large for the document", () => {
    const { result } = setup();
    board.doc.getText("filler").insert(0, "x".repeat(BOARD_LIMITS.maxDocBytes - 1000));
    const before = Y.encodeStateAsUpdate(board.doc).length;
    let added: ReturnType<typeof result.current.importShapes> = 0;
    act(() => void (added = result.current.importShapes(imported(50))));
    expect(added).toBe("doc-full");
    expect(readShapes(board)).toHaveLength(0);
    expect(Y.encodeStateAsUpdate(board.doc).length).toBe(before);
    expect(result.current.selectedIds).toEqual([]);
    expect(result.current.history.canUndo).toBe(false);
  });

  it("refuses an import whose one update would be larger than a server frame", () => {
    const { result } = setup();
    const pens: Shape[] = Array.from({ length: 150 }, () => ({
      ...imported(1)[0]!,
      type: "pen",
      points: Array.from({ length: BOARD_LIMITS.maxPoints }, (_, k) => k + 0.5),
    }));
    let added: ReturnType<typeof result.current.importShapes> = 0;
    act(() => void (added = result.current.importShapes(pens)));
    expect(added).toBe("doc-full");
    expect(readShapes(board)).toHaveLength(0);
  });
});
