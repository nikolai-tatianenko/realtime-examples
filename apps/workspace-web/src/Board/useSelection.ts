import type { DocSession } from "@realtime/collab-editor";
import { awarenessStateSchema, BOARD_LIMITS, type AwarenessState } from "@realtime/protocol";
import { lockedBy, observeShapes, type Board } from "@realtime/whiteboard";
import { useCallback, useEffect, useRef, useState } from "react";

type Awareness = DocSession["provider"]["awareness"];

/** How often a held drag refreshes its lock stamp; well inside the model's 5 s expiry. */
const HEARTBEAT_MS = 1000;
/** How often remote locks are re-checked for expiry while any exists. */
const EXPIRY_CHECK_MS = 1000;

/** Who is dragging a shape, by shape id. */
export type Locks = Record<string, { name: string }>;

/** One id, several ids, or nothing. */
export type IdTarget = string | readonly string[] | null;

const EMPTY: readonly string[] = [];

/** `target` as a list without duplicates, cut to the selection cap (awareness rejects a longer list). */
function toIds(target: IdTarget): string[] {
  if (target === null) return [];
  const list = typeof target === "string" ? [target] : target;
  return [...new Set(list)].slice(0, BOARD_LIMITS.maxSelection);
}

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * The local selection (a set of shape ids) and the advisory drag lock.
 *
 * The selection is published in awareness as `selection: { ids }` and the lock as `dragging: { ids, at }`, both at
 * most `BOARD_LIMITS.maxSelection` ids, so a group drag locks every shape it moves. The lock only decides whether the
 * UI lets you START a drag; the CRDT decides the final position if two users race anyway. Everything read from other
 * users is validated first.
 *
 * @param board The shared board; selected shapes that get deleted are deselected.
 * @param awareness Used to publish `selection` and `dragging` and to read other people's drags.
 * @returns `selectedIds` (in the order they were selected); `selectedId`, the id when exactly one shape is selected;
 *   `select` (one id, a list, or `null`); `toggle`; `beginDrag` (false, and nothing done, when someone else holds any
 *   of the shapes); `endDrag`; `lockedByOther` (the holder of any of the given shapes); and `locks`, the current locks
 *   held by others, for rendering outlines.
 */
export function useSelection(board: Board, awareness: Awareness) {
  const [selectedIds, setSelectedIds] = useState<readonly string[]>(EMPTY);
  const [locks, setLocks] = useState<Locks>({});
  const selectedRef = useRef<readonly string[]>(EMPTY);
  const dragIds = useRef<readonly string[] | null>(null);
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
    (ids: string | readonly string[]) => {
      const holder = lockedBy(validStates(), ids, awareness.clientID, Date.now());
      return holder ? { name: holder.name } : null;
    },
    [awareness, validStates],
  );

  const select = useCallback(
    (target: IdTarget) => {
      const ids = toIds(target);
      if (sameIds(ids, selectedRef.current)) return;
      selectedRef.current = ids.length === 0 ? EMPTY : ids;
      setSelectedIds(selectedRef.current);
      awareness.setLocalStateField("selection", ids.length === 0 ? null : { ids });
    },
    [awareness],
  );

  /** Adds `id` to the selection, or takes it out when it is in already. */
  const toggle = useCallback(
    (id: string) => {
      const current = selectedRef.current;
      select(current.includes(id) ? current.filter((s) => s !== id) : [...current, id]);
    },
    [select],
  );

  useEffect(
    () =>
      observeShapes(board, ({ deleted }) => {
        const current = selectedRef.current;
        if (current.some((id) => deleted.includes(id))) select(current.filter((id) => !deleted.includes(id)));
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
        for (const id of state.dragging.ids) {
          const holder = lockedBy(states, id, awareness.clientID, now);
          if (holder) next[id] = { name: holder.name };
        }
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
    if (dragIds.current) awareness.setLocalStateField("dragging", { ids: dragIds.current, at: Date.now() });
  }, [awareness]);

  const endDrag = useCallback(() => {
    if (heartbeat.current) clearInterval(heartbeat.current);
    heartbeat.current = null;
    if (dragIds.current === null) return;
    dragIds.current = null;
    awareness.setLocalStateField("dragging", null);
  }, [awareness]);

  const beginDrag = useCallback(
    (target: string | readonly string[]) => {
      const ids = toIds(target);
      if (ids.length === 0 || lockedByOther(ids)) return false;
      if (heartbeat.current) clearInterval(heartbeat.current);
      dragIds.current = ids;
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
      awareness.setLocalStateField("selection", null);
    },
    [awareness, endDrag],
  );

  const selectedId = selectedIds.length === 1 ? selectedIds[0]! : null;
  return { selectedIds, selectedId, select, toggle, beginDrag, endDrag, lockedByOther, locks };
}
