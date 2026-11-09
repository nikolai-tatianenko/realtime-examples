import type { DocSession } from "@realtime/collab-editor";
import { awarenessStateSchema, type DocPeer, type Shape, type Tool } from "@realtime/protocol";
import {
  addShape,
  bringToFront,
  copyShapes,
  deleteShape,
  observeShapes,
  pasteShapes,
  readShapes,
  setNoteText,
  splitStroke,
  updateShape,
  type Board,
  type ShapePatch,
} from "@realtime/whiteboard";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  WORLD_MAX,
  WORLD_MIN,
  changedKeys,
  hitTest,
  moveShapePatch,
  normalizeRect,
  resizeShapePatch,
  reuseShapes,
  strokeToShape,
  type HandleId,
  type Point,
} from "./geometry";
import { cycleSelection, type ShortcutAction } from "./shortcuts";
import { useNotices, type LocalActivity, type WrittenPosition } from "./useNotices";
import { useSelection } from "./useSelection";

type Awareness = DocSession["provider"]["awareness"];

/** A shape being dragged out; it is local until the pointer is released. */
export type DraftShape = Omit<Shape, "id" | "z">;

/** Another person's pointer, already validated. */
export interface RemotePointer {
  /** The awareness client id, for React keys. */
  id: number;
  name: string;
  color: string;
  x: number;
  y: number;
  /** The tool they have picked, or `null` when they have not published one. */
  tool: Tool | null;
}

/** A shape another person has selected, already validated. */
export interface PeerSelection {
  /** The awareness client id, for React keys. */
  clientId: number;
  shapeId: string;
  name: string;
  color: string;
}

/** Pointer handlers in world coordinates; the view converts from client pixels. */
export interface BoardHandlers {
  /** `handle` is the resize handle under the pointer, when there is one. */
  onPointerDown(p: Point, handle?: HandleId): void;
  onPointerMove(p: Point): void;
  onPointerUp(p: Point): void;
  onPointerLeave(): void;
  /** The browser took the gesture over, capture was lost or the window blurred: drop the drag, commit nothing. */
  onPointerCancel(): void;
  /** A shortcut from the key map (never sent from a text field). Returns true when it did something. */
  onAction(action: ShortcutAction): boolean;
}

/** Smallest drag, in screen pixels, that counts as drawing or moving a shape rather than a click. */
const MIN_DRAG_PX = 3;
/** How far a duplicate, or a paste with no pointer position, lands from the original, in world units. */
const COPY_OFFSET = 20;
/** How far each repeated paste at the same spot moves, so the copies do not hide each other. */
const PASTE_STEP = 20;
/** At most 30 pointer updates per second (rounded up so a 1 s window never holds 31). */
const POINTER_INTERVAL_MS = Math.ceil(1000 / 30);
/** Live move and resize writes go out at most this often; the last one always lands. */
const WRITE_INTERVAL_MS = 33;
const NOTE_SIZE = { w: 240, h: 140 };

/** A move or resize of an existing shape, with the shape as it was when the gesture began. */
type Gesture = { id: string; start: Point; orig: Shape; written: Set<string>; lastWritten: WrittenPosition } & (
  | { kind: "move" }
  | { kind: "resize"; handle: HandleId }
);

type Drag = { kind: "pen"; points: number[] } | { kind: "rect" | "ellipse" | "arrow"; start: Point };

function draftFor(kind: "rect" | "ellipse" | "arrow", a: Point, b: Point, color: string): DraftShape {
  if (kind === "arrow") return { type: "arrow", x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y, color };
  return { type: kind, ...normalizeRect(a, b), color };
}

/**
 * The whiteboard's state and behaviour: shapes read from the model, the active tool, the stroke or shape being drawn,
 * remote pointers from awareness, and the pointer handlers. Rendering lives in `BoardView`.
 * @param board The shared board.
 * @param awareness Used to publish this user's pointer and tool and to read other people's pointers.
 * @param me The local user; their colour is the colour of what they draw.
 * @param zoom The camera zoom: a drag must travel 3 screen pixels, which is `3 / zoom` world units.
 */
