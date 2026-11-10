import { act, renderHook } from "@testing-library/react";
import { awarenessStateSchema, type DocPeer } from "@realtime/protocol";
import { addShape, createBoard, deleteShape, type Board } from "@realtime/whiteboard";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { useSelection } from "./useSelection";

const me: DocPeer = { name: "Ada", color: "#aa3300" };
let board: Board;
let awareness: Awareness;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const doc = new Y.Doc();
  board = createBoard(doc);
  awareness = new Awareness(doc);
  awareness.setLocalState({ user: me });
});
afterEach(() => vi.useRealTimers());

const setup = () => renderHook(() => useSelection(board, awareness));
const local = () => awareness.getLocalState() as Record<string, unknown>;
/** Pretends another client published `state`. */
const remote = (clientId: number, state: unknown) => {
  awareness.getStates().set(clientId, state as never);
  act(() => awareness.emit("change", [{ added: [clientId], updated: [], removed: [] }, "test"]));
};

describe("useSelection", () => {
  it("publishes the selected shape id to awareness and clears it", () => {
    const { result } = setup();
    act(() => result.current.select("abc"));
    expect(result.current.selectedId).toBe("abc");
    expect(local().selection).toEqual({ ids: ["abc"] });
    expect(local().user).toEqual(me);
    act(() => result.current.select(null));
    expect(result.current.selectedId).toBeNull();
    expect(local().selection).toBeNull();
  });

  it("deselects when the selected shape is deleted", () => {
    const id = addShape(board, { type: "rect", x: 0, y: 0, w: 10, h: 10, color: "#112233" });
    const { result } = setup();
    act(() => result.current.select(id));
    act(() => void deleteShape(board, id));
    expect(result.current.selectedId).toBeNull();
  });

  it("publishes dragging with a timestamp on beginDrag and clears it on endDrag", () => {
    const { result } = setup();
    let ok = false;
    act(() => void (ok = result.current.beginDrag("s1")));
    expect(ok).toBe(true);
    expect(local().dragging).toEqual({ ids: ["s1"], at: 1_000_000 });
    act(() => result.current.endDrag());
    expect(local().dragging).toBeNull();
  });

  it("refreshes the lock on a heartbeat while the pointer is held still", () => {
    const { result } = setup();
    act(() => void result.current.beginDrag("s1"));
    act(() => void vi.advanceTimersByTime(4000));
    expect((local().dragging as { at: number }).at).toBeGreaterThanOrEqual(1_003_000);
    act(() => void vi.advanceTimersByTime(4000));
    expect((local().dragging as { at: number }).at).toBeGreaterThanOrEqual(1_007_000);
    act(() => result.current.endDrag());
    act(() => void vi.advanceTimersByTime(5000));
    expect(local().dragging).toBeNull();
  });

  it("refuses to start a drag on a shape another user is dragging, and shows who", () => {
    const { result } = setup();
    remote(7, { user: { name: "Grace", color: "#0044aa" }, dragging: { ids: ["s1"], at: 1_000_000 } });
    expect(result.current.lockedByOther("s1")).toEqual({ name: "Grace" });
    expect(result.current.locks).toEqual({ s1: { name: "Grace" } });
    let ok = true;
    act(() => void (ok = result.current.beginDrag("s1")));
    expect(ok).toBe(false);
    expect(local().dragging).toBeUndefined();
    // another shape is free
    act(() => void (ok = result.current.beginDrag("s2")));
    expect(ok).toBe(true);
  });

  it("stops blocking once the lock is older than 5 s, without any awareness change", () => {
    const { result } = setup();
    remote(7, { user: { name: "Grace", color: "#0044aa" }, dragging: { ids: ["s1"], at: 1_000_000 } });
    expect(result.current.locks).toHaveProperty("s1");
    act(() => void vi.advanceTimersByTime(6100));
    expect(result.current.lockedByOther("s1")).toBeNull();
    expect(result.current.locks).toEqual({});
    let ok = false;
    act(() => void (ok = result.current.beginDrag("s1")));
    expect(ok).toBe(true);
  });

  it("releases the lock when the holder disconnects (awareness entry removed)", () => {
    const { result } = setup();
    remote(7, { user: { name: "Grace", color: "#0044aa" }, dragging: { ids: ["s1"], at: 1_000_000 } });
    awareness.getStates().delete(7);
    act(() => awareness.emit("change", [{ added: [], updated: [], removed: [7] }, "test"]));
    expect(result.current.locks).toEqual({});
    expect(result.current.lockedByOther("s1")).toBeNull();
  });

  it("ignores an invalid dragging state from another client", () => {
    const { result } = setup();
    remote(7, { dragging: { ids: ["s1"], at: "now" } });
    remote(8, { dragging: { ids: ["s1"], at: 1_000_000 }, isAdmin: true });
    expect(result.current.lockedByOther("s1")).toBeNull();
  });

  it("holds a set: select many, toggle one in and out, publish every id", () => {
    const { result } = setup();
    act(() => result.current.select(["a", "b", "a"]));
    expect(result.current.selectedIds).toEqual(["a", "b"]);
    expect(result.current.selectedId).toBeNull(); // only a single selection has one id
    expect(local().selection).toEqual({ ids: ["a", "b"] });
    act(() => result.current.toggle("c"));
    expect(result.current.selectedIds).toEqual(["a", "b", "c"]);
    act(() => result.current.toggle("a"));
    expect(result.current.selectedIds).toEqual(["b", "c"]);
    act(() => result.current.toggle("b"));
    expect(result.current.selectedId).toBe("c");
    act(() => result.current.toggle("c"));
    expect(result.current.selectedIds).toEqual([]);
    expect(local().selection).toBeNull();
  });

  it("never publishes more than 50 ids, so its own awareness state is always one the server accepts", () => {
    const { result } = setup();
    const ids = Array.from({ length: 80 }, (_, i) => `s${i}`);
    act(() => result.current.select(ids));
    expect(result.current.selectedIds).toHaveLength(50);
    expect(awarenessStateSchema.safeParse(local()).success).toBe(true);
    act(() => void result.current.beginDrag(ids));
    expect((local().dragging as { ids: string[] }).ids).toHaveLength(50);
    expect(awarenessStateSchema.safeParse(local()).success).toBe(true);
  });

  it("drops only the deleted shapes from a set", () => {
    const a = addShape(board, { type: "rect", x: 0, y: 0, w: 10, h: 10, color: "#112233" });
    const b = addShape(board, { type: "rect", x: 20, y: 0, w: 10, h: 10, color: "#112233" });
    const { result } = setup();
    act(() => result.current.select([a, b]));
    act(() => void deleteShape(board, a));
    expect(result.current.selectedIds).toEqual([b]);
    expect(local().selection).toEqual({ ids: [b] });
  });

  it("locks every shape of a group drag, and shows other people's group locks shape by shape", () => {
    const { result } = setup();
    act(() => void result.current.beginDrag(["s1", "s2"]));
    expect(local().dragging).toEqual({ ids: ["s1", "s2"], at: 1_000_000 });
    remote(7, { user: { name: "Grace", color: "#0044aa" }, dragging: { ids: ["t1", "t2"], at: 1_000_000 } });
    expect(result.current.locks).toEqual({ t1: { name: "Grace" }, t2: { name: "Grace" } });
  });

  it("refuses the whole drag of a mixed selection when another user holds any member, and names the holder", () => {
    const { result } = setup();
    remote(7, { user: { name: "Grace", color: "#0044aa" }, dragging: { ids: ["held"], at: 1_000_000 } });
    expect(result.current.lockedByOther(["free", "held"])).toEqual({ name: "Grace" });
    let ok = true;
    act(() => void (ok = result.current.beginDrag(["free", "held"])));
    expect(ok).toBe(false);
    expect(local().dragging).toBeUndefined(); // not even the free shape was locked
    act(() => void (ok = result.current.beginDrag(["free", "other"])));
    expect(ok).toBe(true);
  });

  it("clears dragging and stops the heartbeat on unmount", () => {
    const { result, unmount } = setup();
    act(() => void result.current.beginDrag("s1"));
    unmount();
    expect(local().dragging).toBeNull();
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1); // only Awareness's own interval may remain
  });
});
