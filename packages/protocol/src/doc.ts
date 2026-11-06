import { z } from "zod";
import { roomSchema } from "./room";
import { pointerSchema, toolSchema } from "./whiteboard";

/**
 * Who a peer is, shown next to their cursor. Travels in Yjs awareness, so it is client-supplied and
 * untrusted: the colour ends up in a style attribute, so only a plain hex colour is accepted.
 */
export const docPeerSchema = z.object({
  name: z.string().trim().min(1).max(32),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});
export type DocPeer = z.infer<typeof docPeerSchema>;

/**
 * The only fields a client may publish in awareness: its identity, its text selection (y-prosemirror's `cursor`)
 * and its whiteboard state (pointer, selected shape, shape being dragged, active tool).
 */
export const awarenessStateSchema = z
  .object({
    user: docPeerSchema.optional(),
    cursor: z.object({ anchor: z.unknown(), head: z.unknown() }).nullable().optional(),
    pointer: pointerSchema.nullable().optional(),
    selected: z.string().max(64).nullable().optional(),
    dragging: z
      .object({ id: z.string().max(64), at: z.number().finite() })
      .nullable()
      .optional(),
    tool: toolSchema.nullable().optional(),
  })
  .strict();

export function roomFromPath(path: string | undefined): string | null {
  const room = (path ?? "").split("?")[0]?.replace(/^\/+/, "") ?? "";
  const parsed = roomSchema.safeParse(room);
  return parsed.success ? parsed.data : null;
}

export type AwarenessState = z.infer<typeof awarenessStateSchema>;
