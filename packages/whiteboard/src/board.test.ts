import { BOARD_LIMITS, type Shape } from "@realtime/protocol";
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  addShape,
  bringToFront,
  copyShapes,
  createBoard,
  deleteShape,
  observeShapes,
  measurePaste,
  pasteFits,
  pasteShapes,
  readShapes,
  restoreShape,
  setNoteText,
  splitStroke,
  updateShape,
  type Board,
} from "./board";

/**
 * Every conflict rule of the whiteboard, proven on two replicas that edit while disconnected and then exchange
 * updates, the same way `apps/doc-server/src/conflict.test.ts` proves the text merge.
 */

const rect: Omit<Shape, "id" | "z"> = { type: "rect", x: 10, y: 20, w: 30, h: 40, color: "#112233" };
const note: Omit<Shape, "id" | "z"> = { type: "note", x: 5, y: 6, w: 100, h: 80, color: "#ffee00", text: "Hello" };

/** Exchanges the missing updates in both directions, like two peers coming back online. */
const sync = (x: Board, y: Board) => {
  Y.applyUpdate(y.doc, Y.encodeStateAsUpdate(x.doc, Y.encodeStateVector(y.doc)));
  Y.applyUpdate(x.doc, Y.encodeStateAsUpdate(y.doc, Y.encodeStateVector(x.doc)));
};

/** Two users who share one seeded shape; the seed is not part of either user's undo history. */
function twoUsers(seed: Omit<Shape, "id" | "z"> = rect) {
  const a = createBoard(new Y.Doc());
  const b = createBoard(new Y.Doc());
  const id = addShape(a, seed);
  sync(a, b);
  a.undo.clear();
  return { a, b, id };
}

const shapeOf = (board: Board, id: string) => readShapes(board).find((s) => s.id === id);

