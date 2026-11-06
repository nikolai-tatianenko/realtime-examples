"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createRoom, listRooms, type RoomInfo } from "../api";
import { copy } from "../copy";

const POLL_MS = 3000;

/** What {@link useWorkspaces} returns. */
export interface Workspaces {
  rooms: RoomInfo[];
  /** Plain-English reason the list could not be loaded, or `null`. */
  error: string | null;
  /** False until the first load has finished, so the page can tell "loading" from "empty". */
  loaded: boolean;
  /** Creates a workspace and shows it in the list at once. Rejects with a message safe to show. */
  create(name: string): Promise<RoomInfo>;
  /** Clears the error and loads again right away. */
  retry(): void;
}

/** Loads the workspaces and refreshes them every 3 seconds, so presence stays live without a reload. */
export function useWorkspaces(): Workspaces {
  const [rooms, setRooms] = useState<RoomInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const active = useRef(true);

  const load = useCallback(async () => {
    try {
      const next = await listRooms();
      if (!active.current) return;
      setRooms(next);
      setError(null);
    } catch (e) {
      if (active.current) setError(e instanceof Error ? e.message : copy.serverDown);
    } finally {
      if (active.current) setLoaded(true);
    }
  }, []);

  useEffect(() => {
    active.current = true;
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => {
      active.current = false;
      clearInterval(timer);
    };
  }, [load]);

  const create = useCallback(async (name: string) => {
    const room = await createRoom(name);
    if (active.current) setRooms((current) => [room, ...current.filter((r) => r.id !== room.id)]);
    return room;
  }, []);

  const retry = useCallback(() => {
    setError(null);
    void load();
  }, [load]);

  return { rooms, error, loaded, create, retry };
}
