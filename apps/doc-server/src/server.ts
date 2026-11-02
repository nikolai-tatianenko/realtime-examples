import { createServer, type IncomingMessage } from "node:http";
import { isIP } from "node:net";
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
/**
 * Distinct ids one connection may ever introduce. Removing an id frees its slot above, but its clock stays in
 * `awareness.meta` for the life of the room, so without a lifetime cap one socket could cycle fresh ids
 * (add, remove, repeat) and grow memory without bound. Re-using the same id any number of times is free.
 */
const MAX_AWARENESS_IDS_EVER_PER_CONN = 8;

/** Bounds that stop one source from using up a room or the process. All can be lowered in tests. */
export interface DocServerLimits {
  /** Connections per room; more are closed with 1013 ("try again later"). */
  maxConnectionsPerRoom: number;
  /** Connections per source address in one room. Well below the room limit so one source cannot fill a room. */
  maxConnectionsPerIpPerRoom: number;
  /** Connections per source address across all rooms. */
  maxConnectionsPerIp: number;
  /** A connection that has not sent a sync message by then is closed (honest clients send one on open). */
  handshakeTimeoutMs: number;
  /** Live awareness entries per room; a new id beyond this closes the connection. Removed ids do not count. */
  maxAwarenessIdsPerRoom: number;
  /**
   * Clocks of removed ids kept per room; the oldest are evicted beyond this. They are kept at all because an
   * honest client echoes a removal back with the clock the server held, and an echo of an *unknown* removal is
   * refused. Evicting the oldest first is safe: echoes come within seconds of the removal.
   */
  maxRemovedClocksPerRoom: number;
  /** How long a removed id's clock is kept at least, before the sweep may drop it. */
  metaTtlMs: number;
  metaSweepMs: number;
  /**
   * Take the client address from the last `X-Forwarded-For` entry instead of the socket. Only enable behind
   * exactly one proxy you control that appends to the header; otherwise clients can choose their own address.
   */
  trustProxy: boolean;
}
const DEFAULT_LIMITS: DocServerLimits = {
  maxConnectionsPerRoom: 100,
  maxConnectionsPerIpPerRoom: 10,
  maxConnectionsPerIp: 30,
  handshakeTimeoutMs: 10_000,
  maxAwarenessIdsPerRoom: 1024, // > 100 connections x 8 ids, so honest rooms never reach it
  maxRemovedClocksPerRoom: 4096,
  metaTtlMs: 60_000,
  metaSweepMs: 15_000,
  trustProxy: false,
};
const MAX_AWARENESS_STATE_CHARS = 1024;
/** Echoes carry every peer in the room, so this bounds room size for honest clients and work per frame for others. */
const MAX_AWARENESS_ENTRIES_PER_FRAME = 256;

export interface DocServerOptions {
  port: number;
  host?: string;
  /** Browser origins allowed to connect. Requests without an Origin header (non-browser clients) are accepted. */
  allowedOrigins: string[];
  dataDir: string;
  limits?: Partial<DocServerLimits>;
}

interface Room {
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  /** Awareness client ids each connection introduced, so they can be removed when it leaves. */
  conns: Map<WebSocket, Set<number>>;
  saveTimer?: ReturnType<typeof setTimeout>;
  /** Drops the clocks of long-removed ids so `awareness.meta` tracks the room, not its history. */
  sweeper?: ReturnType<typeof setInterval>;
}

/** IPv6 text (valid per net.isIP) as eight 16-bit groups. */
function expandIPv6(ip: string): number[] {
  let text = ip;
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", tail] = text.split("::");
  const front = head ? head.split(":") : [];
  const back = tail ? tail.split(":") : [];
  const fill = tail === undefined ? 0 : 8 - front.length - back.length;
  return [...front, ...Array<string>(fill).fill("0"), ...back].map((group) => parseInt(group, 16));
}

/**
 * The key a client is limited by, or null when `raw` is not an IP address.
 * - IPv4-mapped IPv6 (`::ffff:1.2.3.4`) is the same client as `1.2.3.4`.
 * - IPv6 is grouped by /64: one customer normally holds a whole /64, so per-address limits on full IPv6
 *   addresses would be free to dodge by rotating the low 64 bits.
 */
export function normalizeAddress(raw: string | undefined): string | null {
  const ip = raw?.trim().split("%")[0]; // drop an IPv6 zone such as fe80::1%eth0
  if (!ip) return null;
  const kind = isIP(ip);
  if (kind === 4) return ip;
  if (kind !== 6) return null;

  const g = expandIPv6(ip);
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return `${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`;
  }
  return `${g
    .slice(0, 4)
    .map((x) => x.toString(16))
    .join(":")}::/64`;
}

