import { z } from "zod";

/** A document room. Becomes a file name on the server, so the alphabet is deliberately tiny. */
export const roomSchema = z.string().regex(/^[a-z0-9-]{1,64}$/, "invalid room");

/**
 * Who a peer is, shown next to their cursor. Travels in Yjs awareness, so it is client-supplied and
 * untrusted: the colour ends up in a style attribute, so only a plain hex colour is accepted.
 */
export const docPeerSchema = z.object({
  name: z.string().trim().min(1).max(32),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});
export type DocPeer = z.infer<typeof docPeerSchema>;

/** The only fields a client may publish in awareness: its identity and its selection (y-prosemirror's `cursor`). */
export const awarenessStateSchema = z
  .object({
    user: docPeerSchema.optional(),
    cursor: z.object({ anchor: z.unknown(), head: z.unknown() }).nullable().optional(),
  })
  .strict();

export function roomFromPath(path: string | undefined): string | null {
  const room = (path ?? "").split("?")[0]?.replace(/^\/+/, "") ?? "";
  const parsed = roomSchema.safeParse(room);
  return parsed.success ? parsed.data : null;
}