describe("concurrent edits", () => {
  it("merges a move and a recolour of the same shape made concurrently", () => {
    const { a, b, id } = twoUsers();

    updateShape(a, id, { x: 500, y: 600 });
    updateShape(b, id, { color: "#abcdef" });
    sync(a, b);

    for (const board of [a, b]) {
      expect(shapeOf(board, id)).toMatchObject({ x: 500, y: 600, color: "#abcdef" });
    }
  });

  it("converges on one position when two users move the same shape", () => {
    const { a, b, id } = twoUsers();
    const seed = Y.encodeStateAsUpdate(a.doc);

    updateShape(a, id, { x: 111 });
    updateShape(b, id, { x: 222 });
    const fromA = Y.encodeStateAsUpdate(a.doc, Y.encodeStateVector(b.doc));
    const fromB = Y.encodeStateAsUpdate(b.doc, Y.encodeStateVector(a.doc));

    const aFirst = createBoard(new Y.Doc());
    const bFirst = createBoard(new Y.Doc());
    for (const update of [seed, fromA, fromB]) Y.applyUpdate(aFirst.doc, update);
    for (const update of [seed, fromB, fromA]) Y.applyUpdate(bFirst.doc, update);
    sync(a, b);

    const result = readShapes(a);
    expect([111, 222]).toContain(shapeOf(a, id)?.x);
    expect(readShapes(b)).toEqual(result);
    expect(readShapes(aFirst)).toEqual(result);
    expect(readShapes(bFirst)).toEqual(result);
  });

  it("delete wins over a concurrent edit", () => {
    const { a, b, id } = twoUsers();

    updateShape(a, id, { x: 70 }); // the deleter's last edit before deleting
    const copy = deleteShape(a, id);
    updateShape(b, id, { color: "#abcdef" }); // the editor, unaware of the delete
    sync(a, b);

    expect(readShapes(a)).toEqual([]);
    expect(readShapes(b)).toEqual([]);
    expect(copy).toMatchObject({ id, type: "rect", x: 70, color: "#112233" });
    expect(updateShape(b, id, { x: 1 })).toBe(false);
  });

  it("restore creates a new shape with a new id", () => {
    const { a, b, id } = twoUsers(note);
    const copy = shapeOf(b, id)!; // the editor's local copy, taken before the delete arrives

    deleteShape(a, id);
    sync(a, b);
    const restored = restoreShape(b, copy);
    sync(a, b);

    expect(restored).not.toBe(id);
    for (const board of [a, b]) {
      expect(readShapes(board)).toHaveLength(1);
      expect(shapeOf(board, restored)).toMatchObject({ type: "note", x: 5, y: 6, color: "#ffee00", text: "Hello" });
    }
    setNoteText(b, restored, "Hello again"); // the copied text is a live text object again
    sync(a, b);
    expect(shapeOf(a, restored)?.text).toBe("Hello again");
  });

  it("two shapes added at once with the same z keep the same order everywhere", () => {
    const { a, b } = twoUsers();

    const fromA = addShape(a, { type: "pen", x: 0, y: 0, w: 10, h: 10, color: "#000000", points: [0, 0, 5, 5] });
    const fromB = addShape(b, rect);
    expect(shapeOf(a, fromA)?.z).toBe(shapeOf(b, fromB)?.z); // both picked max + 1 while disconnected
    sync(a, b);

    const order = readShapes(a).map((s) => s.id);
    expect(readShapes(b).map((s) => s.id)).toEqual(order);
    expect(order.slice(1)).toEqual([fromA, fromB].sort()); // the tie is broken by id

    // two users bring different shapes to front at once: same z again, same order again
    bringToFront(a, order[0]!);
    bringToFront(b, order[1]!);
    sync(a, b);
    expect(readShapes(b).map((s) => s.id)).toEqual(readShapes(a).map((s) => s.id));
  });

  it("note text from two users merges", () => {
    const { a, b, id } = twoUsers(note);

    setNoteText(a, id, "Hello Ann");
    setNoteText(b, id, "Bob: Hello");
    sync(a, b);

    // only the changed parts are written, so the shared "Hello" survives once instead of being duplicated
    expect(shapeOf(a, id)?.text).toBe("Bob: Hello Ann");
    expect(shapeOf(b, id)?.text).toBe("Bob: Hello Ann");
  });

  it("a keystroke made on text the editor showed before a remote edit arrived keeps that remote edit", () => {
    const { a, b, id } = twoUsers(note);
    setNoteText(b, id, "Hello!");
    sync(a, b); // B's "!" reaches A while A's field still shows "Hello"

    // A types " Ann" at the end of what the field showed; the field sends its whole new value
    setNoteText(a, id, "Hello Ann", "Hello");
    sync(a, b);

    expect(shapeOf(a, id)?.text).toBe("Hello Ann!");
    expect(shapeOf(b, id)?.text).toBe("Hello Ann!");
  });

  /** B changes the note to `remote` and it reaches A while A's field still shows `shown`; A then makes `typed`. */
  const staleEdit = (shown: string, remote: string, typed: string) => {
    const { a, b, id } = twoUsers({ ...note, text: shown });
    setNoteText(b, id, remote);
    sync(a, b);
    setNoteText(a, id, typed, shown);
    sync(a, b);
    expect(shapeOf(b, id)?.text).toBe(shapeOf(a, id)?.text);
    return shapeOf(a, id)?.text;
  };

  it.each([
    ["a remote insert before the caret keeps a local insert in place", "Hello", "XHello", "Hello Ann", "XHello Ann"],
    [
      "a remote insert before the caret keeps a local delete on the right character",
      "Hello",
      "XHello",
      "Hell",
      "XHell",
    ],
    ["a remote delete before the caret keeps a local insert in place", "Hello", "ello", "Hello Ann", "ello Ann"],
    ["a remote edit after the caret leaves a local insert where it was", "Hello", "Hello!", "Hi Hello", "Hi Hello!"],
    ["a remote edit after the caret leaves a local delete where it was", "Hello", "Hello!", "ello", "ello!"],
  ])("%s", (_, shown, remote, typed, expected) => {
    expect(staleEdit(shown, remote, typed)).toBe(expected);
  });

  it("a local delete over text someone else replaced keeps their new text and loses nothing else", () => {
    // A deletes "lo W" while B's change of "o W" to "0-w" is in flight: A's "l" goes, B's "0-w" stays.
    expect(staleEdit("Hello World", "Hell0-world", "Helorld")).toBe("Hel0-world");
  });

  it("overlapping stale edits of every shape never throw and converge", () => {
    let seed = 7;
    // A 31-bit LCG; Math.imul keeps the product exact (a plain multiply passes 2 ** 53 and loses the low bits).
    const rand = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff), seed % n);
    const edit = (t: string) => {
      const at = rand(t.length + 1);
      return t.slice(0, at) + "xyz".slice(0, rand(4)) + t.slice(Math.min(t.length, at + rand(4)));
    };
    for (let i = 0; i < 300; i++) {
      const shown = "abcdefgh".slice(0, rand(9));
      expect(() => staleEdit(shown, edit(shown), edit(shown))).not.toThrow();
    }
  });

  it("disjoint stale edits of every shape keep both changes exactly", () => {
    let seed = 11;
    // The same 31-bit LCG, read from its high bits: its low bits alternate, which would always put the remote edit on
    // one side.
    const rand = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff), (seed >>> 16) % n);
    // Distinct lowercase letters, uppercase inserts: every change has exactly one reading as a single splice.
    type Splice = { at: number; removed: number; inserted: string };
    const splice = (t: string, s: Splice) => t.slice(0, s.at) + s.inserted + t.slice(s.at + s.removed);
    const shown = "abcdefghijkl";
    let checked = 0;
    for (let i = 0; i < 300; i++) {
      const first: Splice = { at: rand(6), removed: rand(3), inserted: "XYZ".slice(0, rand(4)) };
      const gap = first.at + first.removed + 1 + rand(3); // at least one untouched character in between
      const second: Splice = {
        at: gap,
        removed: rand(Math.max(1, shown.length - gap)),
        inserted: "UVW".slice(0, rand(4)),
      };
      if (second.at > shown.length || (!first.removed && !first.inserted) || (!second.removed && !second.inserted)) {
        continue;
      }
      // Half the time the remote edit comes first in the text, so the local one has to be shifted past it.
      const [remote, local] = rand(2) ? [first, second] : [second, first];
      const both = splice(splice(shown, second), first); // the later one first, so `first.at` stays valid
      expect(staleEdit(shown, splice(shown, remote), splice(shown, local)), `${i}`).toBe(both);
      checked++;
    }
    expect(checked).toBeGreaterThan(100);
  });

  it.each([
    ["missing (plain http)", undefined],
    [
      "throwing",
      () => {
        throw new Error("randomUUID unavailable");
      },
    ],
  ])("adds shapes when crypto.randomUUID is %s", (_name, randomUUID) => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto), randomUUID });
    try {
      const board = createBoard(new Y.Doc());
      const first = addShape(board, rect);
      const second = addShape(board, rect);
      expect(first).toMatch(/^[0-9a-f]{32}$/);
      expect(second).toMatch(/^[0-9a-f]{32}$/);
      expect(first).not.toBe(second);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("re-applying an update it already has changes nothing", () => {
    const { a, b, id } = twoUsers();
    updateShape(a, id, { x: 42 });
    const update = Y.encodeStateAsUpdate(a.doc);
    sync(a, b);
    const before = readShapes(b);

    Y.applyUpdate(b.doc, update);
    Y.applyUpdate(b.doc, update);

    expect(readShapes(b)).toEqual(before);
  });
});

