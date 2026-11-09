import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  DEFAULT_CAMERA,
  INITIAL_VIEW,
  fitCamera,
  loadCamera,
  panBy,
  saveCamera,
  zoomAt,
  type Camera,
  type SurfaceSize,
} from "./camera";

/** What the board and the zoom controls can do to the local camera. */
export interface CameraActions {
  /** Moves the content by (`dx`, `dy`) screen pixels. */
  panBy(dx: number, dy: number): void;
  /** Zooms by `factor` around a client position, keeping the world point under it fixed. */
  zoomAt(clientX: number, clientY: number, factor: number): void;
  /** Zooms by `factor` around the centre of the surface. */
  zoomBy(factor: number): void;
  /** Shows the whole initial board again. */
  reset(): void;
}

/**
 * The local camera of one workspace: pan and zoom state kept in this browser only (never in the shared document) and
 * remembered per workspace in `localStorage`. The first render uses the default camera so server and client markup
 * agree; the saved or fitted camera is applied after mount.
 */
export function useCamera(workspace: string, surface: RefObject<SVGSVGElement | null>) {
  const [camera, setCamera] = useState<Camera>(DEFAULT_CAMERA);
  const [size, setSize] = useState<SurfaceSize>(INITIAL_VIEW);
  const latest = useRef<Camera>(DEFAULT_CAMERA);

  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setSize({ width: r.width, height: r.height });
      return r;
    };
    const initial = loadCamera(workspace) ?? fitCamera(measure());
    latest.current = initial;
    setCamera(initial);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [workspace, surface]);

  const actions = useMemo<CameraActions>(() => {
    const apply = (next: Camera) => {
      latest.current = next;
      setCamera(next);
      saveCamera(workspace, next);
    };
    const rect = () => surface.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: 0, height: 0 };
    return {
      panBy: (dx, dy) => apply(panBy(latest.current, dx, dy)),
      zoomAt: (x, y, factor) => apply(zoomAt(latest.current, rect(), x, y, factor)),
      zoomBy: (factor) => {
        const r = rect();
        apply(zoomAt(latest.current, r, r.left + r.width / 2, r.top + r.height / 2, factor));
      },
      reset: () => apply(fitCamera(rect())),
    };
  }, [workspace, surface]);

  return { camera, size, actions };
}
