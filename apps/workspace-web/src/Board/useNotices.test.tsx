import { act, renderHook } from "@testing-library/react";
import type { DocPeer } from "@realtime/protocol";
import { addShape, createBoard, deleteShape, readShapes, updateShape, type Board } from "@realtime/whiteboard";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { useNotices, type LocalActivity } from "./useNotices";

const readCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock("@realtime/whiteboard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@realtime/whiteboard")>();
  return {
    ...actual,
    readShapes: (...args: Parameters<typeof actual.readShapes>) => {
      readCalls.count++;
      return actual.readShapes(...args);
    },
  };
});

const me: DocPeer = { name: "Ada", color: "#aa3300" };
let mine: Board;
let theirs: Board;
let awareness: Awareness;
let active: Array<string | null>;
const select = vi.fn();

/** Applies every update of one replica to the other, as a remote change (transaction.local is false). */
const sync = (from: Board, to: Board) => act(() => Y.applyUpdate(to.doc, Y.encodeStateAsUpdate(from.doc), "remote"));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  mine = createBoard(new Y.Doc());
  theirs = createBoard(new Y.Doc());
  awareness = new Awareness(mine.doc);
  awareness.setLocalState({ user: me });
  active = [];
  select.mockReset();
});
afterEach(() => vi.useRealTimers());

const activity = (): LocalActivity => ({ awareness, current: () => active, select });
const setup = () => renderHook(() => useNotices(mine, activity()));
/** A rectangle that exists on both replicas. */
const sharedRect = () => {
  const id = addShape(mine, { type: "rect", x: 10, y: 20, w: 100, h: 50, color: "#2563eb" });
  sync(mine, theirs);
  return id;
};