describe("undo", () => {
  it("undo only reverts the local user's own change", () => {
    const { a, b, id } = twoUsers();

    updateShape(a, id, { x: 300 });
    updateShape(b, id, { color: "#abcdef" });
    sync(a, b);
    a.undo.undo();
    sync(a, b);

    for (const board of [a, b]) {
      expect(shapeOf(board, id)).toMatchObject({ x: 10, color: "#abcdef" });
    }
  });

  it("undo does not resurrect a shape someone else deleted and does not revert their edit", () => {
    // someone else's delete: A moved the shape, B deleted it, A undoes the move
    const deleted = twoUsers();
    updateShape(deleted.a, deleted.id, { x: 300 });
    sync(deleted.a, deleted.b);
    deleteShape(deleted.b, deleted.id);
    sync(deleted.a, deleted.b);
    deleted.a.undo.undo();
    sync(deleted.a, deleted.b);
    expect(readShapes(deleted.a)).toEqual([]);
    expect(readShapes(deleted.b)).toEqual([]);

    // someone else's edit: A moved the shape, then B moved it again, A undoes
    const edited = twoUsers();
    updateShape(edited.a, edited.id, { x: 300 });
    sync(edited.a, edited.b);
    updateShape(edited.b, edited.id, { x: 400 });
    sync(edited.a, edited.b);
    edited.a.undo.undo();
    sync(edited.a, edited.b);
    expect(shapeOf(edited.a, edited.id)?.x).toBe(400);
    expect(shapeOf(edited.b, edited.id)?.x).toBe(400);
  });

  it("undoing your own drawing removes it, and others see the removal", () => {
    const { a, b } = twoUsers();
    const stroke = addShape(a, { type: "pen", x: 1, y: 1, w: 4, h: 4, color: "#000000", points: [0, 0, 4, 4] });
    sync(a, b);

    a.undo.undo();
    sync(a, b);

    expect(shapeOf(b, stroke)).toBeUndefined();
    expect(readShapes(b)).toHaveLength(1);
  });
});

