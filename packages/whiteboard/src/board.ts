import { BOARD_LIMITS, parseShape, type Shape } from "@realtime/protocol";
import * as Y from "yjs";

/**
 * The whiteboard as plain functions over a `Y.Doc`. The conflict rules live in how the data is shaped:
 *
 * - `shapes` is a `Y.Map` of shape id to a `Y.Map` of properties, so concurrent edits of different properties of one
 *   shape both apply, and concurrent edits of the same property converge on one value on every replica.
 * - Order comes from each shape's `z` with the id as tie-break; there is no shared ordered array to duplicate entries.
 * - A note's `text` is a `Y.Text`, so two people typing in one note merge character by character.
 * - A pen stroke's `points` is written once as a plain array and never edited, so two people drawing never conflict.
 * - Deleting a shape removes its entry; edits that race with the delete land in the removed map and vanish
 *   (delete wins), and `restoreShape` brings the shape back under a new id.
 * - Every local write carries `board.origin`, the only origin the board's `UndoManager` tracks, so undo touches only
 *   this user's own changes.
 */
export interface Board {
  doc: Y.Doc;
  shapes: Y.Map<Y.Map<unknown>>;
  /** Undoes and redoes only writes made through this board (they carry `origin`). */
  undo: Y.UndoManager;
  /** The transaction origin of every local write. */
  origin: object;
}

/** What one transaction changed, by shape id. `local` is false for updates that arrived from another peer. */
export interface ShapeChanges {
  added: string[];
  updated: string[];
  deleted: string[];
  local: boolean;
}

/** The properties a shape may be edited in place. Pen `points` are not here: strokes are immutable once drawn. */
export type ShapePatch = Partial<Pick<Shape, "x" | "y" | "w" | "h" | "color">>;

/** Creates the board over the workspace document's `shapes` map. */
export function createBoard(doc: Y.Doc): Board {
  const shapes = doc.getMap<Y.Map<unknown>>("shapes");
  const origin = {};
  // Only `origin` is tracked, so remote updates and unrelated local writes never enter the undo stack. Yjs's default
  // `ignoreRemoteMapChanges: false` keeps undo from overwriting a property someone else set after us, and it never
  // revives a shape whose deletion is not in our own stack. Edits closer than 500 ms (one drag) undo as one step.
  const undo = new Y.UndoManager(shapes, { trackedOrigins: new Set([origin]) });
  return { doc, shapes, undo, origin };
}

/** The highest finite `z` on the board, or 0 when it is empty. */
function maxZ(board: Board, except?: string): number {
  let max = 0;
  for (const [id, shape] of board.shapes) {
    if (id === except || !(shape instanceof Y.Map)) continue;
    const z = shape.get("z");
    if (typeof z === "number" && Number.isFinite(z) && z > max) max = z;
  }
  return max;
}

/** The live property map of a shape, or `undefined` when it was deleted or is not a map. */
function liveShape(board: Board, id: string): Y.Map<unknown> | undefined {
  const shape = board.shapes.get(id);
  return shape instanceof Y.Map ? shape : undefined;
}

/**
 * Adds a shape on top of every other shape (`z` = max + 1) and returns its new id. Two users adding at the same moment
 * may pick the same `z`; `readShapes` breaks that tie by id, so the order is the same everywhere.
 *
 * Pen geometry: `points` is flat `[x1, y1, x2, y2, ...]` RELATIVE to the shape's `x`,`y`, so moving a stroke is a
 * change of `x`,`y` alone and the points are never rewritten. Split long strokes with `splitStroke` first.
 * `points` is kept only for `pen` and `text` only for `note`.
 */
export function addShape(board: Board, shape: Omit<Shape, "id" | "z">): string {
  // 128 random bits as hex; unlike `crypto.randomUUID`, `getRandomValues` also works outside secure contexts (plain http)
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  board.doc.transact(() => {
    const props = new Y.Map<unknown>();
    const { type, x, y, w, h, color } = shape;
    for (const [key, value] of Object.entries({ type, x, y, w, h, color, z: maxZ(board) + 1 })) props.set(key, value);
    if (type === "pen") props.set("points", shape.points ?? []);
    if (type === "note") props.set("text", new Y.Text((shape.text ?? "").slice(0, BOARD_LIMITS.maxNoteChars)));
    board.shapes.set(id, props);
  }, board.origin);
  return id;
}

/** Moves, resizes or recolours a shape, property by property. Returns false when the shape is gone. */
export function updateShape(board: Board, id: string, patch: ShapePatch): boolean {
  const shape = liveShape(board, id);
  if (!shape) return false;
  board.doc.transact(() => {
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined && shape.get(key) !== value) shape.set(key, value);
    }
  }, board.origin);
  return true;
}

