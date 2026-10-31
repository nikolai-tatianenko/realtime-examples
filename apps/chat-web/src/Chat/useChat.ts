import type {
  ChatClientToServerEvents,
  ChatMessage,
  ChatMessageInput,
  ChatServerToClientEvents,
} from "@realtime/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";

export type ChatStatus = "connecting" | "online" | "offline";

/**
 * Owns the socket for the lifetime of the component.
 * `loadHistory` replaces the list (also after a reconnect), `message` appends.
 */
export function useChat(url: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<ChatStatus>("connecting");
  const socketRef = useRef<Socket<ChatServerToClientEvents, ChatClientToServerEvents> | null>(null);

  useEffect(() => {
    const socket: Socket<ChatServerToClientEvents, ChatClientToServerEvents> = io(url, { transports: ["websocket"] });
    socketRef.current = socket;

    socket.on("connect", () => setStatus("online"));
    socket.on("disconnect", () => setStatus("offline"));
    socket.on("connect_error", () => setStatus("offline"));
    socket.on("loadHistory", setMessages);
    socket.on("message", (message) => setMessages((current) => [...current, message]));

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [url]);

  const send = useCallback((input: ChatMessageInput) => {
    socketRef.current?.emit("message", input);
  }, []);

  return { messages, status, send };
}
