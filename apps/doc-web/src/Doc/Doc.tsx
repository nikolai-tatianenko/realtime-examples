import type { DocPeer } from "@realtime/protocol";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import { useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useState } from "react";
import { renderCaret } from "./caret";
import { DocView } from "./DocView";
import { useCollabDoc, type DocSession, type DocStatus } from "./useCollabDoc";

const COLORS = ["#d97706", "#2563eb", "#059669", "#db2777", "#7c3aed", "#dc2626"];

/** Props for {@link Doc}. */
interface DocProps {
  /** y-websocket server base URL, e.g. `ws://127.0.0.1:8090`. */
  url: string;
  /** Room (document) name; also the path on the server. */
  room: string;
}

/** Connects the editor to the sync server. All presentation lives in {@link DocView}. */
export default function Doc({ url, room }: DocProps) {
  const { session, status, peers } = useCollabDoc(url, room);
  if (!session)
    return <DocView editor={null} status="connecting" peers={[]} room={room} nickname="" onNicknameChange={() => {}} />;
  return <DocSessionView session={session} status={status} peers={peers} room={room} />;
}

interface DocSessionViewProps {
  session: DocSession;
  status: DocStatus;
  peers: DocPeer[];
  room: string;
}

function DocSessionView({ session, status, peers, room }: DocSessionViewProps) {
  // Random on the client only; the colour is stable for the life of the tab.
  const [me, setMe] = useState<DocPeer>(() => ({
    name: `Guest ${Math.floor(Math.random() * 100) + 1}`,
    color: COLORS[Math.floor(Math.random() * COLORS.length)]!,
  }));

  const editor = useEditor(
    {
      extensions: [
        // Yjs owns undo/redo (per-user), so the editor's own history must be off.
        StarterKit.configure({ undoRedo: false }),
        Collaboration.configure({ document: session.doc }),
        CollaborationCaret.configure({ provider: session.provider, user: me, render: renderCaret }),
      ],
      editorProps: { attributes: { "aria-label": "Document", "data-test-id": "doc-editor" } },
    },
    [session],
  );

  useEffect(() => {
    editor?.commands.updateUser(me);
  }, [editor, me]);

  return (
    <DocView
      editor={editor}
      status={status}
      peers={peers}
      room={room}
      nickname={me.name}
      onNicknameChange={(name) => setMe((current) => ({ ...current, name }))}
    />
  );
}
