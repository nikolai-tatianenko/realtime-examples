import type { DocSession } from "@realtime/collab-editor";
import { awarenessStateSchema, type AwarenessState } from "@realtime/protocol";
import { lockedBy, observeShapes, type Board } from "@realtime/whiteboard";
import { useCallback, useEffect, useRef, useState } from "react";

type Awareness = DocSession["provider"]["awareness"];

/** How often a held drag refreshes its lock stamp; well inside the model's 5 s expiry. */
const HEARTBEAT_MS = 1000;
/** How often remote locks are re-checked for expiry while any exists. */
const EXPIRY_CHECK_MS = 1000;

/** Who is dragging a shape, by shape id. */
export type Locks = Record<string, { name: string }>;

/**
 * The local selection and the advisory drag lock.
 *
 * The lock lives in awareness (`dragging: { id, at }`) and only decides whether the UI lets you START a drag; the CRDT
 * decides the final position if two users race anyway. Everything read from other users is validated first.
 *
 * @param board The shared board; a selected shape that gets deleted is deselected.
 * @param awareness Used to publish `selected` and `dragging` and to read other people's drags.
 * @returns `selectedId`; `select`; `beginDrag` (false, and nothing done, when someone else holds the shape);
 *   `endDrag`; `lockedByOther`; and `locks`, the current locks held by others, for rendering outlines.
 */
export function useSelection(board: Board, awareness: Awareness) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [locks, setLocks] = useState<Locks>({});
  const selectedRef = useRef<string | null>(null);
  const dragId = useRef<string | null>(null);
  const heartbeat = useRef<ReturnType<typeof setInterval> | null>(null);

  /** Other people's awareness states that pass validation. */
  const validStates = useCallback(() => {
    const states = new Map<number, AwarenessState>();
    for (const [id, state] of awareness.getStates()) {
      const parsed = awarenessStateSchema.safeParse(state);
      if (parsed.success) states.set(id, parsed.data);
    }
    return states;
  }, [awareness]);

  const lockedByOther = useCallback(
    (id: string) => {
      const holder = lockedBy(validStates(), id, awareness.clientID, Date.now());
      return holder ? { name: holder.name } : null;
    },
    [awareness, validStates],
  );

  const select = useCallback(
    (id: string | null) => {
      selectedRef.current = id;
      setSelectedId(id);
      awareness.setLocalStateField("selected", id);
    },
    [awareness],
  );

  useEffect(
    () =>
      observeShapes(board, ({ deleted }) => {
        if (selectedRef.current && deleted.includes(selectedRef.current)) select(null);
      }),
    [board, select],
  );

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      const states = validStates();
      const now = Date.now();
      const next: Locks = {};
      let any = false;
      for (const [clientId, state] of states) {
        if (clientId === awareness.clientID || !state.dragging) continue;
        any = true;
        const holder = lockedBy(states, state.dragging.id, awareness.clientID, now);
        if (holder) next[state.dragging.id] = { name: holder.name };
      }
      setLocks((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      // A holder that stopped sending leaves no awareness event behind, so look again until the stamp expires.
      if (any) timer = setTimeout(read, EXPIRY_CHECK_MS);
    };
    read();
    awareness.on("change", read);
    return () => {
      awareness.off("change", read);
      if (timer) clearTimeout(timer);
    };
  }, [awareness, validStates]);

  const stampDrag = useCallback(() => {
    if (dragId.current) awareness.setLocalStateField("dragging", { id: dragId.current, at: Date.now() });
  }, [awareness]);

  const endDrag = useCallback(() => {
    if (heartbeat.current) clearInterval(heartbeat.current);
    heartbeat.current = null;
    if (dragId.current === null) return;
    dragId.current = null;
    awareness.setLocalStateField("dragging", null);
  }, [awareness]);

  const beginDrag = useCallback(
    (id: string) => {
      if (lockedByOther(id)) return false;
      if (heartbeat.current) clearInterval(heartbeat.current);
      dragId.current = id;
      stampDrag();
      // The model counts 5 s from `at`, so a pointer held still must keep stamping or it would lose the lock.
      heartbeat.current = setInterval(stampDrag, HEARTBEAT_MS);
      return true;
    },
    [lockedByOther, stampDrag],
  );

  useEffect(
    () => () => {
      endDrag();
      awareness.setLocalStateField("selected", null);
    },
    [awareness, endDrag],
  );

  return { selectedId, select, beginDrag, endDrag, lockedByOther, locks };
}