/**
 * Sets a note's text by editing only the part that changed (common prefix and suffix are kept), so a concurrent edit
 * by someone else elsewhere in the note merges instead of being overwritten. Returns false when the note is gone.
 */
export function setNoteText(board: Board, id: string, text: string): boolean {
  const ytext = liveShape(board, id)?.get("text");
  if (!(ytext instanceof Y.Text)) return false;
  const next = text.slice(0, BOARD_LIMITS.maxNoteChars);
  const current = ytext.toString();
  let start = 0;
  while (start < current.length && start < next.length && current[start] === next[start]) start++;
  let end = 0;
  while (
    end < current.length - start &&
    end < next.length - start &&
    current[current.length - 1 - end] === next[next.length - 1 - end]
  ) {
    end++;
  }
  board.doc.transact(() => {
    ytext.delete(start, current.length - start - end);
    ytext.insert(start, next.slice(start, next.length - end));
  }, board.origin);
  return true;
}

/** Reads one shape through `parseShape`, so hostile or malformed content is rejected or clamped. */
function readShape(id: string, shape: unknown): Shape | null {
  if (!(shape instanceof Y.Map)) return null;
  const raw: Record<string, unknown> = {};
  for (const key of ["type", "x", "y", "w", "h", "color", "z", "points", "text"]) {
    const value = shape.get(key);
    if (value !== undefined) raw[key] = value instanceof Y.Text ? value.toString() : value;
  }
  return parseShape(id, raw);
}

/**
 * Deletes a shape and returns the copy this user had just before, for a Restore. Returns null when it was already gone
 * (or was too malformed to copy). Delete wins over any concurrent edit.
 */
export function deleteShape(board: Board, id: string): Shape | null {
  if (!board.shapes.has(id)) return null;
  const copy = readShape(id, board.shapes.get(id));
  board.doc.transact(() => board.shapes.delete(id), board.origin);
  return copy;
}

/**
 * Re-creates a deleted shape from a local copy under a NEW id, on top (Yjs cannot revive a deleted entry, and a new id
 * cannot be confused with the old one). A note's text becomes a new live text object.
 */
export function restoreShape(board: Board, copy: Shape): string {
  return addShape(board, copy); // addShape ignores the old id and z and assigns new ones
}

/** Puts a shape above every other one. Returns false when the shape is gone. */
export function bringToFront(board: Board, id: string): boolean {
  const shape = liveShape(board, id);
  if (!shape) return false;
  const top = maxZ(board, id);
  const z = shape.get("z");
  if (typeof z !== "number" || !(z > top)) board.doc.transact(() => shape.set("z", top + 1), board.origin);
  return true;
}

/** Every valid shape, bottom to top: by `z`, ties broken by id so the order is identical on every replica. */
export function readShapes(board: Board): Shape[] {
  const shapes: Shape[] = [];
  for (const [id, shape] of board.shapes) {
    const parsed = readShape(id, shape);
    if (parsed) shapes.push(parsed);
  }
  return shapes.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Cuts a flat stroke into chunks of at most `BOARD_LIMITS.maxPoints` pairs, each starting at the previous chunk's last
 * point so the pieces join without a gap. A short stroke comes back whole as a single chunk.
 */
export function splitStroke(points: number[]): number[][] {
  const size = BOARD_LIMITS.maxPoints * 2;
  if (points.length <= size) return [points];
  const chunks: number[][] = [];
  for (let start = 0; start < points.length - 2; start += size - 2) chunks.push(points.slice(start, start + size));
  return chunks;
}

/**
 * Calls `cb` once per transaction that touched the board, with the ids added, updated and deleted. An edit inside a
 * shape (a property, or a note's text) counts as an update of that shape. Returns the unsubscribe function.
 */
export function observeShapes(board: Board, cb: (changes: ShapeChanges) => void): () => void {
  const listener = (events: Y.YEvent<Y.AbstractType<unknown>>[], transaction: Y.Transaction) => {
    const added = new Set<string>();
    const updated = new Set<string>();
    const deleted = new Set<string>();
    for (const event of events) {
      if (event.target === board.shapes) {
        for (const [id, change] of event.changes.keys) {
          if (change.action === "add") added.add(id);
          else if (change.action === "delete") deleted.add(id);
          else updated.add(id);
        }
      } else {
        const id = event.path[0];
        if (typeof id === "string") updated.add(id);
      }
    }
    for (const id of [...added, ...deleted]) updated.delete(id);
    cb({ added: [...added], updated: [...updated], deleted: [...deleted], local: transaction.local });
  };
  board.shapes.observeDeep(listener);
  return () => board.shapes.unobserveDeep(listener);
}
