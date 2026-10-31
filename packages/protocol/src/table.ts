import { z } from "zod";

export const TABLE_COLUMNS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));
export const TABLE_ROWS = 100;
export const TABLE_LIMITS = { nickname: 32, value: 200 } as const;

/** `A1` … `Z100`. Rejecting anything else keeps the server state bounded. */
export const cellIdSchema = z.string().refine(isCellId, "unknown cell");

export function isCellId(id: string): boolean {
  const match = /^([A-Z])(\d{1,3})$/.exec(id);
  if (!match) return false;
  const row = Number(match[2]);
  return row >= 1 && row <= TABLE_ROWS;
}

export const tableClientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), nickname: z.string().trim().min(1).max(TABLE_LIMITS.nickname) }),
  z.object({
    type: z.literal("edit"),
    cell: cellIdSchema,
    value: z.string().max(TABLE_LIMITS.value),
    author: z.string().trim().min(1).max(TABLE_LIMITS.nickname),
  }),
]);
export type TableClientMessage = z.infer<typeof tableClientMessageSchema>;

export interface CellState {
  value: string;
  author: string;
}

export type TableServerMessage =
  /** Sent once on connect: the whole table, so late joiners see what is already there. */
  | { type: "welcome"; sessionId: string; cells: Record<string, CellState>; online: number }
  /** An edit made by someone else. The sender never receives its own edit back. */
  | { type: "cell"; cell: string; value: string; author: string }
  | { type: "presence"; online: number };