export function useBoard(board: Board, awareness: Awareness, me: DocPeer, zoom = 1) {
  const [shapes, setShapes] = useState<Shape[]>(() => readShapes(board));
  const [tool, setToolState] = useState<Tool>("select");
  const [draftStroke, setDraftStroke] = useState<number[] | null>(null);
  const [draftShape, setDraftShape] = useState<DraftShape | null>(null);
  const [pointers, setPointers] = useState<RemotePointer[]>([]);
  const [peerSelections, setPeerSelections] = useState<PeerSelection[]>([]);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const gesture = useRef<Gesture | null>(null);
  /** A press on a shape that has not moved far enough to count as a drag yet; a click never becomes a gesture. */
  const candidate = useRef<Gesture | null>(null);
  /** The undo manager's `captureTimeout` before the running gesture raised it. */
  const savedCaptureTimeout = useRef(0);
  const shapesRef = useRef(shapes);
  shapesRef.current = shapes;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  /** Copied shapes, kept in memory only (never in storage or the shared document). */
  const clipboard = useRef<Shape[]>([]);
  /** The last pointer position in world units, where Paste lands; `null` before the pointer has been on the board. */
  const lastPointer = useRef<Point | null>(null);
  /** The previous paste, so pasting again at the same spot steps along. */
  const lastPaste = useRef<{ at: Point; count: number } | null>(null);
  const [historyState, setHistory] = useState({ canUndo: false, canRedo: false });
  // What the user is doing, read lazily by the notices. `useNotices` is called before `useSelection` and before the
  // gesture observer below, so its remote-delete check runs first, while the deleted shape is still selected/dragged.
  const latest = useRef<{ selectedId: string | null; editingId: string | null; select(id: string | null): void }>({
    selectedId: null,
    editingId: null,
    select: () => {},
  });
  const activity = useMemo<LocalActivity>(
    () => ({
      awareness,
      current: () => [latest.current.selectedId, latest.current.editingId, gesture.current?.id ?? null],
      select: (id) => latest.current.select(id),
    }),
    [awareness],
  );
  const notices = useNotices(board, activity);
  const { touch, moveStarted, moveEnded } = notices;
  const selection = useSelection(board, awareness);
  const { selectedId, select, beginDrag, endDrag, lockedByOther } = selection;
  latest.current = { selectedId, editingId: editingNoteId, select };

  useEffect(() => {
    // Unchanged shapes keep their object, so a move of one shape re-renders only that shape.
    const read = () => setShapes((prev) => reuseShapes(prev, readShapes(board)));
    read();
    return observeShapes(board, read);
  }, [board]);

  useEffect(() => {
    awareness.setLocalStateField("tool", tool);
  }, [awareness, tool]);

  useEffect(() => {
    const read = () => {
      const next: RemotePointer[] = [];
      const selections: PeerSelection[] = [];
      for (const [id, state] of awareness.getStates()) {
        if (id === awareness.clientID) continue;
        const parsed = awarenessStateSchema.safeParse(state);
        if (!parsed.success || !parsed.data.user) continue;
        const { user, pointer, selected, tool } = parsed.data;
        if (pointer) next.push({ id, ...user, ...pointer, tool: tool ?? null });
        if (selected) selections.push({ clientId: id, shapeId: selected, ...user });
      }
      setPointers(next);
      setPeerSelections((prev) => (JSON.stringify(prev) === JSON.stringify(selections) ? prev : selections));
    };
    read();
    awareness.on("change", read);
    return () => awareness.off("change", read);
  }, [awareness]);

  // Throttled pointer publishing: the first move goes out at once, later ones at most every 1/30 s, the last one wins.
  const lastSent = useRef(0);
  const pending = useRef<Point | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    timer.current = null;
    if (!pending.current) return;
    lastSent.current = Date.now();
    awareness.setLocalStateField("pointer", pending.current);
    pending.current = null;
  }, [awareness]);
  const publishPointer = useCallback(
    (p: Point) => {
      lastPointer.current = p;
      pending.current = p;
      if (timer.current) return;
      const wait = POINTER_INTERVAL_MS - (Date.now() - lastSent.current);
      if (wait <= 0) flush();
      else timer.current = setTimeout(flush, wait);
    },
    [flush],
  );
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      pending.current = null;
      awareness.setLocalStateField("pointer", null);
    },
    [awareness],
  );

  // Throttled live writes: the first goes out at once, later ones at most every 33 ms, and the last one lands.
  const write = useRef<{
    pending: { id: string; patch: ShapePatch } | null;
    last: number;
    timer: ReturnType<typeof setTimeout> | null;
  }>({ pending: null, last: 0, timer: null });
  const cancelWrite = useCallback(() => {
    const w = write.current;
    if (w.timer) clearTimeout(w.timer);
    w.timer = null;
    w.pending = null;
  }, []);
  const flushWrite = useCallback(() => {
    const w = write.current;
    const pending = w.pending;
    cancelWrite();
    if (!pending) return;
    w.last = Date.now();
    updateShape(board, pending.id, pending.patch);
  }, [board, cancelWrite]);
  const writeLive = (id: string, patch: ShapePatch) => {
    const w = write.current;
    w.pending = { id, patch };
    if (w.timer) return;
    const wait = WRITE_INTERVAL_MS - (Date.now() - w.last);
    if (wait <= 0) flushWrite();
    else w.timer = setTimeout(flushWrite, wait);
  };

  /** Ends a move or resize and frees the lock. `commit` also writes the position still waiting in the throttle. */
  const endGesture = useCallback(
    (commit: boolean) => {
      const g = gesture.current;
      if (!g) return;
      if (commit) flushWrite();
      else cancelWrite();
      gesture.current = null;
      if (commit) touch(g.id); // a gesture ended by a delete must not mark the dead id as touched
      if (g.kind === "move") moveEnded(g.id, commit ? g.lastWritten : {});
      board.undo.captureTimeout = savedCaptureTimeout.current;
      board.undo.stopCapturing();
      endDrag();
    },
    [board, cancelWrite, endDrag, flushWrite, touch, moveEnded],
  );

  useEffect(() => () => endGesture(false), [endGesture]);

  // Delete wins: when someone else deletes the shape being moved or resized, the gesture ends (the notice is made by
  // `useNotices`, which saw the delete first), so nothing keeps publishing a drag on a dead id.
  useEffect(
    () =>
      observeShapes(board, ({ deleted, local }) => {
        if (local) return;
        if (candidate.current && deleted.includes(candidate.current.id)) candidate.current = null;
        if (gesture.current && deleted.includes(gesture.current.id)) endGesture(false);
      }),
    [board, endGesture],
  );

  // Undo and redo availability comes from the undo manager's events, not from polling.
  useEffect(() => {
    const update = () => {
      const next = { canUndo: board.undo.undoStack.length > 0, canRedo: board.undo.redoStack.length > 0 };
      setHistory((prev) => (prev.canUndo === next.canUndo && prev.canRedo === next.canRedo ? prev : next));
    };
    update();
    const { undo } = board;
    undo.on("stack-item-added", update);
    undo.on("stack-item-popped", update);
    undo.on("stack-cleared", update);
    return () => {
      undo.off("stack-item-added", update);
      undo.off("stack-item-popped", update);
      undo.off("stack-cleared", update);
    };
  }, [board]);

  const setTool = useCallback(
    (next: Tool) => {
      endGesture(false);
      candidate.current = null;
      drag.current = null;
      setDraftStroke(null);
      setDraftShape(null);
      setEditingNoteId(null);
      if (next !== "select") select(null);
      setToolState(next);
    },
    [endGesture, select],
  );

  /** Where the pointer was when the running gesture last wrote. */
  const lastGesturePoint = useRef<Point | null>(null);
  const startGesture = (next: Gesture) => {
    if (!beginDrag(next.id)) return;
    board.undo.stopCapturing(); // one gesture is one undo step...
    savedCaptureTimeout.current = board.undo.captureTimeout;
    board.undo.captureTimeout = Infinity; // ...even when the pointer rests for more than the capture window
    gesture.current = next;
    lastGesturePoint.current = null;
    touch(next.id);
    if (next.kind === "move") moveStarted(next.id);
  };

  const onPointerDown = (p: Point, handle?: HandleId) => {
    publishPointer(p);
    if (tool === "select") {
      const current = shapesRef.current;
      const selected = handle && current.find((s) => s.id === selectedId);
      if (handle) {
        // A handle press never selects or moves; pen strokes have no resize.
        if (selected && selected.type !== "pen") {
          candidate.current = {
            kind: "resize",
            id: selected.id,
            handle,
            start: p,
            orig: selected,
            written: new Set(),
            lastWritten: {},
          };
        }
        return;
      }
      const hit = hitTest(current, p.x, p.y);
      select(hit);
      const shape = current.find((s) => s.id === hit);
      if (shape)
        candidate.current = { kind: "move", id: shape.id, start: p, orig: shape, written: new Set(), lastWritten: {} };
    } else if (tool === "pen") {
      drag.current = { kind: "pen", points: [p.x, p.y] };
      setDraftStroke([p.x, p.y]);
    } else if (tool === "rect" || tool === "ellipse" || tool === "arrow") {
      drag.current = { kind: tool, start: p };
    }
  };

  const onPointerMove = (p: Point) => {
    publishPointer(p);
    const c = candidate.current;
    const minDrag = MIN_DRAG_PX / zoomRef.current;
    if (c && (Math.abs(p.x - c.start.x) >= minDrag || Math.abs(p.y - c.start.y) >= minDrag)) {
      candidate.current = null;
      startGesture(c);
    }
    const g = gesture.current;
    if (g) {
      // A pointer that has not moved since the last write (a release, or a move the browser sends when the page
      // changes under a still cursor) writes nothing: re-sending this user's position would overwrite a move someone
      // else made meanwhile.
      const last = lastGesturePoint.current;
      if (last && last.x === p.x && last.y === p.y) return;
      lastGesturePoint.current = p;
      const full =
        g.kind === "move"
          ? moveShapePatch(g.orig, p.x - g.start.x, p.y - g.start.y)
          : resizeShapePatch(g.orig, g.handle, p);
      // Only the properties this gesture changes: the rest stay whatever other people set meanwhile.
      const patch = changedKeys(g.orig, full, g.written);
      for (const key of Object.keys(patch)) g.written.add(key);
      if (g.kind === "move") {
        if (patch.x !== undefined) g.lastWritten.x = patch.x;
        if (patch.y !== undefined) g.lastWritten.y = patch.y;
      }
      writeLive(g.id, patch);
      return;
    }
    if (candidate.current) return;
    const d = drag.current;
    if (!d) return;
    if (d.kind === "pen") {
      const { points } = d;
      if (points[points.length - 2] === p.x && points[points.length - 1] === p.y) return;
      points.push(p.x, p.y);
      setDraftStroke([...points]);
    } else {
      setDraftShape(draftFor(d.kind, d.start, p, me.color));
    }
  };

  const onPointerUp = (p: Point) => {
    publishPointer(p);
    if (gesture.current) {
      onPointerMove(p);
      endGesture(true);
      return;
    }
    if (candidate.current) {
      candidate.current = null; // a click: nothing written, no lock published
      return;
    }
    const d = drag.current;
    drag.current = null;
    setDraftStroke(null);
    setDraftShape(null);
    if (tool === "note") {
      // A note is placed on release: on an existing note this edits it, on empty space it makes a new one.
      const hit = hitTest(shapesRef.current, p.x, p.y);
      const existing = shapesRef.current.find((s) => s.id === hit && s.type === "note");
      if (existing) {
        setEditingNoteId(existing.id);
        return;
      }
      const x = Math.max(WORLD_MIN, Math.min(p.x, WORLD_MAX - NOTE_SIZE.w));
      const y = Math.max(WORLD_MIN, Math.min(p.y, WORLD_MAX - NOTE_SIZE.h));
      setEditingNoteId(addShape(board, { type: "note", x, y, ...NOTE_SIZE, color: me.color, text: "" }));
      return;
    }
    if (!d) return;
    if (d.kind === "pen") {
      const last = d.points.length;
      if (d.points[last - 2] !== p.x || d.points[last - 1] !== p.y) d.points.push(p.x, p.y);
      const points = d.points.length === 2 ? [...d.points, ...d.points] : d.points;
      // One transaction: collaborators and undo see the whole stroke at once, not piece by piece.
      board.doc.transact(() => {
        for (const chunk of splitStroke(points)) {
          addShape(board, { type: "pen", color: me.color, ...strokeToShape(chunk) });
        }
      }, board.origin);
    } else {
      const draft = draftFor(d.kind, d.start, p, me.color);
      const minDrag = MIN_DRAG_PX / zoomRef.current;
      if (Math.abs(p.x - d.start.x) >= minDrag || Math.abs(p.y - d.start.y) >= minDrag) addShape(board, draft);
    }
  };

  const onPointerCancel = useCallback(() => {
    drag.current = null;
    candidate.current = null;
    setDraftStroke(null);
    setDraftShape(null);
    // A cancelled move keeps the position already written (moves are live and shared) and frees the lock.
    endGesture(false);
  }, [endGesture]);

  useEffect(() => {
    window.addEventListener("blur", onPointerCancel);
    return () => window.removeEventListener("blur", onPointerCancel);
  }, [onPointerCancel]);

  const onPointerLeave = () => {
    pending.current = null;
    awareness.setLocalStateField("pointer", null);
  };

  const history = {
    ...historyState,
    // Not while a drag is running: the gesture owns the shape until the pointer is released.
    undo: () => void (!gesture.current && board.undo.undo()),
    redo: () => void (!gesture.current && board.undo.redo()),
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    deleteShape(board, selectedId);
    select(null);
  };

  const copy = (ids: readonly string[]) => {
    const copies = copyShapes(board, ids);
    if (copies.length > 0) {
      clipboard.current = copies;
      lastPaste.current = null;
    }
  };

  /** Adds copies of `shapes` moved by (`dx`,`dy`), selects the topmost copy and returns the new ids. */
  const placeCopies = (shapes: Shape[], dx: number, dy: number) => {
    const ids = pasteShapes(board, shapes, dx, dy);
    const last = ids[ids.length - 1];
    if (last) select(last);
    return ids;
  };

  const duplicate = (ids: readonly string[]) => {
    const copies = copyShapes(board, ids);
    if (copies.length > 0) placeCopies(copies, COPY_OFFSET, COPY_OFFSET);
  };

  const paste = () => {
    const shapes = clipboard.current;
    if (shapes.length === 0) return false;
    const at = lastPointer.current;
    if (!at) {
      placeCopies(shapes, COPY_OFFSET, COPY_OFFSET);
      return true;
    }
    // The top-left corner of the copied group lands on the pointer.
    const left = Math.min(...shapes.map((s) => Math.min(s.x, s.x + s.w)));
    const top = Math.min(...shapes.map((s) => Math.min(s.y, s.y + s.h)));
    const prev = lastPaste.current;
    const count = prev && prev.at.x === at.x && prev.at.y === at.y ? prev.count + 1 : 0;
    lastPaste.current = { at, count };
    placeCopies(shapes, at.x - left + count * PASTE_STEP, at.y - top + count * PASTE_STEP);
    return true;
  };

  /**
   * Moves shapes by (`dx`,`dy`), writing only `x` and `y` so a concurrent recolour or resize still merges. Nudges less
   * than 500 ms apart (a held key, or quick taps) are one burst: the undo manager merges them into one step, and a
   * pause starts a new one. Shapes another person is dragging are left alone.
   */
  const nudge = (ids: readonly string[], dx: number, dy: number) => {
    const targets = shapesRef.current.filter((s) => ids.includes(s.id) && !lockedByOther(s.id));
    if (targets.length === 0) return;
    board.doc.transact(() => {
      for (const shape of targets) updateShape(board, shape.id, moveShapePatch(shape, dx, dy));
    }, board.origin);
  };

  const onAction = (action: ShortcutAction): boolean => {
    switch (action.type) {
      case "tool":
        setTool(action.tool);
        return true;
      case "undo": // the view calls `history` directly; these two are not board actions
      case "redo":
        return false;
      case "escape": {
        if (!selectedId && tool === "select") return false;
        if (selectedId) select(null);
        if (tool !== "select") setTool("select");
        return true;
      }
      case "delete":
        if (!selectedId) return false;
        deleteSelected();
        return true;
      case "nudge":
        if (!selectedId) return false;
        nudge([selectedId], action.dx, action.dy);
        return true;
      case "duplicate":
        if (!selectedId) return false;
        duplicate([selectedId]);
        return true;
      case "copy":
        if (!selectedId) return false;
        copy([selectedId]);
        return true;
      case "paste":
        return paste();
      case "cycle": {
        if (tool !== "select") return false;
        const next = cycleSelection(
          shapesRef.current.map((s) => s.id),
          selectedId,
          action.step,
        );
        if (next.id !== selectedId) select(next.id);
        return next.handled;
      }
    }
  };

  return {
    selectedId,
    /** Shapes other people are dragging right now, by id. */
    locks: selection.locks,
    select,
    actions: {
      setColor: (color: string) => {
        if (selectedId) updateShape(board, selectedId, { color });
      },
      bringToFront: () => {
        if (selectedId) bringToFront(board, selectedId);
      },
      deleteSelected,
    },
    shapes,
    tool,
    setTool,
    draftStroke,
    draftShape,
    pointers,
    peerSelections,
    editingNoteId,
    /**
     * Writes the text of a note through the model (a minimal edit, so concurrent typing merges). `base` is the text
     * the field showed; without it a remote edit that arrived after that would be read as deleted by this user.
     */
    setNoteText: (id: string, text: string, base?: string) => {
      touch(id);
      setNoteText(board, id, text, base);
    },
    stopEditing: () => {
      if (editingNoteId) touch(editingNoteId);
      setEditingNoteId(null);
    },
    /** Conflict notices (`notices`), and `dismiss` / `restore` for them. */
    notices: notices.notices,
    dismissNotice: notices.dismiss,
    restoreNotice: notices.restore,
    /** Undo and redo of this user's own changes only; `canUndo` / `canRedo` follow the undo manager. */
    history,
    redo: history.redo,
    duplicate,
    copy,
    paste,
    nudge,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerLeave,
      onPointerCancel,
      onAction,
    } satisfies BoardHandlers,
  };
}
