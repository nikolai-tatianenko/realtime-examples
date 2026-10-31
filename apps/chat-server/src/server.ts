import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import {
  chatMessageInputSchema,
  type ChatClientToServerEvents,
  type ChatMessage,
  type ChatServerToClientEvents,
} from "@realtime/protocol";
import { Server } from "socket.io";
import { createArchive, HISTORY_LIMIT } from "./archive";

export interface ChatServerOptions {
  port: number;
  archivePath: string;
  corsOrigins: string[];
}

/** Start the chat server. Resolves once it is listening; `port` is the real one when `0` was requested. */
export async function startChatServer({ port, archivePath, corsOrigins }: ChatServerOptions) {
  const archive = createArchive(archivePath);
  const history = await archive.load();

  const httpServer = createServer();
  const io = new Server<ChatClientToServerEvents, ChatServerToClientEvents>(httpServer, {
    cors: { origin: corsOrigins },
  });

  io.on("connection", (socket) => {
    socket.emit("loadHistory", history);

    socket.on("message", (input) => {
      const parsed = chatMessageInputSchema.safeParse(input);
      if (!parsed.success) return; // Invalid payloads are dropped; a well-behaved client never sends one.

      const message: ChatMessage = { id: randomUUID(), sentAt: new Date().toISOString(), ...parsed.data };
      history.push(message);
      if (history.length > HISTORY_LIMIT) history.splice(0, history.length - HISTORY_LIMIT);

      void archive.save(history);
      io.emit("message", message);
    });
  });

  await new Promise<void>((resolve) => httpServer.listen(port, resolve));
  const address = httpServer.address();

  return {
    port: typeof address === "object" && address ? address.port : port,
    close: () =>
      new Promise<void>((resolve) => {
        void io.close(() => resolve());
      }),
  };
}
