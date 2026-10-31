import { z } from "zod";

/** Limits are part of the contract: the server enforces them, the UI mirrors them. */
export const CHAT_LIMITS = { username: 32, message: 500 } as const;

/** What a client may send. Everything else on the wire is rejected by the server. */
export const chatMessageInputSchema = z.object({
  username: z.string().trim().min(1).max(CHAT_LIMITS.username),
  message: z.string().trim().min(1).max(CHAT_LIMITS.message),
});
export type ChatMessageInput = z.infer<typeof chatMessageInputSchema>;

/** A stored message. `sentAt` is ISO-8601 UTC; clients format it for their own locale. */
export interface ChatMessage extends ChatMessageInput {
  id: string;
  sentAt: string;
}

export interface ChatServerToClientEvents {
  loadHistory: (history: ChatMessage[]) => void;
  message: (message: ChatMessage) => void;
}

export interface ChatClientToServerEvents {
  /** Payload is `unknown` on purpose: the server validates it with {@link chatMessageInputSchema}. */
  message: (input: unknown) => void;
}