describe("redo", () => {
  it("redo re-applies only my own undone change and keeps what someone else changed meanwhile", () => {
    const { a, b, id } = twoUsers();
    updateShape(a, id, { x: 300 });
    sync(a, b);
    a.undo.undo();
    sync(a, b);
    updateShape(b, id, { color: "#abcdef" });
    sync(a, b);
    a.undo.redo();
    sync(a, b);

    for (const board of [a, b]) expect(shapeOf(board, id)).toMatchObject({ x: 300, color: "#abcdef" });
    expect(b.undo.undoStack).toHaveLength(1); // the redo added nothing to B's history
    expect(b.undo.redoStack).toHaveLength(0);
  });

  it("redo never re-applies a change someone else undid", () => {
    const { a, b, id } = twoUsers();
    updateShape(b, id, { x: 400 });
    sync(a, b);
    b.undo.undo();
    sync(a, b);
    a.undo.redo(); // A has nothing to redo: B's undone move is B's alone
    sync(a, b);

    for (const board of [a, b]) expect(shapeOf(board, id)?.x).toBe(10);
  });

  it("redo does not resurrect a shape someone else deleted", () => {
    const { a, b, id } = twoUsers();
    updateShape(a, id, { x: 300 });
    sync(a, b);
    a.undo.undo();
    sync(a, b);
    deleteShape(b, id);
    sync(a, b);
    a.undo.redo();
    sync(a, b);

    expect(readShapes(a)).toEqual([]);
    expect(readShapes(b)).toEqual([]);
  });

  it("redo does not bring back my own drawing after someone else deleted it", () => {
    const { a, b } = twoUsers();
    const stroke = addShape(a, { type: "pen", x: 1, y: 1, w: 4, h: 4, color: "#000000", points: [0, 0, 4, 4] });
    sync(a, b);
    deleteShape(b, stroke);
    sync(a, b);
    a.undo.undo(); // nothing left to remove; the stroke stays deleted
    sync(a, b);
    a.undo.redo();
    sync(a, b);

    expect(shapeOf(a, stroke)).toBeUndefined();
    expect(shapeOf(b, stroke)).toBeUndefined();
  });
});

