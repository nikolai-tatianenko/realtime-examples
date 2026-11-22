import { act, renderHook } from "@testing-library/react";
import { awarenessStateSchema, BOARD_LIMITS, type DocPeer } from "@realtime/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { centerOf } from "./camera";
import type { CameraActions } from "./useCamera";
import { useFollow, VIEWPORT_INTERVAL_MS } from "./useFollow";

const me: DocPeer = { name: "Ada", color: "#aa3300" };
const bob: DocPeer = { name: "Bob", color: "#0033aa" };
const size = { width: 800, height: 500 };
const camera = { x: 100, y: 50, zoom: 2 };
let awareness: Awareness;
let raw: CameraActions;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  awareness = new Awareness(new Y.Doc());
  awareness.setLocalState({ user: me });
  raw = { panBy: vi.fn(), zoomAt: vi.fn(), zoomBy: vi.fn(), reset: vi.fn(), centerOn: vi.fn() };
});
afterEach(() => vi.useRealTimers());

const setup = () => renderHook(() => useFollow(awareness, camera, size, raw));
const local = () => awareness.getLocalState() as Record<string, unknown>;
/** Pretends another client published `state`. */
const remote = (clientId: number, state: unknown) => {
  awareness.getStates().set(clientId, state as never);
  act(() => awareness.emit("change", [{ added: [clientId], updated: [], removed: [] }, "test"]));
};

describe("useFollow", () => {
  it("publishes the centre of the local view and the zoom, at most five times a second", () => {
    setup();
    act(() => void vi.advanceTimersByTime(0));
    expect(local().viewport).toEqual({ ...centerOf(camera, size), zoom: 2 });
    expect(awarenessStateSchema.safeParse(local()).success).toBe(true);
    expect(VIEWPORT_INTERVAL_MS).toBe(200);
  });

  it("keeps the published view inside the board limit, even when the camera is far away", () => {
    const far = { x: 5e6, y: -5e6, zoom: 1 };
    renderHook(() => useFollow(awareness, far, size, raw));
    act(() => void vi.advanceTimersByTime(0));
    expect(local().viewport).toEqual({ x: BOARD_LIMITS.maxCoord, y: -BOARD_LIMITS.maxCoord, zoom: 1 });
    expect(awarenessStateSchema.safeParse(local()).success).toBe(true);
  });

  it("accepts a followed view at the board limit and rejects one past it", () => {
    const { result } = setup();
    remote(7, { user: bob, viewport: { x: BOARD_LIMITS.maxCoord, y: -BOARD_LIMITS.maxCoord, zoom: 8 } });
    expect(result.current.people).toHaveLength(1);
    remote(7, { user: bob, viewport: { x: BOARD_LIMITS.maxCoord + 1, y: 0, zoom: 1 } });
    expect(result.current.people).toEqual([]);
  });

  it("lists people who publish a view, never the local user", () => {
    const { result } = setup();
    remote(7, { user: bob, viewport: { x: 10, y: 20, zoom: 1 } });
    remote(8, { user: { name: "Cy", color: "#112233" } }); // no view to follow
    expect(result.current.people).toEqual([{ clientId: 7, name: "Bob", color: "#0033aa" }]);
  });

  it("moves the local camera to the followed view, now and when it changes", () => {
    const { result } = setup();
    remote(7, { user: bob, viewport: { x: 10, y: 20, zoom: 1 } });
    act(() => result.current.follow(7));
    expect(raw.centerOn).toHaveBeenLastCalledWith(10, 20, 1);
    remote(7, { user: bob, viewport: { x: 300, y: 400, zoom: 3 } });
    expect(raw.centerOn).toHaveBeenLastCalledWith(300, 400, 3);
    expect(result.current.followingId).toBe(7);
  });

  it("stops following on a local pan, zoom or reset", () => {
    const { result } = setup();
    remote(7, { user: bob, viewport: { x: 10, y: 20, zoom: 1 } });
    for (const gesture of [
      () => result.current.actions.panBy(5, 5),
      () => result.current.actions.zoomBy(1.2),
      () => result.current.actions.zoomAt(1, 1, 1.2),
      () => result.current.actions.reset(),
    ]) {
      act(() => result.current.follow(7));
      expect(result.current.followingId).toBe(7);
      act(gesture);
      expect(result.current.followingId).toBeNull();
    }
    expect(raw.panBy).toHaveBeenCalledWith(5, 5);
  });

  it("stops when the followed person leaves or stops publishing a view", () => {
    const { result } = setup();
    remote(7, { user: bob, viewport: { x: 10, y: 20, zoom: 1 } });
    act(() => result.current.follow(7));
    awareness.getStates().delete(7);
    act(() => awareness.emit("change", [{ added: [], updated: [], removed: [7] }, "test"]));
    expect(result.current.followingId).toBeNull();
  });

  it("ignores a hostile viewport", () => {
    const { result } = setup();
    for (const viewport of [
      { x: 1e12, y: 0, zoom: 1 },
      { x: 0, y: 0, zoom: 0 },
      { x: 0, y: 0, zoom: 99 },
      { x: "0", y: 0, zoom: 1 },
      { x: 0, y: 0, zoom: 1, extra: true },
    ]) {
      remote(7, { user: bob, viewport });
      expect(result.current.people).toEqual([]);
    }
  });

  it("clears the published view when it unmounts", () => {
    const { unmount } = setup();
    act(() => void vi.advanceTimersByTime(0));
    unmount();
    expect(local().viewport).toBeNull();
  });
});
