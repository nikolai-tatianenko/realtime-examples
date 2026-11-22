import type { DocSession } from "@realtime/collab-editor";
import { awarenessStateSchema, clampCoord, type Viewport } from "@realtime/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { centerOf, type Camera, type SurfaceSize } from "./camera";
import type { CameraActions } from "./useCamera";

type Awareness = DocSession["provider"]["awareness"];

/** How often the local view is published: five times a second is enough to follow a pan without flooding the room. */
export const VIEWPORT_INTERVAL_MS = 200;

/** Someone whose view can be followed. */
export interface Followable {
  clientId: number;
  name: string;
  color: string;
}

/** The view and the cause of a stop, so the board can say why it left a followed view. */
export interface Follow {
  /** People who publish a view, other than the local user. */
  people: Followable[];
  /** The person being followed, or `null`. */
  followingId: number | null;
  follow(clientId: number): void;
  stop(): void;
  /** The camera actions to give the board: any local pan, zoom or reset first stops following. */
  actions: CameraActions;
}

/**
 * Follow mode. Publishes the local view (centre point and zoom, at most 5 times a second) and, while following
 * someone, moves the local camera to theirs. Any local pan or zoom ends the following, so a person is never fighting
 * the screen. Everything read from awareness is validated, so a hostile viewport is ignored.
 *
 * @param awareness Where views are published and read.
 * @param camera The local camera, published when it changes (not while following, which would echo).
 * @param size The surface size, needed to turn a camera into a centre point.
 * @param raw The camera actions of {@link useCamera}.
 */
export function useFollow(awareness: Awareness, camera: Camera, size: SurfaceSize, raw: CameraActions): Follow {
  const [people, setPeople] = useState<Followable[]>([]);
  const [followingId, setFollowingId] = useState<number | null>(null);
  const following = useRef<number | null>(null);
  const rawActions = useRef(raw);
  rawActions.current = raw;

  const stop = useCallback(() => {
    following.current = null;
    setFollowingId(null);
  }, []);

  const follow = useCallback((clientId: number) => {
    following.current = clientId;
    setFollowingId(clientId);
  }, []);

  useEffect(() => {
    const read = () => {
      const list: Followable[] = [];
      let target: Viewport | null = null;
      for (const [clientId, state] of awareness.getStates()) {
        if (clientId === awareness.clientID) continue;
        const parsed = awarenessStateSchema.safeParse(state);
        if (!parsed.success || !parsed.data.user || !parsed.data.viewport) continue;
        list.push({ clientId, name: parsed.data.user.name, color: parsed.data.user.color });
        if (clientId === following.current) target = parsed.data.viewport;
      }
      list.sort((a, b) => a.clientId - b.clientId);
      setPeople((prev) => (JSON.stringify(prev) === JSON.stringify(list) ? prev : list));
      if (following.current !== null) {
        if (target) rawActions.current.centerOn(target.x, target.y, target.zoom);
        // The person left or stopped publishing a view: there is nothing left to follow.
        else stop();
      }
    };
    read();
    awareness.on("change", read);
    return () => awareness.off("change", read);
  }, [awareness, stop]);

  // Following someone starts from their current view, not from the next time they move.
  useEffect(() => {
    if (followingId === null) return;
    for (const [clientId, state] of awareness.getStates()) {
      const parsed = clientId === followingId ? awarenessStateSchema.safeParse(state) : null;
      if (parsed?.success && parsed.data.viewport) {
        const v = parsed.data.viewport;
        rawActions.current.centerOn(v.x, v.y, v.zoom);
      }
    }
  }, [awareness, followingId]);

  const lastSent = useRef(0);
  useEffect(() => {
    if (followingId !== null || size.width <= 0 || size.height <= 0) return;
    const send = () => {
      lastSent.current = Date.now();
      const c = centerOf(camera, size);
      awareness.setLocalStateField("viewport", { x: clampCoord(c.x), y: clampCoord(c.y), zoom: camera.zoom });
    };
    const wait = Math.max(0, lastSent.current + VIEWPORT_INTERVAL_MS - Date.now());
    const timer = setTimeout(send, wait);
    return () => clearTimeout(timer);
  }, [awareness, camera, size, followingId]);

  useEffect(() => () => awareness.setLocalStateField("viewport", null), [awareness]);

  const actions = useMemo<CameraActions>(
    () => ({
      panBy: (dx, dy) => (stop(), raw.panBy(dx, dy)),
      zoomAt: (x, y, f) => (stop(), raw.zoomAt(x, y, f)),
      zoomBy: (f) => (stop(), raw.zoomBy(f)),
      reset: () => (stop(), raw.reset()),
      centerOn: raw.centerOn,
    }),
    [raw, stop],
  );

  return { people, followingId, follow, stop, actions };
}
