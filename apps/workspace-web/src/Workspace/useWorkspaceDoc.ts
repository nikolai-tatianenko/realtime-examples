"use client";

import { useCollabDoc, type DocStatus } from "@realtime/collab-editor";
import { roomSchema } from "@realtime/protocol";
import { createBoard, type Board } from "@realtime/whiteboard";
import { useCallback, useEffect, useState } from "react";
import { getRoom, type RoomInfo } from "../api";
import { copy } from "../copy";

/** The server closes a socket with this code when the document is over its size limit. */
const TOO_LARGE = 1009;

export const syncUrl = () => process.env.NEXT_PUBLIC_SYNC_URL ?? "ws://127.0.0.1:8090";

/** What {@link useWorkspaceLookup} returns. */
export interface WorkspaceLookup {
  /** `missing` covers both a malformed id and one the server does not know. */
  state: "loading" | "missing" | "ready" | "error";
  room: RoomInfo | null;
  /** Plain-English reason when `state` is `error`. */
  error: string | null;
  /** Asks the server again. */
  reload(): void;
}

/** Checks that `id` is well formed and that the workspace exists. A malformed id never reaches the network. */
export function useWorkspaceLookup(id: string): WorkspaceLookup {
  const valid = roomSchema.safeParse(id).success;
  const [result, setResult] = useState<{ for: string; room: RoomInfo | null; error: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!valid) return;
    let active = true;
    getRoom(id).then(
      (room) => active && setResult({ for: id, room, error: null }),
      (e: unknown) =>
        active && setResult({ for: id, room: null, error: e instanceof Error ? e.message : copy.serverDown }),
    );
    return () => {
      active = false;
    };
  }, [id, valid, attempt]);

  const reload = useCallback(() => {
    setResult(null);
    setAttempt((n) => n + 1);
  }, []);

  if (!valid) return { state: "missing", room: null, error: null, reload };
  if (!result || result.for !== id) return { state: "loading", room: null, error: null, reload };
  if (result.error) return { state: "error", room: null, error: result.error, reload };
  return { state: result.room ? "ready" : "missing", room: result.room, error: null, reload };
}

/**
 * The live document and board of a workspace that is known to exist. Call it only after
 * {@link useWorkspaceLookup} said `ready`: it opens the connection right away.
 */
export function useWorkspaceDoc(id: string) {
  const { session, status, peers } = useCollabDoc(syncUrl(), id);
  const [board, setBoard] = useState<Board | null>(null);
  const [full, setFull] = useState(false);

  useEffect(() => {
    if (!session) return;
    const next = createBoard(session.doc);
    setBoard(next);
    const { provider } = session;
    // y-websocket would reconnect and resend the oversized state forever, so stop it for good.
    const onClose = (event: CloseEvent | null) => {
      if (event?.code === TOO_LARGE) {
        setFull(true);
        provider.disconnect();
      }
    };
    provider.on("connection-close", onClose);
    if (process.env.NEXT_PUBLIC_E2E === "1") {
      (window as unknown as { __workspace?: unknown }).__workspace = { doc: session.doc, board: next, provider };
    }
    return () => {
      provider.off("connection-close", onClose);
      next.undo.destroy();
      setBoard(null);
      setFull(false);
      if (process.env.NEXT_PUBLIC_E2E === "1") delete (window as unknown as { __workspace?: unknown }).__workspace;
    };
  }, [session]);

  const shown: DocStatus = full ? "disconnected" : status;
  return { session, board, status: shown, peers, full };
}
