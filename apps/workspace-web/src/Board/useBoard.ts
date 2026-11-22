import type { DocSession } from "@realtime/collab-editor";
import {
  awarenessStateSchema,
  BOARD_LIMITS,
  clampCoord,
  FILLABLE_TYPES,
  STROKED_TYPES,
  type DocPeer,
  type Fill,
  type Shape,
  type ShapeType,
  type StrokeWidth,
  type Tool,
} from "@realtime/protocol";
import {
  addShape,
  bringToFront,
  copyShapes,
  deleteShape,
  observeShapes,
  pasteFits,
  pasteShapes,
  readShapeById,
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
  clampGroupDelta,
  fitText,
  hitTest,
  isResizable,
  moveShapePatch,
  normalizeRect,
  placedShapeBox,
  resizeShapePatch,
  reuseShapes,
  shapesInRect,
  strokeToShape,
  textBox,
  type HandleId,
  type Point,
  type Rect,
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

/** The shapes another person has selected, already validated. */
export interface PeerSelection {
  /** The awareness client id, for React keys. */
  clientId: number;
  /** At most `BOARD_LIMITS.maxSelection` ids, as they published them. */
  shapeIds: string[];
  name: string;
  color: string;
}

/** Keys held with a pointer press. */
export interface PointerModifiers {
  /** Shift: a click adds or removes a shape, a marquee adds to the selection. */
  shiftKey?: boolean;
}

/** Pointer handlers in world coordinates; the view converts from client pixels. */
export interface BoardHandlers {
  /** `handle` is the resize handle under the pointer, when there is one. */
  onPointerDown(p: Point, handle?: HandleId, mods?: PointerModifiers): void;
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

/** One shape of a move: as it was when the move began, the keys written so far and the last position written. */
type MoveItem = { orig: Shape; written: Set<string>; lastWritten: WrittenPosition };

/**
 * A move of one shape or a whole selection, or a resize of one shape, with the shapes as they were when it began.
 * `click` is what a press on an already selected shape selects when it turns out to be a click, not a drag.
 */
type Gesture = { start: Point } & (
  | { kind: "move"; items: MoveItem[]; click?: string }
  | { kind: "resize"; handle: HandleId; orig: Shape; written: Set<string> }
);

const gestureIds = (g: Gesture): string[] => (g.kind === "move" ? g.items.map((i) => i.orig.id) : [g.orig.id]);

/** A marquee being dragged on empty space; `base` is the selection it adds to (Shift), empty otherwise. */
type Marquee = { start: Point; base: readonly string[] };

/** Shapes dragged out from corner to corner. */
type BoxKind = "rect" | "ellipse" | "diamond" | "arrow" | "line";
const BOX_KINDS: readonly Tool[] = ["rect", "ellipse", "diamond", "arrow", "line"];

type Drag = { kind: "pen"; points: number[] } | { kind: BoxKind; start: Point };

/**
 * The tool to hold after `tool` has created a shape: a shape tool hands back to Select (the new shape is selected, as
 * in Figma), so the next press can move or resize it. The pen keeps drawing; text and note keep their tool because
 * their text field is open and switching tools would close it.
 */
export function toolAfterCreate(tool: Tool): Tool {
  return BOX_KINDS.includes(tool) ? "select" : tool;
}

/** An arrow or a line keeps its direction as a signed size; the other shapes are the box between the two corners. */
function draftFor(kind: BoxKind, a: Point, b: Point, color: string): DraftShape {
  if (kind === "arrow" || kind === "line") return { type: kind, x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y, color };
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
  const [shapes, setShapes] = useState<Shape[]>(() => readShapes(board).map(fitText));
  const [tool, setToolState] = useState<Tool>("select");
  const [draftStroke, setDraftStroke] = useState<number[] | null>(null);
  const [draftShape, setDraftShape] = useState<DraftShape | null>(null);
  const [pointers, setPointers] = useState<RemotePointer[]>([]);
  const [peerSelections, setPeerSelections] = useState<PeerSelection[]>([]);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  /** The marquee rectangle on screen, in world units, or `null`. */
  const [marquee, setMarquee] = useState<Rect | null>(null);
  /** Who holds a shape of the drag that was just refused, so the view can say so; cleared by the next press. */
  const [refusedBy, setRefusedBy] = useState<string | null>(null);
  const marqueeRef = useRef<Marquee | null>(null);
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
  const latest = useRef<{
    selectedIds: readonly string[];
    editingId: string | null;
    select: LocalActivity["select"];
  }>({ selectedIds: [], editingId: null, select: () => {} });
  const activity = useMemo<LocalActivity>(
    () => ({
      awareness,
      current: () => [
        ...latest.current.selectedIds,
        latest.current.editingId,
        ...(gesture.current ? gestureIds(gesture.current) : []),
      ],
      select: (target) => latest.current.select(target),
    }),
    [awareness],
  );
  const notices = useNotices(board, activity);
  const { touch, moveStarted, movesEnded } = notices;
  const selection = useSelection(board, awareness);
  const { selectedIds, selectedId, select, toggle, beginDrag, endDrag, lockedByOther } = selection;
  latest.current = { selectedIds, editingId: editingNoteId, select };
  const selectedRef = useRef(selectedIds);
  selectedRef.current = selectedIds;

  useEffect(() => {
    // Unchanged shapes keep their object, so a move of one shape re-renders only that shape. Free text is sized to its
    // text here, on every screen alike, instead of writing a size that two typists would race on.
    const read = () => setShapes((prev) => reuseShapes(prev, readShapes(board).map(fitText)));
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
        const { user, pointer, selection: theirs, tool } = parsed.data;
        if (pointer) next.push({ id, ...user, ...pointer, tool: tool ?? null });
        if (theirs && theirs.ids.length > 0) selections.push({ clientId: id, shapeIds: [...theirs.ids], ...user });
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
    // Clamped: a view followed to the edge of the board puts the pointer past it, and the server rejects such a state.
    awareness.setLocalStateField("pointer", { x: clampCoord(pending.current.x), y: clampCoord(pending.current.y) });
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
    /** The patch per shape still to write; a group move writes every shape in one transaction. */
    pending: Map<string, ShapePatch> | null;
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
    board.doc.transact(() => {
      for (const [id, patch] of pending) updateShape(board, id, patch);
    }, board.origin);
  }, [board, cancelWrite]);
  const writeLive = (patches: Map<string, ShapePatch>) => {
    const w = write.current;
    w.pending = patches;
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
      if (commit) for (const id of gestureIds(g)) touch(id); // a gesture ended by a delete must not touch dead ids
      if (g.kind === "move") {
        movesEnded(new Map(g.items.map((i) => [i.orig.id, commit ? i.lastWritten : {}])));
      }
      board.undo.captureTimeout = savedCaptureTimeout.current;
      board.undo.stopCapturing();
      endDrag();
    },
    [board, cancelWrite, endDrag, flushWrite, touch, movesEnded],
  );

  useEffect(() => () => endGesture(false), [endGesture]);

  // Delete wins: when someone else deletes a shape being moved or resized, the gesture ends (the notice is made by
  // `useNotices`, which saw the delete first), so nothing keeps publishing a drag on a dead id.
  useEffect(
    () =>
      observeShapes(board, ({ deleted, local }) => {
        if (local) return;
        const hit = (g: Gesture | null) => !!g && gestureIds(g).some((id) => deleted.includes(id));
        if (hit(candidate.current)) candidate.current = null;
        if (hit(gesture.current)) endGesture(false);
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

  const editingRef = useRef(editingNoteId);
  editingRef.current = editingNoteId;
  /**
   * Closes the text field. Free text left empty is removed (there would be nothing to see or click); a note stays, as
   * an empty note is still a visible note. Returns the id of the free text it removed, or `null`.
   */
  const closeEditor = useCallback((): string | null => {
    const id = editingRef.current;
    if (!id) return null;
    touch(id);
    editingRef.current = null;
    setEditingNoteId(null);
    const shape = readShapeById(board, id);
    if (shape?.type !== "text" || shape.text) return null;
    deleteShape(board, id);
    return id;
  }, [board, touch]);

  const setTool = useCallback(
    (next: Tool) => {
      endGesture(false);
      candidate.current = null;
      drag.current = null;
      marqueeRef.current = null;
      setMarquee(null);
      setDraftStroke(null);
      setDraftShape(null);
      closeEditor();
      if (next !== "select") select(null);
      setToolState(next);
    },
    [endGesture, select, closeEditor],
  );

  /** Where the pointer was when the running gesture last wrote. */
  const lastGesturePoint = useRef<Point | null>(null);
  const startGesture = (next: Gesture) => {
    const ids = gestureIds(next);
    // The lock covers every shape the gesture writes: one shape someone else holds refuses the whole drag.
    if (!beginDrag(ids)) {
      setRefusedBy(lockedByOther(ids)?.name ?? null);
      return;
    }
    board.undo.stopCapturing(); // one gesture is one undo step...
    savedCaptureTimeout.current = board.undo.captureTimeout;
    board.undo.captureTimeout = Infinity; // ...even when the pointer rests for more than the capture window
    gesture.current = next;
    lastGesturePoint.current = null;
    for (const id of ids) touch(id);
    if (next.kind === "move") moveStarted(ids);
  };

  const onPointerDown = (p: Point, handle?: HandleId, mods: PointerModifiers = {}) => {
    publishPointer(p);
    setRefusedBy(null);
    if (tool === "select") {
      const current = shapesRef.current;
      if (handle) {
        // A handle press never selects or moves; handles exist for a single selection only; pen strokes and free
        // text have none.
        const selected = current.find((s) => s.id === selectedId);
        if (selected && isResizable(selected.type)) {
          candidate.current = { kind: "resize", handle, start: p, orig: selected, written: new Set() };
        }
        return;
      }
      const hit = hitTest(current, p.x, p.y);
      const chosen = selectedRef.current;
      if (mods.shiftKey) {
        // Shift adds or removes the shape under the pointer, or, on empty space, starts a marquee that adds.
        if (hit) toggle(hit);
        else marqueeRef.current = { start: p, base: chosen };
        return;
      }
      if (!hit) {
        select(null);
        marqueeRef.current = { start: p, base: [] };
        return;
      }
      // A press on a shape of the selection moves the whole selection; on any other shape, selects and moves it.
      const group = chosen.includes(hit) ? chosen : [hit];
      if (!chosen.includes(hit)) select(hit);
      const items = current
        .filter((s) => group.includes(s.id))
        .map((orig) => ({ orig, written: new Set<string>(), lastWritten: {} }));
      candidate.current = { kind: "move", start: p, items, ...(group.length > 1 && { click: hit }) };
    } else if (tool === "pen") {
      drag.current = { kind: "pen", points: [p.x, p.y] };
      setDraftStroke([p.x, p.y]);
    } else if (BOX_KINDS.includes(tool)) {
      drag.current = { kind: tool as BoxKind, start: p };
    }
  };

  const onPointerMove = (p: Point) => {
    publishPointer(p);
    const c = candidate.current;
    const minDrag = MIN_DRAG_PX / zoomRef.current;
    const m = marqueeRef.current;
    if (m) {
      const far = Math.abs(p.x - m.start.x) >= minDrag || Math.abs(p.y - m.start.y) >= minDrag;
      if (far || marquee) setMarquee(normalizeRect(m.start, p));
      return;
    }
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
      const patches = new Map<string, ShapePatch>();
      if (g.kind === "move") {
        // The whole group moves by one delta, stopped at the world edge as one box.
        const origs = g.items.map((i) => i.orig);
        const { dx, dy } = clampGroupDelta(origs, p.x - g.start.x, p.y - g.start.y);
        for (const item of g.items) {
          // Only the properties this gesture changes: the rest stay whatever other people set meanwhile.
          const patch = changedKeys(item.orig, moveShapePatch(item.orig, dx, dy), item.written);
          for (const key of Object.keys(patch)) item.written.add(key);
          if (patch.x !== undefined) item.lastWritten.x = patch.x;
          if (patch.y !== undefined) item.lastWritten.y = patch.y;
          patches.set(item.orig.id, patch);
        }
      } else {
        const patch = changedKeys(g.orig, resizeShapePatch(g.orig, g.handle, p), g.written);
        for (const key of Object.keys(patch)) g.written.add(key);
        patches.set(g.orig.id, patch);
      }
      writeLive(patches);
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
    const m = marqueeRef.current;
    if (m) {
      marqueeRef.current = null;
      setMarquee(null);
      const minDrag = MIN_DRAG_PX / zoomRef.current;
      // A click on empty space only cleared the selection (or, with Shift, kept it).
      if (Math.abs(p.x - m.start.x) >= minDrag || Math.abs(p.y - m.start.y) >= minDrag) {
        select([...m.base, ...shapesInRect(shapesRef.current, m.start, p)]);
      }
      return;
    }
    const c = candidate.current;
    if (c) {
      candidate.current = null; // a click: nothing written, no lock published
      // A click (not a drag) on one shape of a group selects that shape alone.
      if (c.kind === "move" && c.click) select(c.click);
      return;
    }
    const d = drag.current;
    drag.current = null;
    setDraftStroke(null);
    setDraftShape(null);
    if (tool === "note" || tool === "text") {
      // A note or free text is placed on release: on an existing one of the same kind this edits it, on anything
      // else it makes a new one. Free text left empty by the previous edit is removed first.
      const removed = closeEditor();
      const live = shapesRef.current.filter((s) => s.id !== removed);
      const hit = hitTest(live, p.x, p.y);
      const existing = live.find((s) => s.id === hit && s.type === tool);
      if (existing) {
        setEditingNoteId(existing.id);
        return;
      }
      const size = tool === "note" ? NOTE_SIZE : textBox("");
      const x = Math.max(WORLD_MIN, Math.min(p.x, WORLD_MAX - size.w));
      const y = Math.max(WORLD_MIN, Math.min(p.y, WORLD_MAX - size.h));
      setEditingNoteId(addShape(board, { type: tool, x, y, ...size, color: me.color, text: "" }));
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
      const minDrag = MIN_DRAG_PX / zoomRef.current;
      const dragged = Math.abs(p.x - d.start.x) >= minDrag || Math.abs(p.y - d.start.y) >= minDrag;
      // A click (no drag) places a default-size shape centred on the press, the same size on screen at any zoom.
      const shape = dragged
        ? draftFor(d.kind, d.start, p, me.color)
        : { type: d.kind, ...placedShapeBox(d.kind, d.start, zoomRef.current), color: me.color };
      board.undo.stopCapturing(); // one new shape is one undo step, apart from any edit just before it
      const id = addShape(board, shape);
      board.undo.stopCapturing();
      setTool(toolAfterCreate(d.kind));
      select(id);
    }
  };

  const onPointerCancel = useCallback(() => {
    drag.current = null;
    candidate.current = null;
    marqueeRef.current = null;
    setMarquee(null);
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

  /** Deletes every selected shape in one transaction: one undo step, and one notice for whoever was editing them. */
  const deleteSelected = () => {
    const ids = selectedRef.current;
    if (ids.length === 0) return;
    board.doc.transact(() => {
      for (const id of ids) deleteShape(board, id);
    }, board.origin);
    select(null);
  };

  /** Selects every shape, topmost first when there are more than the selection cap. */
  const selectAll = () => {
    const ids = shapesRef.current.map((s) => s.id);
    if (ids.length === 0) return false;
    if (tool !== "select") setTool("select");
    select(ids.slice(-BOARD_LIMITS.maxSelection));
    return true;
  };

  const copy = (ids: readonly string[]) => {
    const copies = copyShapes(board, ids);
    if (copies.length > 0) {
      clipboard.current = copies;
      lastPaste.current = null;
    }
  };

  /** Adds copies of `shapes` moved by (`dx`,`dy`), selects all the copies and returns the new ids. */
  const placeCopies = (shapes: Shape[], dx: number, dy: number) => {
    const ids = pasteShapes(board, shapes, dx, dy);
    if (ids.length > 0) select(ids);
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

  /**
   * Adds shapes read from an import under new ids, on top, in one transaction: one undo step, kept apart from any edit
   * made just before. The board never grows past `maxShapes`; returns how many were added. Selects them (up to the
   * selection cap). Returns `"doc-full"` and writes nothing when the doc-server would refuse the import's update (one
   * frame too large, or the document past its size cap): applied anyway, it would live only on this replica.
   */
  const importShapes = (shapes: readonly Shape[]): number | "doc-full" => {
    if (!pasteFits(board, shapes, 0, 0)) return "doc-full";
    board.undo.stopCapturing();
    const ids = pasteShapes(board, shapes, 0, 0);
    board.undo.stopCapturing();
    if (ids.length > 0) {
      if (tool !== "select") setTool("select");
      select(ids.slice(-BOARD_LIMITS.maxSelection));
    }
    return ids.length;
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
        const any = selectedIds.length > 0;
        if (!any && tool === "select") return false;
        if (any) select(null);
        if (tool !== "select") setTool("select");
        return true;
      }
      case "delete":
        if (selectedIds.length === 0) return false;
        deleteSelected();
        return true;
      case "nudge":
        if (selectedIds.length === 0) return false;
        nudge(selectedIds, action.dx, action.dy);
        return true;
      case "duplicate":
        if (selectedIds.length === 0) return false;
        duplicate(selectedIds);
        return true;
      case "copy":
        if (selectedIds.length === 0) return false;
        copy(selectedIds);
        return true;
      case "paste":
        return paste();
      case "selectAll":
        return selectAll();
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

  /**
   * Runs `fn` on every selected shape, bottom to top, in one transaction (one undo step). With `types`, only on the
   * selected shapes of those types.
   */
  const eachSelected = (fn: (id: string) => void, types?: readonly ShapeType[]) => {
    const ids = new Set(selectedRef.current);
    const targets = shapesRef.current.filter((s) => ids.has(s.id) && (!types || types.includes(s.type)));
    if (targets.length === 0) return;
    board.doc.transact(() => {
      for (const s of targets) fn(s.id);
    }, board.origin);
  };

  return {
    /** Every selected shape id; `selectedId` is the id when exactly one is selected (resize handles need that). */
    selectedIds,
    selectedId,
    /** Shapes other people are dragging right now, by id. */
    locks: selection.locks,
    /** The marquee being dragged, in world units, or `null`. */
    marquee,
    /** The name of whoever holds a shape of the drag just refused, or `null`. */
    refusedBy,
    select,
    actions: {
      setColor: (color: string) => eachSelected((id) => updateShape(board, id, { color })),
      /** Writes `strokeWidth` alone, so a concurrent move, resize or recolour of the same shape still merges. */
      setStrokeWidth: (strokeWidth: StrokeWidth) =>
        eachSelected((id) => updateShape(board, id, { strokeWidth }), STROKED_TYPES),
      /** Writes `fill` alone, on closed shapes only. */
      setFill: (fill: Fill) => eachSelected((id) => updateShape(board, id, { fill }), FILLABLE_TYPES),
      // Bottom to top, so the selected shapes keep their order among themselves on top of the rest.
      bringToFront: () => eachSelected((id) => bringToFront(board, id)),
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
     * Writes the text of a note or free text through the model (a minimal edit, so concurrent typing merges). `base` is the text
     * the field showed; without it a remote edit that arrived after that would be read as deleted by this user.
     */
    setNoteText: (id: string, text: string, base?: string) => {
      touch(id);
      setNoteText(board, id, text, base);
    },
    /** Closes the text field; free text left empty is removed. */
    stopEditing: () => void closeEditor(),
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
    importShapes,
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
