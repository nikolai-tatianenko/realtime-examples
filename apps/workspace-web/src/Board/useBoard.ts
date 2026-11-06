import type { DocSession } from "@realtime/collab-editor";
import { awarenessStateSchema, type DocPeer, type Shape, type Tool } from "@realtime/protocol";
import {
  addShape,
  bringToFront,
  deleteShape,
  observeShapes,
  readShapes,
  setNoteText,
  splitStroke,
  updateShape,
  type Board,
  type ShapePatch,
} from "@realtime/whiteboard";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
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
}

/** Pointer handlers in board coordinates; the view converts from client pixels. */
export interface BoardHandlers {
  /** `handle` is the resize handle under the pointer, when there is one. */
  onPointerDown(p: Point, handle?: HandleId): void;
  onPointerMove(p: Point): void;
  onPointerUp(p: Point): void;
  onPointerLeave(): void;
  /** The browser took the gesture over, capture was lost or the window blurred: drop the drag, commit nothing. */
  onPointerCancel(): void;
  /** A key press on the board (not in a text field). Returns true when the key was used. */
  onKey(key: string, shift: boolean): boolean;
}

/** Smallest drag, in board units, that counts as drawing a shape rather than a click. */
const MIN_DRAG = 3;
/** At most 30 pointer updates per second (rounded up so a 1 s window never holds 31). */
const POINTER_INTERVAL_MS = Math.ceil(1000 / 30);
/** Live move and resize writes go out at most this often; the last one always lands. */
const WRITE_INTERVAL_MS = 33;
const NOTE_SIZE = { w: 240, h: 140 };

/** A move or resize of an existing shape, with the shape as it was when the gesture began. */
type Gesture = { id: string; start: Point; orig: Shape; written: Set<string> } & (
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
 */
export function useBoard(board: Board, awareness: Awareness, me: DocPeer) {
  const [shapes, setShapes] = useState<Shape[]>(() => readShapes(board));
  const [tool, setToolState] = useState<Tool>("select");
  const [draftStroke, setDraftStroke] = useState<number[] | null>(null);
  const [draftShape, setDraftShape] = useState<DraftShape | null>(null);
  const [pointers, setPointers] = useState<RemotePointer[]>([]);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const gesture = useRef<Gesture | null>(null);
  /** A press on a shape that has not moved far enough to count as a drag yet; a click never becomes a gesture. */
  const candidate = useRef<Gesture | null>(null);
  /** The undo manager's `captureTimeout` before the running gesture raised it. */
  const savedCaptureTimeout = useRef(0);
  const shapesRef = useRef(shapes);
  shapesRef.current = shapes;
  const selection = useSelection(board, awareness);
  const { selectedId, select, beginDrag, endDrag, lockedByOther } = selection;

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
      for (const [id, state] of awareness.getStates()) {
        if (id === awareness.clientID) continue;
        const parsed = awarenessStateSchema.safeParse(state);
        if (!parsed.success || !parsed.data.user || !parsed.data.pointer) continue;
        next.push({ id, ...parsed.data.user, ...parsed.data.pointer });
      }
      setPointers(next);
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
      if (!gesture.current) return;
      if (commit) flushWrite();
      else cancelWrite();
      gesture.current = null;
      board.undo.captureTimeout = savedCaptureTimeout.current;
      board.undo.stopCapturing();
      endDrag();
    },
    [board, cancelWrite, endDrag, flushWrite],
  );

  useEffect(() => () => endGesture(false), [endGesture]);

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

  const startGesture = (next: Gesture) => {
    if (!beginDrag(next.id)) return;
    board.undo.stopCapturing(); // one gesture is one undo step...
    savedCaptureTimeout.current = board.undo.captureTimeout;
    board.undo.captureTimeout = Infinity; // ...even when the pointer rests for more than the capture window
    gesture.current = next;
  };

  const onPointerDown = (p: Point, handle?: HandleId) => {
    publishPointer(p);
    if (tool === "select") {
      const current = shapesRef.current;
      const selected = handle && current.find((s) => s.id === selectedId);
      if (handle) {
        // A handle press never selects or moves; pen strokes have no resize.
        if (selected && selected.type !== "pen") {
          candidate.current = { kind: "resize", id: selected.id, handle, start: p, orig: selected, written: new Set() };
        }
        return;
      }
      const hit = hitTest(current, p.x, p.y);
      select(hit);
      const shape = current.find((s) => s.id === hit);
      if (shape) candidate.current = { kind: "move", id: shape.id, start: p, orig: shape, written: new Set() };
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
    if (c && (Math.abs(p.x - c.start.x) >= MIN_DRAG || Math.abs(p.y - c.start.y) >= MIN_DRAG)) {
      candidate.current = null;
      startGesture(c);
    }
    const g = gesture.current;
    if (g) {
      const full =
        g.kind === "move"
          ? moveShapePatch(g.orig, p.x - g.start.x, p.y - g.start.y)
          : resizeShapePatch(g.orig, g.handle, p);
      // Only the properties this gesture changes: the rest stay whatever other people set meanwhile.
      const patch = changedKeys(g.orig, full, g.written);
      for (const key of Object.keys(patch)) g.written.add(key);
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
      const x = Math.max(0, Math.min(p.x, BOARD_WIDTH - NOTE_SIZE.w));
      const y = Math.max(0, Math.min(p.y, BOARD_HEIGHT - NOTE_SIZE.h));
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
      if (Math.abs(p.x - d.start.x) >= MIN_DRAG || Math.abs(p.y - d.start.y) >= MIN_DRAG) addShape(board, draft);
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

  const deleteSelected = () => {
    if (!selectedId) return;
    deleteShape(board, selectedId);
    select(null);
  };

  const onKey = (key: string, shift: boolean): boolean => {
    if (!selectedId) return false;
    if (key === "Escape") select(null);
    else if (key === "Delete" || key === "Backspace") deleteSelected();
    else if (key.startsWith("Arrow")) {
      const step = shift ? 10 : 1;
      const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
      const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
      const shape = shapesRef.current.find((s) => s.id === selectedId);
      if (shape && !lockedByOther(shape.id)) updateShape(board, shape.id, moveShapePatch(shape, dx, dy));
    } else return false;
    return true;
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
    editingNoteId,
    /** Writes the text of a note through the model (a minimal edit, so concurrent typing merges). */
    setNoteText: (id: string, text: string) => void setNoteText(board, id, text),
    stopEditing: () => setEditingNoteId(null),
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerLeave,
      onPointerCancel,
      onKey,
    } satisfies BoardHandlers,
  };
}
