import { editorExtensions, useCollabDoc, type DocSession, type DocStatus } from "@realtime/collab-editor";
import { docPeerSchema, type DocPeer } from "@realtime/protocol";
import { useEditor } from "@tiptap/react";
import { useEffect, useState } from "react";
import { DocView } from "./DocView";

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
  // What the name field shows. `me` is what is published, and only ever holds a name the server accepts: an empty
  // name would make it close the connection, and the provider would reconnect and send it again, forever.
  const [nickname, setNickname] = useState(me.name);

  const editor = useEditor(
    {
      extensions: editorExtensions(session, me),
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
      nickname={nickname}
      onNicknameChange={(text) => {
        setNickname(text);
        setMe((current) => {
          const next = docPeerSchema.safeParse({ ...current, name: text });
          return next.success ? next.data : current; // keep the last valid name while the field is empty
        });
      }}
    />
  );
}
