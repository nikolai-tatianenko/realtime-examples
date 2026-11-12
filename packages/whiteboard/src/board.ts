import { BOARD_LIMITS, parseShape, TEXT_TYPES, type Shape } from "@realtime/protocol";
import * as Y from "yjs";

/**
 * The whiteboard as plain functions over a `Y.Doc`. The conflict rules live in how the data is shaped:
 *
 * - `shapes` is a `Y.Map` of shape id to a `Y.Map` of properties, so concurrent edits of different properties of one
 *   shape both apply, and concurrent edits of the same property converge on one value on every replica.
 * - Order comes from each shape's `z` with the id as tie-break; there is no shared ordered array to duplicate entries.
 * - The `text` of a note or a free text shape is a `Y.Text`, so two people typing in it merge character by character.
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

/**
 * The properties a shape may be edited in place, each written as its own key so concurrent edits of different ones
 * merge. Pen `points` are not here: strokes are immutable once drawn.
 */
export type ShapePatch = Partial<Pick<Shape, "x" | "y" | "w" | "h" | "color" | "strokeWidth" | "fill">>;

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
 * `points` is kept only for `pen` and `text` only for a note or free text. `strokeWidth` and `fill` are written only
 * when given, so a shape drawn without them reads exactly like one drawn before they existed.
 */
export function addShape(board: Board, shape: Omit<Shape, "id" | "z">): string {
  return insertShape(board, shape, maxZ(board) + 1);
}

/** `addShape` with the `z` given, so a batch can find the top once instead of once per shape. */
function insertShape(board: Board, shape: Omit<Shape, "id" | "z">, z: number): string {
  // 128 random bits as hex; unlike `crypto.randomUUID`, `getRandomValues` also works outside secure contexts (plain http)
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  board.doc.transact(() => {
    const props = new Y.Map<unknown>();
    const { type, x, y, w, h, color } = shape;
    for (const [key, value] of Object.entries({ type, x, y, w, h, color, z })) props.set(key, value);
    if (type === "pen") props.set("points", shape.points ?? []);
    if (TEXT_TYPES.includes(type))
      props.set("text", new Y.Text((shape.text ?? "").slice(0, BOARD_LIMITS.maxNoteChars)));
    if (shape.strokeWidth !== undefined) props.set("strokeWidth", shape.strokeWidth);
    if (shape.fill !== undefined) props.set("fill", shape.fill);
    board.shapes.set(id, props);
  }, board.origin);
  return id;
}

/** Moves, resizes, recolours or restyles a shape, property by property. Returns false when the shape is gone. */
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

/** The single change from `from` to `to`: common prefix and suffix kept, `removed` characters at `start` replaced. */
function textChange(from: string, to: string) {
  let start = 0;
  while (start < from.length && start < to.length && from[start] === to[start]) start++;
  let end = 0;
  while (
    end < from.length - start &&
    end < to.length - start &&
    from[from.length - 1 - end] === to[to.length - 1 - end]
  ) {
    end++;
  }
  return { start, removed: from.length - start - end, inserted: to.slice(start, to.length - end) };
}

/**
 * Sets the text of a note or free text by editing only the part that changed (common prefix and suffix are kept), so a concurrent edit
 * by someone else elsewhere in the note merges instead of being overwritten. Returns false when the note is gone.
 *
 * @param base The text the editor showed when the user made this edit. A text field sends its whole new value, and a
 *   remote edit may have reached the document after the field last showed it. The user's change is then worked out
 *   from `base` and moved past that remote edit (approximated as one change, by common prefix and suffix), so the
 *   remote edit is kept instead of being read as something the user deleted, and the user's edit lands where they
 *   made it. Defaults to the current text.
 */
export function setNoteText(board: Board, id: string, text: string, base?: string): boolean {
  const ytext = liveShape(board, id)?.get("text");
  if (!(ytext instanceof Y.Text)) return false;
  const live = ytext.toString();
  const shown = base ?? live;
  const local = textChange(shown, text.slice(0, BOARD_LIMITS.maxNoteChars));
  const remote = textChange(shown, live);
  // Positions in `shown` -> positions in `live`. Base text the remote change replaced is not in `live` any more.
  const rEnd = remote.start + remote.removed;
  const shift = remote.inserted.length - remote.removed;
  const lEnd = local.start + local.removed;
  const at =
    local.start <= remote.start
      ? local.start
      : local.start >= rEnd
        ? local.start + shift
        : remote.start + remote.inserted.length;
  // What the user deleted, minus what the remote change already replaced: a part before it and a part after it.
  const before = local.start < remote.start ? Math.min(lEnd, remote.start) - local.start : 0;
  const afterFrom = Math.max(local.start, rEnd);
  const after = lEnd > afterFrom ? lEnd - afterFrom : 0;
  board.doc.transact(() => {
    if (after > 0) ytext.delete(afterFrom + shift, after);
    if (before > 0) ytext.delete(local.start, before);
    const room = BOARD_LIMITS.maxNoteChars - ytext.length;
    if (local.inserted && room > 0) ytext.insert(at, local.inserted.slice(0, room));
  }, board.origin);
  return true;
}

