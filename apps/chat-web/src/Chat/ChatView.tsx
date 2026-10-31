import { CHAT_LIMITS, type ChatMessage, type ChatMessageInput } from "@realtime/protocol";
import { useState, type FormEvent } from "react";
import type { ChatStatus } from "./useChat";

/** Props for {@link ChatView}. */
export interface ChatViewProps {
  /** Messages in display order. */
  messages: ChatMessage[];
  /** Connection state, shown next to the title and used to disable sending. */
  status: ChatStatus;
  /** Called with a validated-looking, non-empty message. */
  onSend: (input: ChatMessageInput) => void;
}

const STATUS_LABEL: Record<ChatStatus, string> = { connecting: "Connecting…", online: "Online", offline: "Offline" };

/** Pure presentation: no sockets, no globals. Message text is rendered as text, never as HTML. */
export function ChatView({ messages, status, onSend }: ChatViewProps) {
  const [username, setUsername] = useState("Username");
  const [message, setMessage] = useState("");

  const canSend = status === "online" && username.trim() !== "" && message.trim() !== "";

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSend) return;
    onSend({ username, message });
    setMessage("");
  }

  return (
    <main className="chat">
      <header>
        <h1>Chat</h1>
        <span className="status" data-status={status} data-test-id="chat-status" role="status">
          {STATUS_LABEL[status]}
        </span>
      </header>

      <ul className="history" aria-label="Chat history" data-test-id="chat-history">
        {messages.map((m) => (
          <li key={m.id} data-test-id="chat-message">
            <strong>{m.username}</strong>: {m.message}{" "}
            <time dateTime={m.sentAt}>{new Date(m.sentAt).toLocaleString()}</time>
          </li>
        ))}
      </ul>

      <form onSubmit={submit}>
        <input
          aria-label="Your username"
          data-test-id="chat-username"
          maxLength={CHAT_LIMITS.username}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <input
          aria-label="Message"
          data-test-id="chat-message-input"
          maxLength={CHAT_LIMITS.message}
          placeholder="Write here"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <button type="submit" data-test-id="chat-send" disabled={!canSend}>
          Send
        </button>
      </form>
    </main>
  );
}
