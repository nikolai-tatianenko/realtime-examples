import { docPeerSchema, type DocPeer } from "@realtime/protocol";
import { useEffect, useState } from "react";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";

export type DocStatus = "connecting" | "connected" | "disconnected";

export interface DocSession {
  doc: Y.Doc;
  provider: WebsocketProvider;
}

/**
 * Owns the Yjs document and its network provider for the lifetime of the component.
 * Returns `session: null` until the effect has run, so StrictMode's mount/unmount/mount never leaves
 * a destroyed provider in use.
 */
export function useCollabDoc(url: string, room: string) {
  const [session, setSession] = useState<DocSession | null>(null);
  const [status, setStatus] = useState<DocStatus>("connecting");
  const [peers, setPeers] = useState<DocPeer[]>([]);

  useEffect(() => {
    let active = true;
    const doc = new Y.Doc();
    const provider = new WebsocketProvider(url, room, doc);
    const readPeers = () =>
      setPeers(
        [...provider.awareness.getStates().entries()]
          .filter(([id]) => id !== doc.clientID)
          // Awareness is written by other browsers: show only peers that pass the schema.
          .flatMap(([, state]) => {
            const peer = docPeerSchema.safeParse(state.user);
            return peer.success ? [peer.data] : [];
          }),
      );

    provider.on("status", ({ status }: { status: DocStatus }) => setStatus(status));
    // Deferred: the editor sets our own awareness state while React is rendering it, and a state update
    // from there would be an update of this component during the render of another one.
    provider.awareness.on("change", () =>
      queueMicrotask(() => {
        if (active) readPeers();
      }),
    );
    setSession({ doc, provider });

    return () => {
      active = false;
      provider.destroy();
      doc.destroy();
      setSession(null);
      setPeers([]);
    };
  }, [url, room]);

  return { session, status, peers };
}
