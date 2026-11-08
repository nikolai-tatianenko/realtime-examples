import type { DocSession, DocStatus } from "@realtime/collab-editor";
import type { DocPeer } from "@realtime/protocol";
import type { Board } from "@realtime/whiteboard";
import { EditorContent, type Editor } from "@tiptap/react";
import { BoardArea } from "../Board/BoardArea";
import { copy } from "../copy";

/** Props for {@link WorkspaceView}. */
export interface WorkspaceViewProps {
  /** The workspace's display name. */
  name: string;
  /** The Tiptap editor, or `null` while the connection is being set up. */
  editor: Editor | null;
  board: Board | null;
  session: DocSession | null;
  /** The local user as published to others, or `null` until it has been chosen after mount. */
  me: DocPeer | null;
  /** What the name field shows; may be empty or blank while the user types, unlike `me.name`. */
  nickname: string;
  /** Other people in the workspace (not you). */
  peers: DocPeer[];
  status: DocStatus;
  /** True when the server refused the document as too large. */
  full: boolean;
  onNicknameChange(name: string): void;
}

const STATUS_TEXT: Record<DocStatus, string> = {
  connecting: copy.statusConnecting,
  connected: copy.statusConnected,
  disconnected: copy.statusOffline,
};

/** The workspace page: header, the document on the left and the whiteboard on the right. Holds no state. */
export function WorkspaceView(props: WorkspaceViewProps) {
  const { name, editor, board, session, me, nickname, peers, status, full, onNicknameChange } = props;
  return (
    <main className="ws">
      <header className="ws-header">
        <a href="/" className="ws-back" data-test-id="workspace-back">
          {copy.backToList}
        </a>
        <h1 data-test-id="workspace-name">{name}</h1>
        <span className="status" data-status={status} data-test-id="workspace-status" role="status">
          {full ? copy.full : STATUS_TEXT[status]}
        </span>
        <ul className="peers" aria-label={copy.peersLabel} data-test-id="workspace-peers">
          {peers.map((peer, i) => (
            <li key={`${peer.name}-${i}`}>
              <span className="dot" style={{ background: peer.color }} aria-hidden="true" />
              {peer.name}
            </li>
          ))}
        </ul>
        <label className="ws-name">
          {copy.yourName}
          <input
            data-test-id="workspace-username"
            maxLength={32}
            value={nickname}
            disabled={!me}
            onChange={(e) => onNicknameChange(e.target.value)}
          />
        </label>
      </header>

      <div className="ws-panes">
        <section className="ws-doc" aria-label={copy.documentLabel} data-test-id="workspace-doc">
          <EditorContent editor={editor} className="editor" />
        </section>
        <section className="ws-board" aria-label={copy.boardLabel}>
          {board && session && me && <BoardArea board={board} session={session} me={me} peers={peers} />}
        </section>
      </div>
    </main>
  );
}
