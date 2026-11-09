import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CAMERA,
  adaptCamera,
  MAX_ZOOM,
  MIN_ZOOM,
  fitCamera,
  loadCamera,
  panBy,
  saveCamera,
  screenToWorld,
  viewBox,
  worldToScreen,
  zoomAt,
  type Camera,
} from "./camera";

const rect = { left: 100, top: 50, width: 800, height: 500 };

describe("screen and world coordinates", () => {
  it.each([0.1, 0.5, 1, 2.5, 8])("round-trips at zoom %s", (zoom) => {
    const camera: Camera = { x: -340, y: 128.5, zoom };
    const world = screenToWorld(camera, rect, 433, 217);
    const back = worldToScreen(camera, rect, world.x, world.y);
    expect(back.x).toBeCloseTo(433, 9);
    expect(back.y).toBeCloseTo(217, 9);
  });

  it("maps the top-left corner of the surface to the camera origin", () => {
    expect(screenToWorld({ x: 30, y: 40, zoom: 2 }, rect, 100, 50)).toEqual({ x: 30, y: 40 });
    expect(screenToWorld({ x: 30, y: 40, zoom: 2 }, rect, 300, 250)).toEqual({ x: 130, y: 140 });
  });

  it("maps a zero-size surface to the camera origin", () => {
    const empty = { left: 0, top: 0, width: 0, height: 0 };
    expect(screenToWorld({ x: 5, y: 6, zoom: 2 }, empty, 40, 40)).toEqual({ x: 5, y: 6 });
  });
});

describe("zoomAt", () => {
  it("keeps the world point under the cursor fixed", () => {
    const camera: Camera = { x: 10, y: -20, zoom: 1.3 };
    const before = screenToWorld(camera, rect, 640, 420);
    const next = zoomAt(camera, rect, 640, 420, 1.7);
    const after = screenToWorld(next, rect, 640, 420);
    expect(next.zoom).toBeCloseTo(1.3 * 1.7, 9);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  it("clamps at both limits and still keeps the anchor fixed", () => {
    const camera: Camera = { x: 0, y: 0, zoom: 7 };
    const before = screenToWorld(camera, rect, 500, 300);
    const max = zoomAt(camera, rect, 500, 300, 100);
    expect(max.zoom).toBe(MAX_ZOOM);
    expect(screenToWorld(max, rect, 500, 300).x).toBeCloseTo(before.x, 9);
    expect(zoomAt({ x: 0, y: 0, zoom: 0.2 }, rect, 500, 300, 0.001).zoom).toBe(MIN_ZOOM);
  });

  it("ignores a factor that is not a positive finite number", () => {
    expect(zoomAt(DEFAULT_CAMERA, rect, 0, 0, Number.NaN)).toEqual(DEFAULT_CAMERA);
    expect(zoomAt(DEFAULT_CAMERA, rect, 0, 0, -2)).toEqual(DEFAULT_CAMERA);
  });
});

describe("panBy", () => {
  it("moves the content with the pointer, whatever the zoom", () => {
    const camera: Camera = { x: 100, y: 100, zoom: 2 };
    const next = panBy(camera, 40, -20);
    expect(next).toEqual({ x: 80, y: 110, zoom: 2 });
    // the world point that was under (200, 200) is now under (240, 180)
    const world = screenToWorld(camera, rect, 200, 200);
    const moved = worldToScreen(next, rect, world.x, world.y);
    expect(moved.x).toBeCloseTo(240, 9);
    expect(moved.y).toBeCloseTo(180, 9);
  });
});

describe("viewBox", () => {
  it("is the visible world rectangle", () => {
    expect(viewBox({ x: 10, y: 20, zoom: 2 }, rect)).toBe("10 20 400 250");
    expect(viewBox(DEFAULT_CAMERA, { width: 1600, height: 1000 })).toBe("0 0 1600 1000");
  });
});

describe("fitCamera", () => {
  it("shows the whole initial board in the surface", () => {
    expect(fitCamera({ width: 800, height: 500 })).toEqual({ x: 0, y: 0, zoom: 0.5 });
  });

  it("falls back to the default for a surface with no size", () => {
    expect(fitCamera({ width: 0, height: 0 })).toEqual(DEFAULT_CAMERA);
  });
});

describe("saved camera", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("round-trips per workspace", () => {
    saveCamera("a", { x: 1, y: 2, zoom: 3 });
    expect(loadCamera("a")).toEqual({ x: 1, y: 2, zoom: 3 });
    expect(loadCamera("b")).toBeNull();
  });

  it("rejects corrupt or hostile values", () => {
    localStorage.setItem("workspace-camera:a", "not json");
    expect(loadCamera("a")).toBeNull();
    localStorage.setItem("workspace-camera:a", JSON.stringify({ x: 1, y: 2, zoom: 0 }));
    expect(loadCamera("a")).toBeNull();
    localStorage.setItem("workspace-camera:a", JSON.stringify({ x: "1", y: 2, zoom: 1 }));
    expect(loadCamera("a")).toBeNull();
  });

  it("does not throw when storage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(loadCamera("a")).toBeNull();
    expect(() => saveCamera("a", DEFAULT_CAMERA)).not.toThrow();
  });
});

describe("adaptCamera", () => {
  const from = { width: 1000, height: 600 };

  it("fits the start view again to the new window", () => {
    const fitted = fitCamera(from);
    expect(adaptCamera(fitted, from, { width: 500, height: 400 })).toEqual(fitCamera({ width: 500, height: 400 }));
  });

  it("keeps the world point at the centre of the surface for a view the user moved", () => {
    const camera: Camera = { x: 300, y: -120, zoom: 2 };
    const to = { width: 600, height: 900 };
    const centre = (c: Camera, size: { width: number; height: number }) => ({
      x: c.x + size.width / 2 / c.zoom,
      y: c.y + size.height / 2 / c.zoom,
    });
    const next = adaptCamera(camera, from, to);
    expect(next.zoom).toBe(2);
    expect(centre(next, to).x).toBeCloseTo(centre(camera, from).x, 9);
    expect(centre(next, to).y).toBeCloseTo(centre(camera, from).y, 9);
  });

  it("keeps the content in view after a large shrink (the old top-left anchor could push it off screen)", () => {
    const camera: Camera = { x: 0, y: 0, zoom: 2 }; // looking at the world point (250, 150) in the middle
    const to = { width: 200, height: 100 };
    const next = adaptCamera(camera, from, to);
    expect(next.x + to.width / 2 / next.zoom).toBeCloseTo(250);
    expect(next.y + to.height / 2 / next.zoom).toBeCloseTo(150);
  });

  it("changes nothing when the size is the same or the new size is empty", () => {
    const camera: Camera = { x: 5, y: 6, zoom: 1.5 };
    expect(adaptCamera(camera, from, from)).toBe(camera);
    expect(adaptCamera(camera, from, { width: 0, height: 0 })).toBe(camera);
  });
});
