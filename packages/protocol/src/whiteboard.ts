import { z } from "zod";
import { roomSchema } from "./room";

export const SHAPE_TYPES = ["pen", "rect", "ellipse", "arrow", "note", "line", "diamond", "text"] as const;
export type ShapeType = (typeof SHAPE_TYPES)[number];

/** Shapes drawn with a stroke whose width can be chosen. A note and free text have none. */
export const STROKED_TYPES: readonly ShapeType[] = ["pen", "rect", "ellipse", "arrow", "line", "diamond"];
/** Closed shapes that can be filled. */
export const FILLABLE_TYPES: readonly ShapeType[] = ["rect", "ellipse", "diamond"];
/** Shapes whose `text` is a `Y.Text`: a note and free text. */
export const TEXT_TYPES: readonly ShapeType[] = ["note", "text"];

/** The active whiteboard tool: a shape to draw, or plain selection. */
export type Tool = ShapeType | "select";

/** Hard caps applied to everything a client sends, so one peer cannot bloat the shared document. */
export const BOARD_LIMITS = {
  maxPoints: 2000,
  maxCoord: 100_000,
  maxShapes: 5000,
  /** Characters in a note or a free text shape. */
  maxNoteChars: 2000,
  /** The only stroke widths a shape may carry; a shape without one draws at the last (the width before styles). */
  strokeWidths: [1, 2, 4],
  maxDocBytes: 8 * 1024 * 1024,
  /**
   * The largest WebSocket frame the doc-server accepts (its `maxPayload`); a bigger one closes the connection with 1009.
   * One local transaction is sent as one frame, so a paste or an import must produce an update below it.
   */
  maxFrameBytes: 1024 * 1024,
  /** Most shapes one selection (and so one group drag lock) may hold; awareness rejects a longer list. */
  maxSelection: 50,
} as const;

export type StrokeWidth = (typeof BOARD_LIMITS.strokeWidths)[number];
/** How a closed shape is filled: not at all, or solid in its own colour at 20 % opacity. */
export const FILLS = ["none", "solid"] as const;
export type Fill = (typeof FILLS)[number];

/**
 * One object on the board. `points` is flat `[x1, y1, x2, y2, ...]` (pen only); `text` is note and free text only;
 * `strokeWidth` is on stroked types only and `fill` on closed ones only. Both are optional: a shape drawn before they
 * existed has neither and draws as it always did.
 */
export interface Shape {
  id: string;
  type: ShapeType;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  z: number;
  points?: number[];
  text?: string;
  strokeWidth?: StrokeWidth;
  fill?: Fill;
}

/** `n` cut to the board's coordinate limit, so a value computed locally can never fail the awareness schema. */
export const clampCoord = (n: number) => Math.max(-BOARD_LIMITS.maxCoord, Math.min(BOARD_LIMITS.maxCoord, n));
const clamp = clampCoord;

/** A finite number clamped to the board; non-finite values are rejected rather than repaired. */
const coord = z.number().finite().transform(clamp);

const shapeSchema = z.object({
  type: z.enum(SHAPE_TYPES),
  x: coord,
  y: coord,
  w: coord,
  h: coord,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  z: z.number().finite(),
  // Cut to the cap (and to whole x,y pairs) BEFORE validating, so a million-number array costs no more than a
  // full-size stroke and a bad value past the cap cannot reject an otherwise valid stroke.
  points: z
    .preprocess((p) => {
      if (!Array.isArray(p)) return p;
      const length = Math.min(p.length, BOARD_LIMITS.maxPoints * 2);
      return p.slice(0, length - (length % 2));
    }, z.array(coord))
    .optional(),
  text: z
    .string()
    .transform((t) => t.slice(0, BOARD_LIMITS.maxNoteChars))
    .optional(),
  // A style value off the list is dropped, not fatal: the shape still draws, with the default style.
  strokeWidth: z.literal(BOARD_LIMITS.strokeWidths).optional().catch(undefined),
  fill: z.enum(FILLS).optional().catch(undefined),
});

/**
 * Validates an untrusted shape read from the shared document; returns a safe copy or `null`.
 * `points` is kept only on a `pen`, `text` only on a note or free text, `strokeWidth` only on stroked types and `fill`
 * only on closed ones; anywhere else they are dropped. A stroke width or fill off the allowed list is dropped too.
 */
export function parseShape(id: string, raw: unknown): Shape | null {
  const parsed = shapeSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { points, text, strokeWidth, fill, ...rest } = parsed.data;
  const shape: Shape = { id, ...rest };
  if (rest.type === "pen" && points) shape.points = points;
  if (TEXT_TYPES.includes(rest.type) && text !== undefined) shape.text = text;
  if (STROKED_TYPES.includes(rest.type) && strokeWidth !== undefined) shape.strokeWidth = strokeWidth;
  if (FILLABLE_TYPES.includes(rest.type) && fill !== undefined) shape.fill = fill;
  return shape;
}

/** A pointer position on the board, in board coordinates. */
export const pointerSchema = z.object({
  x: z.number().finite().min(-BOARD_LIMITS.maxCoord).max(BOARD_LIMITS.maxCoord),
  y: z.number().finite().min(-BOARD_LIMITS.maxCoord).max(BOARD_LIMITS.maxCoord),
});

export const toolSchema = z.enum([...SHAPE_TYPES, "select"]);

export const workspaceSchema = z.object({
  id: roomSchema,
  name: z.string().min(1).max(64),
  createdAt: z.string().datetime(),
});
export type Workspace = z.infer<typeof workspaceSchema>;

export const createWorkspaceInputSchema = z.object({ name: z.string().trim().min(1).max(64) });

/** Turns a display name into a room-safe id: lowercase letters, digits and single dashes, at most 48 chars. */
export function slugifyWorkspaceName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 48)
    .replace(/^-+|-+$/g, "");
  return slug || "workspace";
}
