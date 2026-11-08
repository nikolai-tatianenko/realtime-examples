"use client";

import { editorExtensions, type DocSession, type DocStatus } from "@realtime/collab-editor";
import { docPeerSchema, roomSchema, type DocPeer } from "@realtime/protocol";
import type { Board } from "@realtime/whiteboard";
import { useEditor } from "@tiptap/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createRoom } from "../api";
import { copy } from "../copy";
import { GUEST_COLORS } from "../palette";
import { LookupErrorView, NotFoundView } from "./NotFoundView";
import { useWorkspaceDoc, useWorkspaceLookup } from "./useWorkspaceDoc";
import { WorkspaceView } from "./WorkspaceView";

/**
 * Gate for the workspace page. It checks the id and that the workspace exists, and only then renders
 * {@link LiveWorkspace}, so a bad id never opens a connection.
 */
export default function Workspace({ id }: { id: string }) {
  const lookup = useWorkspaceLookup(id);
  if (lookup.state === "loading") {
    return (
      <main className="page">
        <p role="status" className="muted">
          {copy.checking}
        </p>
      </main>
    );
  }
  if (lookup.state === "error")
    return <LookupErrorView message={lookup.error ?? copy.serverDown} onRetry={lookup.reload} />;
  if (lookup.state === "missing") return <Missing id={id} onCreated={lookup.reload} />;
  return <LiveWorkspace id={id} name={lookup.room?.name ?? id} />;
}

function Missing({ id, onCreated }: { id: string; onCreated(): void }) {
  const router = useRouter();
  const canCreate = roomSchema.safeParse(id).success;
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setCreating(true);
    setError(null);
    try {
      const room = await createRoom(id.replace(/-+/g, " ").trim());
      if (room.id === id) onCreated();
      else router.push(`/w/${room.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : copy.createFailed);
    } finally {
      setCreating(false);
    }
  }

  return <NotFoundView canCreate={canCreate} creating={creating} error={error} onCreate={() => void create()} />;
}

/** Opens the connection for an existing workspace. */
export function LiveWorkspace({ id, name }: { id: string; name: string }) {
  const { session, board, status, peers, full } = useWorkspaceDoc(id);
  // Random values are chosen after mount, never during render, or the server HTML would not match.
  const [me, setMe] = useState<DocPeer | null>(null);
  // What the name field shows. `me` is what is published, and only ever holds a name the server accepts: an empty
  // name would make it close the connection, and the provider would reconnect and send it again, forever.
  const [nickname, setNickname] = useState("");
  useEffect(() => {
    const guest = `Guest ${Math.floor(Math.random() * 100) + 1}`;
    setMe({ name: guest, color: GUEST_COLORS[Math.floor(Math.random() * GUEST_COLORS.length)]! });
    setNickname(guest);
  }, []);

  const onNicknameChange = (text: string) => {
    setNickname(text);
    setMe((current) => {
      if (!current) return current;
      const next = docPeerSchema.safeParse({ ...current, name: text });
      return next.success ? next.data : current; // keep the last valid name while the field is empty
    });
  };

  if (!session || !me) {
    return (
      <WorkspaceView
        name={name}
        editor={null}
        board={null}
        session={null}
        me={me}
        nickname={nickname}
        peers={[]}
        status="connecting"
        full={false}
        onNicknameChange={onNicknameChange}
      />
    );
  }
  return (
    <WorkspaceReady
      name={name}
      session={session}
      board={board}
      me={me}
      nickname={nickname}
      peers={peers}
      status={status}
      full={full}
      onNicknameChange={onNicknameChange}
    />
  );
}

interface WorkspaceReadyProps {
  name: string;
  session: DocSession;
  board: Board | null;
  me: DocPeer;
  nickname: string;
  peers: DocPeer[];
  status: DocStatus;
  full: boolean;
  onNicknameChange(name: string): void;
}

function WorkspaceReady({ session, me, full, ...rest }: WorkspaceReadyProps) {
  const editor = useEditor(
    {
      extensions: editorExtensions(session, me),
      editable: !full,
      // Tiptap's default under Next.js, stated so it stops warning on every render: the editor appears after mount.
      immediatelyRender: false,
      editorProps: { attributes: { "aria-label": copy.documentLabel, "data-test-id": "workspace-editor" } },
    },
    [session],
  );

  useEffect(() => {
    editor?.commands.updateUser(me);
  }, [editor, me]);

  useEffect(() => {
    editor?.setEditable(!full);
  }, [editor, full]);

  return <WorkspaceView {...rest} editor={editor} session={session} me={me} full={full} />;
}