/**
 * Yjs sync server. The server holds one replica per room and relays updates; it never decides who
 * "wins" because the CRDT merge is commutative and idempotent. Compare `table-server`, which does decide.
 */
export async function startDocServer({
  port,
  host = "127.0.0.1",
  allowedOrigins,
  dataDir,
  limits: limitOverrides,
}: DocServerOptions) {
  const limits = { ...DEFAULT_LIMITS, ...limitOverrides };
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
    awareness.meta.delete(doc.clientID); // ...so it must not occupy a slot in the room's id budget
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

    room.sweeper = setInterval(() => {
      const now = Date.now();
      for (const [id, meta] of awareness.meta) {
        if (!awareness.getStates().has(id) && now - meta.lastUpdated > limits.metaTtlMs) awareness.meta.delete(id);
      }
    }, limits.metaSweepMs);
    room.sweeper.unref();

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
   * Also bounded: ids per connection (counting only entries that would really create or change a state),
   * size of each state, and the shape of the state.
   *
   * Returns the ids this connection may claim (recorded as owned by the caller, at decision time), or null
   * when the frame must be refused. Limit: without authentication nothing proves a *new* connection is the
   * person who used an id before, so the first connection to introduce a free id owns it.
   */
  function acceptAwareness(
    room: Room,
    ws: WebSocket,
    introduced: Set<number>,
    update: Uint8Array,
  ): { claims: number[]; update: Uint8Array } | null {
    try {
      const decoder = decoding.createDecoder(update);
      const count = decoding.readVarUint(decoder);
      if (count > MAX_AWARENESS_ENTRIES_PER_FRAME) return null;
      const owned = room.conns.get(ws) ?? new Set<number>();
      const claims = new Set<number>();
      const newToRoom = new Set<number>();
      const kept: Array<{ id: number; clock: number; raw: string }> = [];
      for (let i = 0; i < count; i++) {
        const id = decoding.readVarUint(decoder);
        const clock = decoding.readVarUint(decoder);
        const raw = decoding.readVarString(decoder);
        if (raw.length > MAX_AWARENESS_STATE_CHARS) return null;
        const state: unknown = JSON.parse(raw);
        if (state !== null && !awarenessStateSchema.safeParse(state).success) return null;

        const current = room.awareness.meta.get(id)?.clock ?? -1;
        const present = room.awareness.getStates().has(id);
        // What y-protocols would do with this entry: apply a newer clock, or remove a present state at an equal clock.
        const changes = clock > current || (clock === current && state === null && present);
        // A removal of an id with no state still writes its clock into `meta` (memory, and a pinned clock for an id
        // nobody has used yet). Honest clients send such removals as echoes, and an attacker can make them look
        // unknown by evicting clocks, so refusing would disconnect honest users: drop the entry, keep the rest.
        if (state === null && !present) continue;
        kept.push({ id, clock, raw });
        const ownedByOther = [...room.conns].some(([conn, ids]) => conn !== ws && ids.has(id));
        if (ownedByOther) {
          if (changes) return null;
        } else if (changes && state !== null) {
          claims.add(id);
          if (!room.awareness.getStates().has(id)) newToRoom.add(id);
        }
      }
      const total = new Set([...owned, ...claims]).size;
      if (room.awareness.getStates().size + newToRoom.size > limits.maxAwarenessIdsPerRoom) return null;
      const everTotal = new Set([...introduced, ...claims]).size;
      if (total > MAX_AWARENESS_IDS_PER_CONN || everTotal > MAX_AWARENESS_IDS_EVER_PER_CONN) return null;

      if (kept.length === count) return { claims: [...claims], update };
      const sanitized = encoding.createEncoder();
      encoding.writeVarUint(sanitized, kept.length);
      for (const { id, clock, raw } of kept) {
        encoding.writeVarUint(sanitized, id);
        encoding.writeVarUint(sanitized, clock);
        encoding.writeVarString(sanitized, raw);
      }
      return { claims: [...claims], update: encoding.toUint8Array(sanitized) };
    } catch {
      return null;
    }
  }

  /** Keeps `awareness.meta` from tracking history: beyond the limit, the oldest removed clocks go first. */
  function trimRemovedClocks(room: Room) {
    const { meta } = room.awareness;
    const live = room.awareness.getStates();
    if (meta.size - live.size <= limits.maxRemovedClocksPerRoom) return; // cheap check: runs on every cursor move
    const removed = [...meta].filter(([id]) => !live.has(id)).sort((x, y) => x[1].lastUpdated - y[1].lastUpdated);
    removed.slice(0, removed.length - limits.maxRemovedClocksPerRoom).forEach(([id]) => meta.delete(id));
  }

  const ipTotals = new Map<string, number>();
  const ips = new WeakMap<WebSocket, string>();
  const clientIp = (req: IncomingMessage): string => {
    const socketIp = normalizeAddress(req.socket.remoteAddress) ?? "unknown";
    if (!limits.trustProxy) return socketIp;
    const forwarded = req.headers["x-forwarded-for"];
    const last = (Array.isArray(forwarded) ? forwarded.join(",") : forwarded)?.split(",").pop();
    return normalizeAddress(last) ?? socketIp; // not an IP address: ignore the header, use the socket's
  };

  function broadcast(room: Room, message: Uint8Array) {
    for (const conn of room.conns.keys()) if (conn.readyState === WebSocket.OPEN) conn.send(message);
  }

  wss.on("connection", (ws, req) => {
    const name = roomFromPath(req.url);
    if (!name) return ws.close(1008, "invalid room");

    // Admission control runs before the room is created, so a refused socket never leaves an empty room behind.
    const ip = clientIp(req);
    const existing = rooms.get(name);
    const sameIpInRoom = existing ? [...existing.conns.keys()].filter((c) => ips.get(c) === ip).length : 0;
    if (
      (existing && existing.conns.size >= limits.maxConnectionsPerRoom) ||
      sameIpInRoom >= limits.maxConnectionsPerIpPerRoom ||
      (ipTotals.get(ip) ?? 0) >= limits.maxConnectionsPerIp
    ) {
      return ws.close(1013, "too many connections");
    }

    const room = getRoom(name);
    ips.set(ws, ip);
    ipTotals.set(ip, (ipTotals.get(ip) ?? 0) + 1);
    room.conns.set(ws, new Set());
    const introduced = new Set<number>(); // every id this connection has ever introduced, even after removal
    // A socket that connects and then says nothing still holds a slot; honest clients send a sync message at once.
    const handshake = setTimeout(() => ws.close(1008, "no sync handshake"), limits.handshakeTimeoutMs);

    ws.on("message", (raw: Buffer) => {
      try {
        const decoder = decoding.createDecoder(new Uint8Array(raw));
        const type = decoding.readVarUint(decoder);
        if (type === MESSAGE_SYNC) {
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, MESSAGE_SYNC);
          clearTimeout(handshake);
          syncProtocol.readSyncMessage(decoder, encoder, room.doc, ws);
          if (encoding.length(encoder) > 1) ws.send(encoding.toUint8Array(encoder));
        } else if (type === MESSAGE_AWARENESS) {
          const update = decoding.readVarUint8Array(decoder);
          const accepted = acceptAwareness(room, ws, introduced, update);
          if (!accepted) return ws.close(1008, "invalid awareness update");
          accepted.claims.forEach((id) => {
            room.conns.get(ws)?.add(id); // ownership is decided here, not inferred from events later
            introduced.add(id);
          });
          awarenessProtocol.applyAwarenessUpdate(room.awareness, accepted.update, ws);
          trimRemovedClocks(room);
        }
      } catch {
        ws.close(1003, "malformed message"); // a client that sends garbage is not a client we want
      }
    });

    ws.on("close", () => {
      clearTimeout(handshake);
      const total = (ipTotals.get(ip) ?? 1) - 1;
      if (total <= 0) ipTotals.delete(ip);
      else ipTotals.set(ip, total);
      const owned = room.conns.get(ws) ?? new Set<number>();
      room.conns.delete(ws);
      awarenessProtocol.removeAwarenessStates(room.awareness, [...owned], null);
      if (room.conns.size === 0) {
        flush(name, room);
        clearInterval(room.sweeper);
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
    /** Counters for one room, for tests and for the metrics roadmap item. */
    stats: (room: string) => {
      const r = rooms.get(room);
      return {
        connections: r?.conns.size ?? 0,
        liveIds: r?.awareness.getStates().size ?? 0,
        removedClocks: r ? r.awareness.meta.size - r.awareness.getStates().size : 0,
      };
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const [name, room] of rooms) flush(name, room); // a debounced save must not be lost on shutdown
        for (const client of wss.clients) client.terminate();
        wss.close(() => httpServer.close(() => resolve()));
      }),
  };
}