describe("copy and paste", () => {
  it("pastes new shapes with new ids and on top, offset, leaving the originals alone", () => {
    const board = createBoard(new Y.Doc());
    const first = addShape(board, rect);
    const second = addShape(board, { ...rect, x: 100 });
    const copies = copyShapes(board, [first, second]);
    const ids = pasteShapes(board, copies, 15, 25);

    expect(ids).toHaveLength(2);
    const all = readShapes(board);
    expect(all).toHaveLength(4);
    expect(ids).not.toContain(first);
    expect(all.slice(2).map((s) => [s.x, s.y])).toEqual([
      [25, 45],
      [115, 45],
    ]);
    expect(all.map((s) => s.z)).toEqual([1, 2, 3, 4]);
    expect(shapeOf(board, first)).toMatchObject({ x: 10, y: 20 });
  });

  it("copies pen points and note text as new data, so editing the copy leaves the original", () => {
    const board = createBoard(new Y.Doc());
    const pen = addShape(board, { type: "pen", x: 1, y: 1, w: 4, h: 4, color: "#000000", points: [0, 0, 4, 4] });
    const sticky = addShape(board, note);
    const [penCopy, noteCopy] = pasteShapes(board, copyShapes(board, [pen, sticky]), 10, 10);

    setNoteText(board, noteCopy!, "Changed");
    expect(shapeOf(board, sticky)?.text).toBe("Hello");
    expect(shapeOf(board, noteCopy!)?.text).toBe("Changed");
    expect(shapeOf(board, penCopy!)?.points).toEqual([0, 0, 4, 4]);
    expect(shapeOf(board, penCopy!)?.points).not.toBe(shapeOf(board, pen)?.points);
  });

  it("pastes everything in one transaction, so one undo removes it all", () => {
    const board = createBoard(new Y.Doc());
    const first = addShape(board, rect);
    const second = addShape(board, rect);
    board.undo.stopCapturing();
    const calls = vi.fn();
    observeShapes(board, calls);
    pasteShapes(board, copyShapes(board, [first, second]), 5, 5);
    expect(calls).toHaveBeenCalledTimes(1);
    board.undo.undo();
    expect(readShapes(board)).toHaveLength(2);
  });

  it("reads the board once per paste, not once per pasted shape, so a large import stays linear", () => {
    const board = createBoard(new Y.Doc());
    for (let i = 0; i < 50; i++) addShape(board, { ...rect, x: i });
    const copies = readShapes(board);
    const scans = vi.spyOn(board.shapes, Symbol.iterator);
    const ids = pasteShapes(board, copies, 1, 1);
    expect(ids).toHaveLength(50);
    expect(scans).toHaveBeenCalledTimes(1);
    expect(readShapes(board).map((s) => s.z)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
  });

  it("keeps pasted shapes inside the world and respects the shape cap", () => {
    const board = createBoard(new Y.Doc());
    const id = addShape(board, { ...rect, x: BOARD_LIMITS.maxCoord - 40, y: -BOARD_LIMITS.maxCoord });
    const [copy] = pasteShapes(board, copyShapes(board, [id]), 500, -500);
    expect(shapeOf(board, copy!)).toMatchObject({ x: BOARD_LIMITS.maxCoord - 30, y: -BOARD_LIMITS.maxCoord });

    const full = createBoard(new Y.Doc());
    const raw = full.doc.getMap<Y.Map<unknown>>("shapes");
    for (let i = 0; i < BOARD_LIMITS.maxShapes - 1; i++) raw.set(`s${i}`, new Y.Map(Object.entries({ ...rect, z: 1 })));
    const two = [
      { ...rect, id: "a", z: 1 },
      { ...rect, id: "b", z: 2 },
    ];
    expect(pasteShapes(full, two, 1, 1)).toHaveLength(1);
    expect(pasteShapes(full, two, 1, 1)).toHaveLength(0);
  });

  it("measurePaste measures the paste's update exactly without writing to the board", () => {
    const board = createBoard(new Y.Doc());
    addShape(board, rect);
    addShape(board, note);
    const shapes = readShapes(board);
    const before = Y.encodeStateAsUpdate(board.doc);
    const cost = measurePaste(board, shapes, 10, 10);
    expect(Y.encodeStateAsUpdate(board.doc)).toEqual(before);
    expect(cost.docBytes).toBe(before.length);
    let real = 0;
    board.doc.on("update", (u: Uint8Array) => (real += u.length));
    pasteShapes(board, shapes, 10, 10);
    expect(cost.updateBytes).toBe(real);
  });

  it("pasteFits refuses a paste the server would refuse: past the document cap or past one frame", () => {
    const pen = (i: number): Shape => ({
      ...rect,
      id: `p${i}`,
      type: "pen",
      z: i,
      points: Array.from({ length: BOARD_LIMITS.maxPoints }, (_, k) => k + 0.5),
    });
    const small = createBoard(new Y.Doc());
    expect(pasteFits(small, [pen(0)], 0, 0)).toBe(true);
    // About 10 KB a stroke: 150 strokes are one update well past the 1 MiB frame the server accepts.
    const many = Array.from({ length: 150 }, (_, i) => pen(i));
    expect(measurePaste(small, many, 0, 0).updateBytes).toBeGreaterThan(BOARD_LIMITS.maxFrameBytes);
    expect(pasteFits(small, many, 0, 0)).toBe(false);

    const nearlyFull = createBoard(new Y.Doc());
    nearlyFull.doc.getText("filler").insert(0, "x".repeat(BOARD_LIMITS.maxDocBytes - 10_000));
    expect(pasteFits(nearlyFull, [pen(0)], 0, 0)).toBe(false);
    expect(pasteFits(nearlyFull, [{ ...rect, id: "r", z: 1 }], 0, 0)).toBe(true);
  });

  it("copyShapes skips ids that are gone and returns shapes in z order", () => {
    const board = createBoard(new Y.Doc());
    const a = addShape(board, rect);
    const b = addShape(board, rect);
    expect(copyShapes(board, [b, "gone", a]).map((s) => s.id)).toEqual([a, b]);
  });
});

describe("line, diamond and free text", () => {
  const text: Omit<Shape, "id" | "z"> = { type: "text", x: 5, y: 6, w: 40, h: 30, color: "#112233", text: "Hi" };

  it("stores a line's direction as signed width and height, and a diamond as its box", () => {
    const board = createBoard(new Y.Doc());
    const line = addShape(board, { type: "line", x: 100, y: 100, w: -60, h: 40, color: "#112233" });
    const diamond = addShape(board, { ...rect, type: "diamond" });
    expect(shapeOf(board, line)).toMatchObject({ type: "line", x: 100, y: 100, w: -60, h: 40 });
    expect(shapeOf(board, diamond)).toMatchObject({ type: "diamond", x: 10, y: 20, w: 30, h: 40 });
  });

  it("keeps free text as a Y.Text, so two users typing in it merge like a note", () => {
    const { a, b, id } = twoUsers(text);
    expect(a.shapes.get(id)?.get("text")).toBeInstanceOf(Y.Text);

    setNoteText(a, id, "Hi there");
    setNoteText(b, id, "Oh Hi");
    sync(a, b);

    expect(shapeOf(a, id)?.text).toBe(shapeOf(b, id)?.text);
    expect(shapeOf(a, id)?.text).toContain("there");
    expect(shapeOf(a, id)?.text).toContain("Oh");
  });

  it("keeps a remote edit when free text is edited from stale text, the same as a note", () => {
    const { a, b, id } = twoUsers({ ...text, text: "abc" });
    setNoteText(b, id, "abcZ");
    sync(a, b);

    setNoteText(a, id, "Xabc", "abc"); // a's field still showed "abc"
    sync(a, b);

    expect(shapeOf(a, id)?.text).toBe("XabcZ");
    expect(shapeOf(b, id)?.text).toBe("XabcZ");
  });

  it("restores free text under a new id with new live text", () => {
    const board = createBoard(new Y.Doc());
    const id = addShape(board, text);
    const copy = deleteShape(board, id)!;
    const back = restoreShape(board, copy);
    expect(back).not.toBe(id);
    expect(board.shapes.get(back)?.get("text")).toBeInstanceOf(Y.Text);
    expect(shapeOf(board, back)).toMatchObject({ type: "text", text: "Hi" });
  });
});

describe("stroke width and fill", () => {
  it("writes neither for a shape drawn without them, so it reads like a legacy shape", () => {
    const board = createBoard(new Y.Doc());
    const id = addShape(board, rect);
    expect(board.shapes.get(id)?.has("strokeWidth")).toBe(false);
    expect(board.shapes.get(id)?.has("fill")).toBe(false);
    expect(shapeOf(board, id)).not.toHaveProperty("strokeWidth");
    expect(shapeOf(board, id)).not.toHaveProperty("fill");
  });

  it("stores them when given, and changes each as its own property", () => {
    const board = createBoard(new Y.Doc());
    const id = addShape(board, { ...rect, strokeWidth: 1, fill: "solid" });
    expect(shapeOf(board, id)).toMatchObject({ strokeWidth: 1, fill: "solid" });
    updateShape(board, id, { strokeWidth: 2 });
    expect(shapeOf(board, id)).toMatchObject({ strokeWidth: 2, fill: "solid", color: rect.color });
  });

  it("merges a stroke width change, a fill change, a recolour and a move made at once", () => {
    const { a, b, id } = twoUsers();

    updateShape(a, id, { strokeWidth: 1, x: 300 });
    updateShape(b, id, { fill: "solid", color: "#abcdef" });
    sync(a, b);

    for (const board of [a, b]) {
      expect(shapeOf(board, id)).toMatchObject({ x: 300, strokeWidth: 1, fill: "solid", color: "#abcdef" });
    }
  });

  it("undo of my stroke width change keeps their later fill", () => {
    const { a, b, id } = twoUsers();
    updateShape(a, id, { strokeWidth: 1 });
    sync(a, b);
    updateShape(b, id, { fill: "solid" });
    sync(a, b);

    a.undo.undo();
    sync(a, b);

    for (const board of [a, b]) {
      expect(shapeOf(board, id)).not.toHaveProperty("strokeWidth");
      expect(shapeOf(board, id)).toMatchObject({ fill: "solid" });
    }
  });

  it("copies stroke width, fill and free text into pasted shapes", () => {
    const board = createBoard(new Y.Doc());
    const box = addShape(board, { ...rect, type: "diamond", strokeWidth: 2, fill: "solid" });
    const words = addShape(board, { type: "text", x: 0, y: 0, w: 40, h: 30, color: "#112233", text: "Copy me" });
    const [boxCopy, wordsCopy] = pasteShapes(board, copyShapes(board, [box, words]), 10, 10);
    expect(shapeOf(board, boxCopy!)).toMatchObject({ type: "diamond", strokeWidth: 2, fill: "solid" });
    expect(board.shapes.get(wordsCopy!)?.get("text")).toBeInstanceOf(Y.Text);
    expect(shapeOf(board, wordsCopy!)).toMatchObject({ type: "text", text: "Copy me" });
  });
});

describe("hostile content", () => {
  it("readShapes skips hostile shapes", () => {
    const board = createBoard(new Y.Doc());
    const raw = board.doc.getMap<unknown>("shapes");
    const write = (id: string, props: Record<string, unknown>) =>
      raw.set(id, new Y.Map(Object.entries({ ...rect, z: 1, ...props })));

    write("ok", {});
    write("nan", { x: Number.NaN });
    write("unknown-type", { type: "x" });
    write("huge", { x: 1e12, h: -1e12 });
    write("million-points", { type: "pen", points: Array.from({ length: 1_000_000 }, (_, i) => i % 500) });
    write("ten-mb-note", { type: "note", text: new Y.Text("x".repeat(10 * 1024 * 1024)) });
    write("string-note", { type: "note", text: "plain" });
    write("rect-with-points", { points: Array.from({ length: 4000 }, () => 1), text: "not a note" });
    write("nan-line", { type: "line", w: Number.NaN });
    write("huge-line", { type: "line", x: -1e12, w: 1e12 });
    write("diamond-with-points", { type: "diamond", points: [1, 2, 3, 4], text: "x" });
    write("ten-mb-text", { type: "text", text: new Y.Text("y".repeat(10 * 1024 * 1024)) });
    write("text-without-colour", { type: "text", color: "javascript:alert(1)", text: "hi" });
    write("bad-styles", { strokeWidth: 1e9, fill: "url(javascript:alert(1))" });
    write("line-with-fill", { type: "line", fill: "solid", strokeWidth: -1 });
    raw.set("not-a-map", 42);

    const started = performance.now();
    const shapes = readShapes(board);
    const elapsed = performance.now() - started;

    expect(shapes.map((s) => s.id).sort()).toEqual(
      [
        "huge",
        "million-points",
        "ok",
        "rect-with-points",
        "string-note",
        "ten-mb-note",
        "huge-line",
        "diamond-with-points",
        "ten-mb-text",
        "bad-styles",
        "line-with-fill",
      ].sort(),
    );
    const byId = new Map(shapes.map((s) => [s.id, s]));
    expect(byId.get("huge")).toMatchObject({ x: BOARD_LIMITS.maxCoord, h: -BOARD_LIMITS.maxCoord });
    expect(byId.get("million-points")?.points).toHaveLength(BOARD_LIMITS.maxPoints * 2);
    expect(byId.get("ten-mb-note")?.text).toHaveLength(BOARD_LIMITS.maxNoteChars);
    expect(byId.get("string-note")?.text).toBe("plain");
    expect(byId.get("rect-with-points")).not.toHaveProperty("points");
    expect(byId.get("rect-with-points")).not.toHaveProperty("text");
    expect(byId.get("huge-line")).toMatchObject({ x: -BOARD_LIMITS.maxCoord, w: BOARD_LIMITS.maxCoord });
    expect(byId.get("diamond-with-points")).not.toHaveProperty("points");
    expect(byId.get("diamond-with-points")).not.toHaveProperty("text");
    expect(byId.get("ten-mb-text")?.text).toHaveLength(BOARD_LIMITS.maxNoteChars);
    expect(byId.get("bad-styles")).not.toHaveProperty("strokeWidth");
    expect(byId.get("bad-styles")).not.toHaveProperty("fill");
    expect(byId.get("line-with-fill")).not.toHaveProperty("fill");
    expect(byId.get("line-with-fill")).not.toHaveProperty("strokeWidth");
    expect(elapsed).toBeLessThan(200);
  });
});

describe("splitStroke", () => {
  const pairs = (n: number) => Array.from({ length: n * 2 }, (_, i) => i);

  it("cuts 4 500 points into 3 chunks of at most 2 000 with shared joints", () => {
    const chunks = splitStroke(pairs(4500));

    expect(chunks).toHaveLength(3);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(BOARD_LIMITS.maxPoints * 2);
    for (let i = 1; i < chunks.length; i++) {
      expect(chunks[i]!.slice(0, 2)).toEqual(chunks[i - 1]!.slice(-2)); // each chunk starts where the last ended
    }
    expect(chunks[0]!.slice(0, 2)).toEqual([0, 1]);
    expect(chunks.at(-1)!.slice(-2)).toEqual([8998, 8999]);
  });

  it("keeps a short stroke whole", () => {
    expect(splitStroke([1, 2, 3, 4])).toEqual([[1, 2, 3, 4]]);
    expect(splitStroke(pairs(BOARD_LIMITS.maxPoints))).toHaveLength(1);
  });
});

describe("observeShapes", () => {
  it("reports local: true for own writes and false for remote", () => {
    const { a, b, id } = twoUsers();
    const seen = vi.fn();
    const stop = observeShapes(a, seen);

    const added = addShape(a, rect);
    expect(seen).toHaveBeenLastCalledWith({ added: [added], updated: [], deleted: [], local: true });

    updateShape(b, id, { x: 1 });
    sync(a, b);
    expect(seen).toHaveBeenLastCalledWith({ added: [], updated: [id], deleted: [], local: false });

    deleteShape(b, id);
    sync(a, b);
    expect(seen).toHaveBeenLastCalledWith({ added: [], updated: [], deleted: [id], local: false });

    stop();
    addShape(a, rect);
    expect(seen).toHaveBeenCalledTimes(3);
  });
});
