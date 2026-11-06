import { z } from "zod";
import { roomSchema } from "./room";

export const SHAPE_TYPES = ["pen", "rect", "ellipse", "arrow", "note"] as const;
export type ShapeType = (typeof SHAPE_TYPES)[number];

/** The active whiteboard tool: a shape to draw, or plain selection. */
export type Tool = ShapeType | "select";

/** Hard caps applied to everything a client sends, so one peer cannot bloat the shared document. */
export const BOARD_LIMITS = {
  maxPoints: 2000,
  maxCoord: 100_000,
  maxShapes: 5000,
  maxNoteChars: 2000,
  maxDocBytes: 8 * 1024 * 1024,
} as const;

/** One object on the board. `points` is flat `[x1, y1, x2, y2, ...]` (pen only); `text` is note only. */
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
}

const clamp = (n: number) => Math.max(-BOARD_LIMITS.maxCoord, Math.min(BOARD_LIMITS.maxCoord, n));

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
});

/**
 * Validates an untrusted shape read from the shared document; returns a safe copy or `null`.
 * `points` is kept only on a `pen` and `text` only on a `note`; anywhere else they are dropped.
 */
export function parseShape(id: string, raw: unknown): Shape | null {
  const parsed = shapeSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { points, text, ...rest } = parsed.data;
  const shape: Shape = { id, ...rest };
  if (rest.type === "pen" && points) shape.points = points;
  if (rest.type === "note" && text !== undefined) shape.text = text;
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
