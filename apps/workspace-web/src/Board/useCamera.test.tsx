import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fitCamera } from "./camera";
import { useCamera } from "./useCamera";

let notify: () => void = () => {};
let size = { width: 800, height: 500 };

class FakeObserver {
  constructor(cb: () => void) {
    notify = cb;
  }
  observe() {}
  disconnect() {}
}

// A stable ref: the hook re-runs its effect when the ref object changes.
const ref = {
  current: { getBoundingClientRect: () => ({ left: 0, top: 0, ...size }) } as unknown as SVGSVGElement,
};

beforeEach(() => {
  localStorage.clear();
  size = { width: 800, height: 500 };
  vi.stubGlobal("ResizeObserver", FakeObserver);
});
afterEach(() => vi.unstubAllGlobals());

const resize = (width: number, height: number) => {
  size = { width, height };
  act(() => notify());
};

describe("useCamera on window resize", () => {
  it("fits the start view again to the new window size", () => {
    const { result } = renderHook(() => useCamera("w1", ref));
    expect(result.current.camera).toEqual(fitCamera({ width: 800, height: 500 }));
    resize(400, 250);
    expect(result.current.camera).toEqual(fitCamera({ width: 400, height: 250 }));
    expect(result.current.size).toEqual({ width: 400, height: 250 });
  });

  it("keeps the centre of a view the user moved, and does not save the automatic change", () => {
    const { result } = renderHook(() => useCamera("w2", ref));
    act(() => result.current.actions.panBy(-200, -100)); // now looking elsewhere
    const before = result.current.camera;
    const saved = localStorage.getItem("workspace-camera:w2");
    resize(400, 300);
    const after = result.current.camera;
    expect(after.zoom).toBe(before.zoom);
    expect(after.x + 400 / 2 / after.zoom).toBeCloseTo(before.x + 800 / 2 / before.zoom);
    expect(after.y + 300 / 2 / after.zoom).toBeCloseTo(before.y + 500 / 2 / before.zoom);
    expect(localStorage.getItem("workspace-camera:w2")).toBe(saved);
  });

  it("does not move the view for a resize that reports the same size", () => {
    const { result } = renderHook(() => useCamera("w3", ref));
    const before = result.current.camera;
    resize(800, 500);
    expect(result.current.camera).toBe(before);
  });
});
