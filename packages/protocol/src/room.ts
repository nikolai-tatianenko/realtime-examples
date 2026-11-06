import { z } from "zod";

/** A document room. Becomes a file name on the server, so the alphabet is deliberately tiny. */
export const roomSchema = z.string().regex(/^[a-z0-9-]{1,64}$/, "invalid room");
