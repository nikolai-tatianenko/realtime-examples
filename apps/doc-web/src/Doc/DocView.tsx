import type { DocStatus } from "@realtime/collab-editor";
import type { DocPeer } from "@realtime/protocol";
import { EditorContent, type Editor } from "@tiptap/react";

/** Props for {@link DocView}. */
export interface DocViewProps {
  /** The Tiptap editor, or `null` while the connection is being set up. */
  editor: Editor | null;
  status: DocStatus;
  /** Other people in the room (you are not included). */
  peers: DocPeer[];
  room: string;
  /** Name shown next to your cursor. */
  nickname: string;
  onNicknameChange: (nickname: string) => void;
}

const STATUS_LABEL: Record<DocStatus, string> = {
  connecting: "Connecting…",
  connected: "Connected",
  disconnected: "Offline, changes are kept and will sync",
};

/** Pure presentation: no sockets, no globals. */
export function DocView({ editor, status, peers, room, nickname, onNicknameChange }: DocViewProps) {
  return (
    <main className="doc">
      <header>
        <h1>
          Document <code>{room}</code>
        </h1>
        <label>
          Name
          <input
            data-test-id="doc-username"
            maxLength={32}
            value={nickname}
            onChange={(e) => onNicknameChange(e.target.value)}
          />
        </label>
        <span className="status" data-status={status} data-test-id="doc-status" role="status">
          {STATUS_LABEL[status]}
        </span>
      </header>

      <ul className="peers" aria-label="People in this document" data-test-id="doc-peers">
        {peers.map((peer, i) => (
          <li key={`${peer.name}-${i}`}>
            <span className="dot" style={{ background: peer.color }} aria-hidden="true" />
            {peer.name}
          </li>
        ))}
      </ul>

      <EditorContent editor={editor} className="editor" />
    </main>
  );
}
