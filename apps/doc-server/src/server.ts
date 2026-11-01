import { createServer } from "node:http";
import { awarenessStateSchema, roomFromPath } from "@realtime/protocol";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { WebSocket, WebSocketServer } from "ws";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { createStore } from "./store";

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
/** Coalesce bursts of keystrokes into one disk write. */
const SAVE_DEBOUNCE_MS = 300;
/** A browser tab is one awareness identity; allow a few for reconnect overlap, not hundreds. */
const MAX_AWARENESS_IDS_PER_CONN = 4;
const MAX_AWARENESS_STATE_CHARS = 1024;

export interface DocServerOptions {
  port: number;
  host?: string;
  /** Browser origins allowed to connect. Requests without an Origin header (non-browser clients) are accepted. */
  allowedOrigins: string[];
  dataDir: string;
}

interface Room {
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  /** Awareness client ids each connection introduced, so they can be removed when it leaves. */
  conns: Map<WebSocket, Set<number>>;
  saveTimer?: ReturnType<typeof setTimeout>;
}

/**
 * Yjs sync server. The server holds one replica per room and relays updates; it never decides who
 * "wins" because the CRDT merge is commutative and idempotent. Compare `table-server`, which does decide.
 */
export async function startDocServer({ port, host = "127.0.0.1", allowedOrigins, dataDir }: DocServerOptions) {
  const store = createStore(dataDir);
  const rooms = new Map<string, Room>();

  const httpServer = createServer((req, res) => {
    res.writeHead(req.url === "/health" ? 200 : 404).end();
  });
  const wss = new WebSocketServer({
    server: httpServer,
    maxPayload: 1024 * 1024,
    verifyClient: ({ origin }: { origin: string }) => !origin || allowedOrigins.includes(origin),
  });

  function flush(name: string, room: Room) {
    clearTimeout(room.saveTimer);
    room.saveTimer = undefined;
    store.save(name, Y.encodeStateAsUpdate(room.doc));
  }

  function getRoom(name: string): Room {
    const existing = rooms.get(name);
    if (existing) return existing;

    const doc = new Y.Doc();
    const persisted = store.load(name);
    if (persisted) Y.applyUpdate(doc, persisted);
    const awareness = new awarenessProtocol.Awareness(doc);
    awareness.setLocalState(null); // the server is not a participant
    const room: Room = { doc, awareness, conns: new Map() };

    doc.on("update", (update: Uint8Array) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      broadcast(room, encoding.toUint8Array(encoder));
      clearTimeout(room.saveTimer);
      room.saveTimer = setTimeout(() => flush(name, room), SAVE_DEBOUNCE_MS);
    });
    awareness.on(
      "update",
      ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        const changed = [...added, ...updated, ...removed];
        const owned = origin instanceof WebSocket ? room.conns.get(origin) : undefined;
        added.forEach((id) => owned?.add(id));
        removed.forEach((id) => owned?.delete(id));

        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, changed));
        broadcast(room, encoding.toUint8Array(encoder));
      },
    );

    rooms.set(name, room);
    return room;
  }

  /**
   * Awareness is a map clientID -> state that anyone can write. Without a check, one client could overwrite
   * another person's name and cursor by sending their id.
   *
   * y-websocket clients echo every awareness change they receive back to the server, so "only your own id"
   * would disconnect honest clients. The precise rule is: an update that touches an id owned by another
   * connection is refused only if it would change that state (a newer clock, or a removal), which is exactly
   * what y-protocols would apply. Echoes change nothing and are let through.
   * Also bounded: ids per connection, size of each state, and the shape of the state.
   */
  function acceptAwareness(room: Room, ws: WebSocket, update: Uint8Array): boolean {
    try {
      const decoder = decoding.createDecoder(update);
      const count = decoding.readVarUint(decoder);
      const claimed = new Set(room.conns.get(ws));
      for (let i = 0; i < count; i++) {
        const id = decoding.readVarUint(decoder);
        const clock = decoding.readVarUint(decoder);
        const raw = decoding.readVarString(decoder);
        if (raw.length > MAX_AWARENESS_STATE_CHARS) return false;
        const state: unknown = JSON.parse(raw);
        if (state !== null && !awarenessStateSchema.safeParse(state).success) return false;

        const ownedByOther = [...room.conns].some(([conn, ids]) => conn !== ws && ids.has(id));
        if (ownedByOther) {
          const current = room.awareness.meta.get(id)?.clock ?? -1;
          if (clock > current || (clock === current && state === null)) return false;
        } else {
          claimed.add(id);
        }
      }
      return claimed.size <= MAX_AWARENESS_IDS_PER_CONN;
    } catch {
      return false;
    }
  }

  function broadcast(room: Room, message: Uint8Array) {
    for (const conn of room.conns.keys()) if (conn.readyState === WebSocket.OPEN) conn.send(message);
  }

  wss.on("connection", (ws, req) => {
    const name = roomFromPath(req.url);
    if (!name) return ws.close(1008, "invalid room");

    const room = getRoom(name);
    room.conns.set(ws, new Set());

    ws.on("message", (raw: Buffer) => {
      try {
        const decoder = decoding.createDecoder(new Uint8Array(raw));
        const type = decoding.readVarUint(decoder);
        if (type === MESSAGE_SYNC) {
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, MESSAGE_SYNC);
          syncProtocol.readSyncMessage(decoder, encoder, room.doc, ws);
          if (encoding.length(encoder) > 1) ws.send(encoding.toUint8Array(encoder));
        } else if (type === MESSAGE_AWARENESS) {
          const update = decoding.readVarUint8Array(decoder);
          if (!acceptAwareness(room, ws, update)) return ws.close(1008, "invalid awareness update");
          awarenessProtocol.applyAwarenessUpdate(room.awareness, update, ws);
        }
      } catch {
        ws.close(1003, "malformed message"); // a client that sends garbage is not a client we want
      }
    });

    ws.on("close", () => {
      const owned = room.conns.get(ws) ?? new Set<number>();
      room.conns.delete(ws);
      awarenessProtocol.removeAwarenessStates(room.awareness, [...owned], null);
      if (room.conns.size === 0) {
        flush(name, room);
        room.awareness.destroy();
        room.doc.destroy();
        rooms.delete(name);
      }
    });

    // Offer our state (sync step 1) and the current cursors; the client answers with what we lack.
    const hello = encoding.createEncoder();
    encoding.writeVarUint(hello, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(hello, room.doc);
    ws.send(encoding.toUint8Array(hello));

    const states = room.awareness.getStates();
    if (states.size > 0) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(room.awareness, [...states.keys()]));
      ws.send(encoding.toUint8Array(encoder));
    }
  });

  await new Promise<void>((resolve) => httpServer.listen(port, host, resolve));
  const address = httpServer.address();

  return {
    port: typeof address === "object" && address ? address.port : port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const [name, room] of rooms) flush(name, room); // a debounced save must not be lost on shutdown
        for (const client of wss.clients) client.terminate();
        wss.close(() => httpServer.close(() => resolve()));
      }),
  };
}