/** Reads one shape through `parseShape`, so hostile or malformed content is rejected or clamped. */
function readShape(id: string, shape: unknown): Shape | null {
  if (!(shape instanceof Y.Map)) return null;
  const raw: Record<string, unknown> = {};
  for (const key of ["type", "x", "y", "w", "h", "color", "z", "points", "text", "strokeWidth", "fill"]) {
    const value = shape.get(key);
    if (value !== undefined) raw[key] = value instanceof Y.Text ? value.toString() : value;
  }
  return parseShape(id, raw);
}

/** One shape by id through `parseShape`, or `null` when it is gone or invalid. Cheaper than `readShapes` for one id. */
export function readShapeById(board: Board, id: string): Shape | null {
  return readShape(id, board.shapes.get(id));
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
 * cannot be confused with the old one). The text of a note or free text becomes a new live text object.
 */
export function restoreShape(board: Board, copy: Shape): string {
  return addShape(board, copy); // addShape ignores the old id and z and assigns new ones
}

/** Copies of the given shapes as they are now, bottom to top; ids that are gone or invalid are skipped. */
export function copyShapes(board: Board, ids: readonly string[]): Shape[] {
  const wanted = new Set(ids);
  return readShapes(board).filter((s) => wanted.has(s.id));
}

const clampCoord = (n: number) => Math.max(-BOARD_LIMITS.maxCoord, Math.min(BOARD_LIMITS.maxCoord, n));

/**
 * Adds copies of `shapes` moved by (`dx`, `dy`), in one transaction (one undo step), each with a new id and a new `z`
 * on top, in the order given. Pen points and note text are written as new data. The copies stay inside the world, and
 * the board never grows past `BOARD_LIMITS.maxShapes`: copies past the cap are dropped. Returns the new ids.
 */
export function pasteShapes(board: Board, shapes: readonly Shape[], dx: number, dy: number): string[] {
  const ids: string[] = [];
  board.doc.transact(() => {
    // Each copy goes on top of the last one. Finding the top once keeps a large paste or import linear: asking
    // `addShape` for every copy re-read every shape each time, so 5 000 shapes took seconds.
    let z = maxZ(board);
    for (const shape of shapes) {
      if (board.shapes.size >= BOARD_LIMITS.maxShapes) break;
      const { type, w, h, color, text, points, strokeWidth, fill } = shape; // a new id and z are assigned by addShape
      const x0 = Math.min(shape.x, shape.x + shape.w);
      const x1 = Math.max(shape.x, shape.x + shape.w);
      const y0 = Math.min(shape.y, shape.y + shape.h);
      const y1 = Math.max(shape.y, shape.y + shape.h);
      // Shift as far as asked without pushing any edge of the box past the world.
      const mx = Math.max(-BOARD_LIMITS.maxCoord - x0, Math.min(dx, BOARD_LIMITS.maxCoord - x1));
      const my = Math.max(-BOARD_LIMITS.maxCoord - y0, Math.min(dy, BOARD_LIMITS.maxCoord - y1));
      z += 1;
      ids.push(
        insertShape(
          board,
          {
            type,
            x: clampCoord(shape.x + mx),
            y: clampCoord(shape.y + my),
            w,
            h,
            color,
            ...(text !== undefined && { text }),
            ...(points && { points: [...points] }),
            ...(strokeWidth !== undefined && { strokeWidth }),
            ...(fill !== undefined && { fill }),
          },
          z,
        ),
      );
    }
  }, board.origin);
  return ids;
}

/**
 * What `pasteShapes(board, shapes, dx, dy)` would cost, measured without touching the board: the encoded size of the
 * document now, and the byte length of the one update the paste would send. The paste runs on a copy of the document
 * under the same client id, so its items get the same clocks and its update is the same size as the real one.
 */
export function measurePaste(
  board: Board,
  shapes: readonly Shape[],
  dx: number,
  dy: number,
): { docBytes: number; updateBytes: number } {
  const state = Y.encodeStateAsUpdate(board.doc);
  const copy = new Y.Doc({ gc: board.doc.gc });
  copy.clientID = board.doc.clientID;
  Y.applyUpdate(copy, state);
  let updateBytes = 0;
  copy.on("update", (update: Uint8Array) => (updateBytes += update.length));
  pasteShapes(createBoard(copy), shapes, dx, dy);
  copy.destroy();
  return { docBytes: state.length, updateBytes };
}

/** Bytes a sync message adds around an update: two message types and the update's varint length. */
const FRAME_OVERHEAD = 16;

/**
 * Whether the doc-server would accept the paste: its one update fits in a WebSocket frame (`maxFrameBytes`) and the
 * document stays within `maxDocBytes`. A paste that does not fit would be applied locally, then refused by the server,
 * which closes the connection and leaves this replica holding shapes no one else sees.
 */
export function pasteFits(board: Board, shapes: readonly Shape[], dx: number, dy: number): boolean {
  const { docBytes, updateBytes } = measurePaste(board, shapes, dx, dy);
  return (
    updateBytes + FRAME_OVERHEAD <= BOARD_LIMITS.maxFrameBytes && docBytes + updateBytes <= BOARD_LIMITS.maxDocBytes
  );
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
