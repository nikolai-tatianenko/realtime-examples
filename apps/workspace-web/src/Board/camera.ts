import type { Point } from "./geometry";

/**
 * The local view of the board: the world point shown at the top-left corner of the surface and the zoom (screen
 * pixels per world unit). View state only: it is never written to the shared document.
 */
export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

/** The part of a `DOMRect` the maths needs. */
export type SurfaceRect = Pick<DOMRect, "left" | "top" | "width" | "height">;
/** The size of the surface in screen pixels. */
export type SurfaceSize = Pick<DOMRect, "width" | "height">;

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

/** The board a new visitor sees first: this world rectangle, fitted to the surface. */
export const INITIAL_VIEW = { width: 1600, height: 1000 } as const;

export const DEFAULT_CAMERA: Camera = { x: 0, y: 0, zoom: 1 };

const clampZoom = (zoom: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));

/** The world point under a pointer at (`clientX`, `clientY`). A surface with no size maps to the camera origin. */
export function screenToWorld(camera: Camera, rect: SurfaceRect, clientX: number, clientY: number): Point {
  if (rect.width <= 0 || rect.height <= 0) return { x: camera.x, y: camera.y };
  return { x: camera.x + (clientX - rect.left) / camera.zoom, y: camera.y + (clientY - rect.top) / camera.zoom };
}

/** The client position where a world point is drawn. The inverse of {@link screenToWorld}. */
export function worldToScreen(camera: Camera, rect: SurfaceRect, worldX: number, worldY: number): Point {
  return { x: rect.left + (worldX - camera.x) * camera.zoom, y: rect.top + (worldY - camera.y) * camera.zoom };
}

/** Zooms by `factor` (clamped to 0.1-8) and keeps the world point under the cursor where it is on screen. */
export function zoomAt(camera: Camera, rect: SurfaceRect, clientX: number, clientY: number, factor: number): Camera {
  if (!Number.isFinite(factor) || factor <= 0) return camera;
  const zoom = clampZoom(camera.zoom * factor);
  const anchor = screenToWorld(camera, rect, clientX, clientY);
  return { x: anchor.x - (clientX - rect.left) / zoom, y: anchor.y - (clientY - rect.top) / zoom, zoom };
}

/** Moves the content by (`dx`, `dy`) screen pixels, as if dragging the canvas. */
export function panBy(camera: Camera, dx: number, dy: number): Camera {
  return { ...camera, x: camera.x - dx / camera.zoom, y: camera.y - dy / camera.zoom };
}

/** The SVG `viewBox` that shows the part of the world the camera sees. */
export function viewBox(camera: Camera, size: SurfaceSize): string {
  return `${camera.x} ${camera.y} ${size.width / camera.zoom} ${size.height / camera.zoom}`;
}

/** The camera that shows the whole initial board; the default camera while the surface has no size yet. */
export function fitCamera(size: SurfaceSize): Camera {
  if (size.width <= 0 || size.height <= 0) return DEFAULT_CAMERA;
  return { x: 0, y: 0, zoom: clampZoom(Math.min(size.width / INITIAL_VIEW.width, size.height / INITIAL_VIEW.height)) };
}

/**
 * The camera after the surface changed from `from` to `to` pixels (a window resize, a panel opening). A camera that is
 * still the fitted start view is fitted again to the new size; any other view keeps the world point at the centre of
 * the surface where it was, so the content you were looking at stays in front of you instead of drifting off a corner.
 */
export function adaptCamera(camera: Camera, from: SurfaceSize, to: SurfaceSize): Camera {
  if (to.width <= 0 || to.height <= 0 || (from.width === to.width && from.height === to.height)) return camera;
  const fitted = fitCamera(from);
  if (camera.x === fitted.x && camera.y === fitted.y && Math.abs(camera.zoom - fitted.zoom) < 1e-9) {
    return fitCamera(to);
  }
  return {
    x: camera.x + (from.width - to.width) / (2 * camera.zoom),
    y: camera.y + (from.height - to.height) / (2 * camera.zoom),
    zoom: camera.zoom,
  };
}

const key = (workspace: string) => `workspace-camera:${workspace}`;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The camera this browser saved for the workspace, or `null` if there is none or it is unusable. */
export function loadCamera(workspace: string): Camera | null {
  try {
    const raw = localStorage.getItem(key(workspace));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Camera> | null;
    if (!v || !finite(v.x) || !finite(v.y) || !finite(v.zoom) || v.zoom < MIN_ZOOM || v.zoom > MAX_ZOOM) return null;
    return { x: v.x, y: v.y, zoom: v.zoom };
  } catch {
    return null;
  }
}

/** Remembers the camera for the workspace; silently does nothing when storage is blocked or full. */
export function saveCamera(workspace: string, camera: Camera): void {
  try {
    localStorage.setItem(key(workspace), JSON.stringify(camera));
  } catch {
    /* private mode or quota: the view just starts fitted next time */
  }
}

/** The camera whose view is centred on world point (`cx`, `cy`) at `zoom` (clamped to 0.1-8) on a surface of `size`. */
export function centerOn(size: SurfaceSize, cx: number, cy: number, zoom: number): Camera {
  const z = clampZoom(zoom);
  return { x: cx - size.width / (2 * z), y: cy - size.height / (2 * z), zoom: z };
}

/** The world point at the centre of the view of `camera` on a surface of `size`. */
export function centerOf(camera: Camera, size: SurfaceSize): Point {
  return { x: camera.x + size.width / (2 * camera.zoom), y: camera.y + size.height / (2 * camera.zoom) };
}