describe("useNotices deleted", () => {
  it("shows a notice with a copy when someone deletes the shape I have selected", () => {
    const id = sharedRect();
    const { result } = setup();
    active = [id];
    act(() => void deleteShape(theirs, id));
    sync(theirs, mine);
    expect(result.current.notices).toHaveLength(1);
    expect(result.current.notices[0]).toMatchObject({
      kind: "deleted",
      message: "Someone deleted a shape you were editing",
      copies: [{ id, type: "rect", x: 10, y: 20, w: 100, h: 50, color: "#2563eb" }],
    });
  });

  it("restores as a new shape with the same look, selects it and removes the notice", () => {
    const id = sharedRect();
    const { result } = setup();
    active = [id];
    act(() => void deleteShape(theirs, id));
    sync(theirs, mine);
    act(() => result.current.restore(result.current.notices[0]!.id));
    const shapes = readShapes(mine);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.id).not.toBe(id);
    expect(shapes[0]).toMatchObject({ type: "rect", x: 10, y: 20, w: 100, h: 50, color: "#2563eb" });
    expect(select).toHaveBeenCalledWith(shapes[0]!.id);
    expect(result.current.notices).toEqual([]);
  });

  it("restores a note's text as plain text", () => {
    const id = addShape(mine, { type: "note", x: 0, y: 0, w: 240, h: 140, color: "#ca8a04", text: "Hello" });
    sync(mine, theirs);
    const { result } = setup();
    active = [id];
    act(() => void deleteShape(theirs, id));
    sync(theirs, mine);
    act(() => result.current.restore(result.current.notices[0]!.id));
    expect(readShapes(mine)).toMatchObject([{ type: "note", text: "Hello" }]);
  });

  it("copies the shape as it was just before the delete, including edits made since it was first seen", () => {
    const id = sharedRect();
    const { result } = setup();
    act(() => void updateShape(mine, id, { x: 400 }));
    active = [id];
    act(() => void deleteShape(theirs, id));
    sync(theirs, mine);
    expect(result.current.notices[0]!.copies).toMatchObject([{ x: 400 }]);
  });

  it("shows nothing when someone deletes a shape I never touched", () => {
    const id = sharedRect();
    const { result } = setup();
    act(() => void deleteShape(theirs, id));
    sync(theirs, mine);
    expect(result.current.notices).toEqual([]);
  });

  it("counts a shape I touched within the last 2 seconds, but not after", () => {
    const a = sharedRect();
    const b = sharedRect();
    const { result } = setup();
    act(() => result.current.touch(a));
    act(() => result.current.touch(b));
    act(() => void vi.advanceTimersByTime(2_001));
    act(() => result.current.touch(a));
    act(() => void deleteShape(theirs, b));
    sync(theirs, mine);
    expect(result.current.notices).toEqual([]);
    act(() => void deleteShape(theirs, a));
    sync(theirs, mine);
    expect(result.current.notices).toHaveLength(1);
  });

  it("shows nothing when I delete the shape myself", () => {
    const id = sharedRect();
    const { result } = setup();
    active = [id];
    act(() => void deleteShape(mine, id));
    expect(result.current.notices).toEqual([]);
  });

  it("keeps at most 5 notices, dropping the oldest, and can dismiss one", () => {
    const ids = Array.from({ length: 7 }, sharedRect);
    const { result } = setup();
    active = ids;
    for (const id of ids) {
      act(() => void deleteShape(theirs, id));
      sync(theirs, mine);
    }
    expect(result.current.notices).toHaveLength(5);
    expect(result.current.notices.map((n) => n.copies!.map((c) => c.id))).toEqual(ids.slice(2).map((id) => [id]));
    act(() => result.current.dismiss(result.current.notices[0]!.id));
    expect(result.current.notices).toHaveLength(4);
    expect(readShapes(mine)).toHaveLength(0);
  });

  it("gives one notice for several shapes I was editing that someone deleted at once, and Restore brings back each", () => {
    const a = sharedRect();
    const b = addShape(mine, { type: "note", x: 300, y: 40, w: 240, h: 140, color: "#ca8a04", text: "Plan B" });
    const untouched = sharedRect();
    sync(mine, theirs);
    const { result } = setup();
    active = [a, b];
    act(() => theirs.doc.transact(() => [a, b, untouched].forEach((id) => deleteShape(theirs, id)), theirs.origin));
    sync(theirs, mine);
    expect(result.current.notices).toHaveLength(1);
    expect(result.current.notices[0]).toMatchObject({
      kind: "deleted",
      message: "Someone deleted 2 shapes you were editing",
      copies: [
        { id: a, type: "rect" },
        { id: b, type: "note", text: "Plan B" },
      ],
    });
    mine.undo.stopCapturing();
    act(() => result.current.restore(result.current.notices[0]!.id));
    const restored = readShapes(mine);
    expect(restored.map(({ type, x, y, text }) => ({ type, x, y, text }))).toEqual([
      { type: "rect", x: 10, y: 20, text: undefined },
      { type: "note", x: 300, y: 40, text: "Plan B" },
    ]);
    expect(restored.map((s) => s.id)).not.toContain(a);
    expect(restored.map((s) => s.id)).not.toContain(b);
    expect(select).toHaveBeenCalledWith(restored.map((s) => s.id));
    expect(result.current.notices).toEqual([]);
    act(() => void mine.undo.undo()); // the whole Restore is one undo step
    expect(readShapes(mine)).toEqual([]);
  });

  it("unsubscribes its board observer on unmount", () => {
    sharedRect();
    const unobserve = vi.spyOn(mine.shapes, "unobserveDeep");
    const { unmount } = setup();
    expect(unobserve).not.toHaveBeenCalled();
    unmount();
    expect(unobserve).toHaveBeenCalledTimes(1);
  });

  it("does not re-read the whole board for each change: only the shapes that changed", () => {
    const ids = Array.from({ length: 3 }, sharedRect);
    const { result } = setup();
    readCalls.count = 0;
    for (let i = 0; i < 20; i++) act(() => void updateShape(mine, ids[0]!, { x: i * 10 }));
    expect(readCalls.count).toBe(0);
    active = [ids[0]!];
    act(() => void deleteShape(theirs, ids[0]!));
    sync(theirs, mine);
    expect(result.current.notices[0]!.copies).toMatchObject([{ x: 190 }]); // the latest local edit, from the cache
  });
});

