import type { DocSession } from "@realtime/collab-editor";
import { awarenessStateSchema, type Shape } from "@realtime/protocol";
import { observeShapes, readShapeById, readShapes, restoreShape, type Board } from "@realtime/whiteboard";
import { useCallback, useEffect, useRef, useState } from "react";
import { copy } from "../copy";

type Awareness = DocSession["provider"]["awareness"];

/** A message about a conflict. `copy` is the deleted shape, for Restore. */
export interface Notice {
  id: string;
  kind: "deleted" | "moved";
  message: string;
  copy?: Shape;
}

/** What the local user is doing, so the hook knows which remote deletes matter. */
export interface LocalActivity {
  awareness: Awareness;
  /** The shapes the user has selected, is dragging or resizing, or is editing the text of, right now. */
  current(): Array<string | null>;
  /** Selects a shape (the restored one). */
  select(id: string | null): void;
}

/** The position this user last wrote at the end of a drag; an axis they never wrote is left out. */
export interface WrittenPosition {
  x?: number;
  y?: number;
}

/** At most this many notices are kept; the oldest is dropped, so a peer deleting many shapes cannot grow the queue. */
export const MAX_NOTICES = 5;
/** A shape the user touched this recently still counts as theirs when it is deleted. */
const RECENT_MS = 2000;
/** How long after a drag ends in-flight remote writes may still land. */
const SETTLE_MS = 500;

/**
 * Conflict notices. Delete wins over any concurrent edit, so when someone else deletes a shape this user was working on
 * a `deleted` notice offers Restore; when this user's drag ends and the shape ends up elsewhere (a concurrent drag won)
 * a `moved` notice says so. Everything is derived from the model and awareness, nothing is stored.
 *
 * The model gives remote deletes as ids only, so a copy of every shape is kept from the last read.
 *
 * @param board The shared board.
 * @param activity What the user is doing now, and how to select a shape.
 * @returns `notices`; `dismiss`; `restore` (a new shape, same look, selected); `touch` (the user just worked on a shape);
 *   `moveStarted` / `moveEnded` (bracket a drag, so a lost one can be noticed).
 */
export function useNotices(board: Board, activity: LocalActivity) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const cache = useRef(new Map<string, Shape>());
  const touched = useRef(new Map<string, number>());
  const counter = useRef(0);
  /** Lost-drag checks waiting for their 500 ms, by shape id. */
  const checks = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const watch = useRef<{ id: string; stop(): void; peer: string | null } | null>(null);
  const activityRef = useRef(activity);
  activityRef.current = activity;

  const push = useCallback((notice: Omit<Notice, "id">) => {
    const next = { ...notice, id: String(++counter.current) };
    setNotices((prev) => [...prev, next].slice(-MAX_NOTICES));
  }, []);

  const cancelCheck = useCallback((id: string) => {
    const timer = checks.current.get(id);
    if (timer === undefined) return;
    clearTimeout(timer);
    checks.current.delete(id);
  }, []);

  useEffect(() => {
    cache.current = new Map(readShapes(board).map((s) => [s.id, s]));
    const stop = observeShapes(board, ({ added, updated, deleted, local }) => {
      // The user's own write to a shape explains its position (a nudge, an undo): the pending lost-drag check is moot.
      if (local) for (const id of [...added, ...updated]) cancelCheck(id);
      if (!local) {
        const now = Date.now();
        const mine = new Set(activityRef.current.current());
        for (const id of deleted) {
          const at = touched.current.get(id);
          const recent = at !== undefined && now - at <= RECENT_MS;
          const shape = cache.current.get(id);
          if (shape && (mine.has(id) || recent)) push({ kind: "deleted", message: copy.deletedNotice, copy: shape });
        }
      }
      for (const id of deleted) {
        touched.current.delete(id);
        cache.current.delete(id);
      }
      // Only the shapes that changed are read again; a drag writes about 30 times a second.
      for (const id of [...added, ...updated]) {
        const shape = readShapeById(board, id);
        if (shape) cache.current.set(id, shape);
        else cache.current.delete(id);
      }
    });
    const pending = checks.current;
    return () => {
      stop();
      for (const t of pending.values()) clearTimeout(t);
      pending.clear();
      watch.current?.stop();
      watch.current = null;
    };
  }, [board, push, cancelCheck]);

  const touch = useCallback((id: string) => {
    const now = Date.now();
    for (const [other, at] of touched.current) if (now - at > RECENT_MS) touched.current.delete(other);
    touched.current.set(id, now);
  }, []);

  const dismiss = useCallback((id: string) => setNotices((prev) => prev.filter((n) => n.id !== id)), []);

  const restore = useCallback(
    (id: string) => {
      const notice = notices.find((n) => n.id === id);
      if (!notice?.copy) return;
      const restored = restoreShape(board, notice.copy);
      activityRef.current.select(restored);
      dismiss(id);
    },
    [board, notices, dismiss],
  );

  const moveStarted = useCallback(
    (id: string) => {
      cancelCheck(id); // a new drag of the same shape replaces the check of the last one
      watch.current?.stop();
      const { awareness } = activityRef.current;
      const state = { id, peer: null as string | null, stop: () => awareness.off("change", read) };
      function read() {
        for (const [clientId, raw] of awareness.getStates()) {
          if (clientId === awareness.clientID) continue;
          const parsed = awarenessStateSchema.safeParse(raw); // untrusted
          if (parsed.success && parsed.data.dragging?.id === id) state.peer = parsed.data.user?.name ?? state.peer;
        }
      }
      read();
      awareness.on("change", read);
      watch.current = state;
    },
    [cancelCheck],
  );

  const moveEnded = useCallback(
    (id: string, written: WrittenPosition) => {
      const peer = watch.current?.id === id ? watch.current.peer : null;
      if (watch.current?.id === id) {
        watch.current.stop();
        watch.current = null;
      }
      if (written.x === undefined && written.y === undefined) return;
      cancelCheck(id);
      const timer = setTimeout(() => {
        checks.current.delete(id);
        const shape = readShapes(board).find((s) => s.id === id);
        if (!shape) return;
        const lost =
          (written.x !== undefined && shape.x !== written.x) || (written.y !== undefined && shape.y !== written.y);
        if (lost) push({ kind: "moved", message: copy.movedNotice(peer ?? copy.someone) });
      }, SETTLE_MS);
      checks.current.set(id, timer);
    },
    [board, push, cancelCheck],
  );

  return { notices, dismiss, restore, touch, moveStarted, moveEnded };
}
