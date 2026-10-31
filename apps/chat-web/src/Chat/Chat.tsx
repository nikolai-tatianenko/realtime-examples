import { useChat } from "./useChat";
import { ChatView } from "./ChatView";

/** Props for {@link Chat}. */
interface ChatProps {
  /** Socket.IO server URL, e.g. `http://localhost:8080`. */
  url: string;
}

/** Connects the chat UI to the realtime server. All presentation lives in {@link ChatView}. */
export default function Chat({ url }: ChatProps) {
  const { messages, status, send } = useChat(url);
  return <ChatView messages={messages} status={status} onSend={send} />;
}