describe("useNotices moved", () => {
  const rect = () => addShape(mine, { type: "rect", x: 100, y: 100, w: 50, h: 50, color: "#2563eb" });
  /** The state another client publishes while dragging `id`. */
  const peerDrags = (id: string, name = "Ben") => {
    awareness
      .getStates()
      .set(9, { user: { name, color: "#0044aa" }, dragging: { ids: [id], at: Date.now() } } as never);
    act(() => awareness.emit("change", [{ added: [9], updated: [], removed: [] }, "test"]));
  };
  /** A write that arrives from another peer (not a local transaction). */
  const remoteWrite = (id: string, patch: { x?: number; y?: number }) => {
    const remote = createBoard(new Y.Doc());
    Y.applyUpdate(remote.doc, Y.encodeStateAsUpdate(mine.doc), "remote");
    updateShape(remote, id, patch);
    act(() => Y.applyUpdate(mine.doc, Y.encodeStateAsUpdate(remote.doc), "remote"));
  };
  const lose = (result: ReturnType<typeof setup>["result"], id: string) => {
    act(() => result.current.moveStarted(id));
    act(() => void updateShape(mine, id, { x: 300, y: 200 })); // what I wrote
    act(() => result.current.moveEnded(id, { x: 300, y: 200 }));
  };

  it("names the peer who dragged the same shape when the final position is not mine, once, after 500 ms", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.moveStarted(id));
    peerDrags(id);
    act(() => void updateShape(mine, id, { x: 300, y: 200 }));
    act(() => result.current.moveEnded(id, { x: 300, y: 200 }));
    act(() => void vi.advanceTimersByTime(499));
    expect(result.current.notices).toEqual([]);
    remoteWrite(id, { x: 640, y: 480 }); // their write landed meanwhile
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current.notices).toHaveLength(1);
    expect(result.current.notices[0]).toMatchObject({
      kind: "moved",
      message: "Ben moved that shape at the same time; the board kept their position",
    });
    act(() => void vi.advanceTimersByTime(5_000));
    expect(result.current.notices).toHaveLength(1);
  });

  it("says Someone when no peer is known to have dragged it", () => {
    const id = rect();
    const { result } = setup();
    lose(result, id);
    remoteWrite(id, { x: 1 });
    act(() => void vi.advanceTimersByTime(500));
    expect(result.current.notices[0]!.message).toBe(
      "Someone moved that shape at the same time; the board kept their position",
    );
  });

  it("ignores a peer dragging some other shape", () => {
    const id = rect();
    const other = rect();
    const { result } = setup();
    act(() => result.current.moveStarted(id));
    peerDrags(other);
    act(() => void updateShape(mine, id, { x: 300, y: 200 }));
    act(() => result.current.moveEnded(id, { x: 300, y: 200 }));
    remoteWrite(id, { x: 1 });
    act(() => void vi.advanceTimersByTime(500));
    expect(result.current.notices[0]!.message).toMatch(/^Someone moved/);
  });

  it("shows nothing when the final position is the one I wrote", () => {
    const id = rect();
    const { result } = setup();
    lose(result, id);
    act(() => void vi.advanceTimersByTime(1_000));
    expect(result.current.notices).toEqual([]);
  });

  it("compares only the axes I wrote", () => {
    const id = rect();
    const { result } = setup();
    act(() => result.current.moveStarted(id));
    act(() => void updateShape(mine, id, { x: 300 }));
    act(() => result.current.moveEnded(id, { x: 300 }));
    remoteWrite(id, { y: 999 }); // someone moved the other axis: not my drag's business
    act(() => void vi.advanceTimersByTime(500));
    expect(result.current.notices).toEqual([]);
  });

  it("shows nothing when the shape was deleted meanwhile", () => {
    const id = rect();
    const { result } = setup();
    lose(result, id);
    act(() => void deleteShape(mine, id));
    act(() => void vi.advanceTimersByTime(500));
    expect(result.current.notices).toEqual([]);
  });

  it("ignores my own nudge after the drag: nobody else moved it", () => {
    const id = rect();
    const { result } = setup();
    lose(result, id);
    act(() => void updateShape(mine, id, { x: 301 })); // a local write (an arrow-key nudge or an undo)
    act(() => void vi.advanceTimersByTime(1_000));
    expect(result.current.notices).toEqual([]);
  });

  it("ignores a second drag of the same shape started within 500 ms", () => {
    const id = rect();
    const { result } = setup();
    lose(result, id);
    act(() => void vi.advanceTimersByTime(300));
    act(() => result.current.moveStarted(id));
    remoteWrite(id, { x: 5 }); // the first check would have blamed someone for this
    act(() => void vi.advanceTimersByTime(1_000));
    expect(result.current.notices).toEqual([]);
  });

  it("still reports a genuine remote flip, even when I wrote to a different shape meanwhile", () => {
    const id = rect();
    const other = rect();
    const { result } = setup();
    lose(result, id);
    act(() => void updateShape(mine, other, { x: 5 }));
    remoteWrite(id, { x: 640 });
    act(() => void vi.advanceTimersByTime(500));
    expect(result.current.notices).toHaveLength(1);
  });

  it("names the peer once when a group drag loses on several shapes", () => {
    const a = rect();
    const b = rect();
    const { result } = setup();
    act(() => result.current.moveStarted([a, b]));
    peerDrags(b);
    act(() => mine.doc.transact(() => [a, b].forEach((id) => updateShape(mine, id, { x: 300, y: 200 })), mine.origin));
    act(() =>
      result.current.movesEnded(
        new Map([
          [a, { x: 300, y: 200 }],
          [b, { x: 300, y: 200 }],
        ]),
      ),
    );
    remoteWrite(a, { x: 640 });
    remoteWrite(b, { x: 640 });
    act(() => void vi.advanceTimersByTime(500));
    expect(result.current.notices).toHaveLength(1);
    expect(result.current.notices[0]!.message).toBe(
      "Ben moved that shape at the same time; the board kept their position",
    );
  });

  it("reports a group drag lost on one member only, and stays quiet when I wrote to that member since", () => {
    const a = rect();
    const b = rect();
    const { result } = setup();
    const end = () =>
      act(() =>
        result.current.movesEnded(
          new Map([
            [a, { x: 300 }],
            [b, { x: 300 }],
          ]),
        ),
      );
    act(() => result.current.moveStarted([a, b]));
    act(() => mine.doc.transact(() => [a, b].forEach((id) => updateShape(mine, id, { x: 300 })), mine.origin));
    end();
    remoteWrite(b, { x: 1 });
    act(() => void vi.advanceTimersByTime(500));
    expect(result.current.notices).toHaveLength(1);

    act(() => result.current.dismiss(result.current.notices[0]!.id));
    act(() => result.current.moveStarted([a, b]));
    act(() => mine.doc.transact(() => [a, b].forEach((id) => updateShape(mine, id, { x: 300 })), mine.origin));
    end();
    act(() => void updateShape(mine, b, { x: 301 })); // my own nudge of b explains its position
    remoteWrite(b, { x: 1 });
    act(() => void vi.advanceTimersByTime(500));
    expect(result.current.notices).toEqual([]);
  });

  it("clears the timer on unmount", () => {
    const id = rect();
    const { result, unmount } = setup();
    const before = vi.getTimerCount(); // the Awareness instance keeps its own interval
    lose(result, id);
    expect(vi.getTimerCount()).toBe(before + 1);
    unmount();
    expect(vi.getTimerCount()).toBe(before);
  });
});
