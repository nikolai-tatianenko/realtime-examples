import { z } from "zod";
import { roomSchema } from "./room";
import { BOARD_LIMITS, pointerSchema, toolSchema } from "./whiteboard";

/**
 * Who a peer is, shown next to their cursor. Travels in Yjs awareness, so it is client-supplied and
 * untrusted: the colour ends up in a style attribute, so only a plain hex colour is accepted.
 */
export const docPeerSchema = z.object({
  name: z.string().trim().min(1).max(32),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});
export type DocPeer = z.infer<typeof docPeerSchema>;

/** A shape id as awareness carries it: real ids are 32 hex characters, so 64 is room to spare, not room to grow. */
const shapeIdSchema = z.string().min(1).max(64);
/** A list of shape ids, at most `BOARD_LIMITS.maxSelection` long. */
const shapeIdsSchema = z.array(shapeIdSchema).max(BOARD_LIMITS.maxSelection);

/**
 * The part of the board a person is looking at: the world point at the centre of their view and their zoom. It travels
 * in awareness so others can follow it; bounds are the board's own coordinate limit, so a hostile client cannot throw a follower to
 * a place where the follower's own pointer would no longer pass this schema.
 */
export const viewportSchema = z
  .object({
    x: z.number().finite().min(-BOARD_LIMITS.maxCoord).max(BOARD_LIMITS.maxCoord),
    y: z.number().finite().min(-BOARD_LIMITS.maxCoord).max(BOARD_LIMITS.maxCoord),
    zoom: z.number().finite().min(0.1).max(8),
  })
  .strict();
export type Viewport = z.infer<typeof viewportSchema>;

/**
 * The only fields a client may publish in awareness: its identity, its text selection (y-prosemirror's `cursor`)
 * and its whiteboard state (pointer, selected shapes, shapes being dragged, active tool, the view others may follow).
 */
export const awarenessStateSchema = z
  .object({
    user: docPeerSchema.optional(),
    cursor: z.object({ anchor: z.unknown(), head: z.unknown() }).nullable().optional(),
    pointer: pointerSchema.nullable().optional(),
    selection: z.object({ ids: shapeIdsSchema }).strict().nullable().optional(),
    dragging: z
      .object({ ids: shapeIdsSchema.min(1), at: z.number().finite() })
      .strict()
      .nullable()
      .optional(),
    tool: toolSchema.nullable().optional(),
    viewport: viewportSchema.nullable().optional(),
  })
  .strict();

export function roomFromPath(path: string | undefined): string | null {
  const room = (path ?? "").split("?")[0]?.replace(/^\/+/, "") ?? "";
  const parsed = roomSchema.safeParse(room);
  return parsed.success ? parsed.data : null;
}

export type AwarenessState = z.infer<typeof awarenessStateSchema>;
