import type { DocSession } from "@realtime/collab-editor";
import { awarenessStateSchema, type Shape } from "@realtime/protocol";
import { observeShapes, readShapeById, readShapes, restoreShape, type Board } from "@realtime/whiteboard";
import { useCallback, useEffect, useRef, useState } from "react";
import { copy } from "../copy";

type Awareness = DocSession["provider"]["awareness"];

/** A message about a conflict. `copies` are the deleted shapes (one or several), for Restore. */
export interface Notice {
  id: string;
  kind: "deleted" | "moved";
  message: string;
  copies?: Shape[];
}

/** What the local user is doing, so the hook knows which remote deletes matter. */
export interface LocalActivity {
  awareness: Awareness;
  /** The shapes the user has selected, is dragging or resizing, or is editing the text of, right now. */
  current(): Array<string | null>;
  /** Selects a shape or several (the restored ones). */
  select(target: string | readonly string[] | null): void;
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

/** A pending lost-drag check: the position this user last wrote for each shape still being checked. */
interface Check {
  written: Map<string, WrittenPosition>;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Conflict notices. Delete wins over any concurrent edit, so when someone else deletes a shape this user was working on
 * a `deleted` notice offers Restore; when this user's drag ends and the shape ends up elsewhere (a concurrent drag won)
 * a `moved` notice says so. Everything is derived from the model and awareness, nothing is stored.
 *
 * The model gives remote deletes as ids only, so a copy of every shape is kept from the last read.
 *
 * @param board The shared board.
 * @param activity What the user is doing now, and how to select a shape.
 * @returns `notices`; `dismiss`; `restore` (new shapes, same look, selected); `touch` (the user just worked on a shape);
 *   `moveStarted` / `moveEnded` / `movesEnded` (bracket a drag of one shape or a group, so a lost one can be noticed).
 */
export function useNotices(board: Board, activity: LocalActivity) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const cache = useRef(new Map<string, Shape>());
  const touched = useRef(new Map<string, number>());
  const counter = useRef(0);
  /** Lost-drag checks waiting for their 500 ms, by shape id; the shapes of one group drag share one check. */
  const checks = useRef(new Map<string, Check>());
  const watch = useRef<{ ids: readonly string[]; stop(): void; peer: string | null } | null>(null);
  const activityRef = useRef(activity);
  activityRef.current = activity;

  const push = useCallback((notice: Omit<Notice, "id">) => {
    const next = { ...notice, id: String(++counter.current) };
    setNotices((prev) => [...prev, next].slice(-MAX_NOTICES));
  }, []);

  /** Takes `id` out of its pending check; the check itself goes when it has no shape left. */
  const cancelCheck = useCallback((id: string) => {
    const check = checks.current.get(id);
    if (!check) return;
    check.written.delete(id);
    checks.current.delete(id);
    if (check.written.size === 0) clearTimeout(check.timer);
  }, []);

  useEffect(() => {
    cache.current = new Map(readShapes(board).map((s) => [s.id, s]));
    const stop = observeShapes(board, ({ added, updated, deleted, local }) => {
      // The user's own write to a shape explains its position (a nudge, an undo): the pending lost-drag check is moot.
      if (local) for (const id of [...added, ...updated]) cancelCheck(id);
      if (!local) {
        const now = Date.now();
        const mine = new Set(activityRef.current.current());
        // One remote transaction (a multi-delete) gives one notice with every shape it took from this user.
        const copies: Shape[] = [];
        for (const id of deleted) {
          const at = touched.current.get(id);
          const recent = at !== undefined && now - at <= RECENT_MS;
          const shape = cache.current.get(id);
          if (shape && (mine.has(id) || recent)) copies.push(shape);
        }
        if (copies.length > 0) push({ kind: "deleted", message: copy.deletedNotice(copies.length), copies });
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
      for (const check of pending.values()) clearTimeout(check.timer);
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
      if (!notice?.copies?.length) return;
      const { copies } = notice;
      // One transaction: the Restore of several shapes is one undo step, and each comes back under a new id.
      const restored: string[] = [];
      board.doc.transact(() => {
        for (const shape of copies) restored.push(restoreShape(board, shape));
      }, board.origin);
      activityRef.current.select(restored.length === 1 ? restored[0]! : restored);
      dismiss(id);
    },
    [board, notices, dismiss],
  );

  const moveStarted = useCallback(
    (target: string | readonly string[]) => {
      const ids = typeof target === "string" ? [target] : target;
      for (const id of ids) cancelCheck(id); // a new drag of the same shape replaces the check of the last one
      watch.current?.stop();
      const { awareness } = activityRef.current;
      const state = { ids, peer: null as string | null, stop: () => awareness.off("change", read) };
      function read() {
        for (const [clientId, raw] of awareness.getStates()) {
          if (clientId === awareness.clientID) continue;
          const parsed = awarenessStateSchema.safeParse(raw); // untrusted
          const theirs = parsed.success ? parsed.data.dragging?.ids : undefined;
          if (parsed.success && theirs?.some((id) => ids.includes(id))) {
            state.peer = parsed.data.user?.name ?? state.peer;
          }
        }
      }
      read();
      awareness.on("change", read);
      watch.current = state;
    },
    [cancelCheck],
  );

  /**
   * Ends a drag of one shape or a group: 500 ms later, if any shape is not where this user last wrote it, one `moved`
   * notice names the peer (once, however many shapes they won). `written` is the last position per shape.
   */
  const movesEnded = useCallback(
    (written: ReadonlyMap<string, WrittenPosition>) => {
      const ids = [...written.keys()];
      const w = watch.current;
      const peer = w && ids.some((id) => w.ids.includes(id)) ? w.peer : null;
      if (w && ids.some((id) => w.ids.includes(id))) {
        w.stop();
        watch.current = null;
      }
      const moved = new Map([...written].filter(([, p]) => p.x !== undefined || p.y !== undefined));
      for (const id of ids) cancelCheck(id);
      if (moved.size === 0) return;
      const check: Check = {
        written: moved,
        timer: setTimeout(() => {
          for (const id of check.written.keys()) checks.current.delete(id);
          const lost = [...check.written].some(([id, pos]) => {
            const shape = readShapeById(board, id);
            return (
              !!shape && ((pos.x !== undefined && shape.x !== pos.x) || (pos.y !== undefined && shape.y !== pos.y))
            );
          });
          if (lost) push({ kind: "moved", message: copy.movedNotice(peer ?? copy.someone) });
        }, SETTLE_MS),
      };
      for (const id of moved.keys()) checks.current.set(id, check);
    },
    [board, push, cancelCheck],
  );

  /** {@link movesEnded} for a drag of one shape. */
  const moveEnded = useCallback(
    (id: string, written: WrittenPosition) => movesEnded(new Map([[id, written]])),
    [movesEnded],
  );

  return { notices, dismiss, restore, touch, moveStarted, moveEnded, movesEnded };
}
