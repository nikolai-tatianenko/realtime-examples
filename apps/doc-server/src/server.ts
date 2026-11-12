import { createServer, type IncomingMessage } from "node:http";
import { isIP } from "node:net";
import { awarenessStateSchema, BOARD_LIMITS, roomFromPath } from "@realtime/protocol";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { WebSocket, WebSocketServer } from "ws";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { createCreationLimiter, handleHttp, MAX_CREATES_PER_WINDOW } from "./http";
import { createRegistry, DEFAULT_MAX_WORKSPACES } from "./registry";
import { cachedModifiedAt, createStore } from "./store";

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
  /**
   * Encoded size a room's document may reach. A sync update that could push it past this is not applied and
   * its connection is closed with 1009, so one client cannot grow a shared document (and server memory) forever.
   */
  maxDocBytes: number;
  /**
   * Yjs structs a room's document may hold. Encoded bytes understate memory for many tiny items, so this bounds
   * them too: once a room is at or above it, every update except the empty one is refused (1009), deletes
   * included. The empty update (a joining client's sync step 2) still passes, so a full room stays readable.
   */
  maxStructsPerRoom: number;
  /** Rooms open at once in this process; a connection that would open another is closed with 1013. */
  maxRooms: number;
  /**
   * Rooms with a snapshot on disk, plus new rooms open but not saved yet. A connection to a room that is not open,
   * not a registered workspace and not on disk would add one, and is closed with 1013 once the count reaches this.
   * Registered workspaces and saved rooms always open (`maxWorkspaces` bounds the former), so the data directory
   * holds at most `maxRoomsOnDisk + maxWorkspaces` snapshots. Unlike `maxRooms`, closing a room does not free a slot.
   */
  maxRoomsOnDisk: number;
  /** Workspaces the registry holds; `POST /rooms` answers 507 beyond it. */
  maxWorkspaces: number;
  /** Workspace creations per source address per minute; `POST /rooms` answers 429 beyond it. */
  maxCreatesPerMinute: number;
  /**
   * Sync step 1 requests ("send me what I lack", answered with up to the whole document) one connection may send.
   * An honest client sends one when it connects; beyond this the connection is closed with 1008, so one socket
   * cannot make the server encode and queue the document again and again.
   */
  maxSyncRequestsPerConn: number;
  /**
   * Bytes a connection may have queued and not yet sent. A client that stops reading would otherwise make the
   * server hold every broadcast for it in memory; beyond this it is closed with 1013 and nothing more is queued.
   */
  maxBufferedBytes: number;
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
  maxDocBytes: BOARD_LIMITS.maxDocBytes,
  maxStructsPerRoom: 500_000,
  maxRooms: 200,
  maxRoomsOnDisk: 1000,
  maxWorkspaces: DEFAULT_MAX_WORKSPACES,
  maxCreatesPerMinute: MAX_CREATES_PER_WINDOW,
  maxSyncRequestsPerConn: 2,
  maxBufferedBytes: 16 * 1024 * 1024,
};
/** The development clients (doc-web 5174, workspace-web 3100), whether opened as localhost or as 127.0.0.1. */
export const DEFAULT_ALLOWED_ORIGINS = [
  "http://localhost:5174",
  "http://127.0.0.1:5174",
  "http://localhost:3100",
  "http://127.0.0.1:3100",
];
/** After a failed snapshot write, wait this long before trying again, doubling up to the maximum. */
const SAVE_RETRY_MS = 1_000;
const SAVE_RETRY_MAX_MS = 60_000;
/**
 * Largest awareness state, as JSON. A full selection plus a full group drag is 2 x 50 ids of up to 64 characters
 * (about 6.8 KB); everything else a client publishes is a few hundred bytes. The schema bounds every field but the
 * free-form editor `cursor`, so this cap is what bounds that one.
 */
const MAX_AWARENESS_STATE_CHARS = 8 * 1024;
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
  /** The document changed since it was last written; presence alone never sets this, so it never touches the file. */
  dirty: boolean;
  /**
   * An upper bound on the encoded document size: the snapshot it was loaded from plus every update applied
   * since. Cheap to keep; re-measured exactly only when an update would cross the cap.
   */
  sizeBound: number;
  /** `sizeBound` is a fresh measurement and nothing has been applied since, so measuring again would change nothing. */
  sizeExact: boolean;
  /** Drops the clocks of long-removed ids so `awareness.meta` tracks the room, not its history. */
  sweeper?: ReturnType<typeof setInterval>;
  /** Delay before the next save attempt after a failed one; 0 while saves succeed. */
  retryMs: number;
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
  const registry = createRegistry(dataDir, { maxWorkspaces: limits.maxWorkspaces });
  const rooms = new Map<string, Room>();
  /**
   * Rooms with a snapshot on disk: read from the directory once here, then added to by each first save, never read
   * again per connection. `unsaved` holds the new rooms that are open but have not been written yet; both count
   * against `maxRoomsOnDisk`. Admission and `getRoom` run in one synchronous step, so simultaneous connections
   * cannot overshoot the cap: each new room is counted before the next connection is looked at.
   */
  const onDisk = new Set(store.list());
  const unsaved = new Set<string>();
  const allowCreate = createCreationLimiter(limits.maxCreatesPerMinute);

  const httpServer = createServer((req, res) => {
    void handleHttp(req, res, {
      allowedOrigins,
      registry,
      online: (id) => rooms.get(id)?.conns.size ?? 0,
      modifiedAt: (id) => modified.get(id),
      clientAddress: clientIp,
      allowCreate,
    });
  });
  const wss = new WebSocketServer({
    server: httpServer,
    maxPayload: BOARD_LIMITS.maxFrameBytes,
    verifyClient: ({ origin }: { origin: string }) => !origin || allowedOrigins.includes(origin),
  });

  /** When each room's snapshot was last written: read from disk once per room, then kept up to date by `flush`. */
  const modified = cachedModifiedAt(
    (room) => store.modifiedAt(room),
    (room) => registry.get(room) !== undefined,
  );
  let closing = false;

  /**
   * Writes the room's snapshot if it changed. A failed write (disk full, read-only directory) is logged, the room
   * stays dirty and the write is tried again later with a growing delay; a room that cannot be saved is never
   * dropped, so nothing in it is lost while the disk recovers. Returns whether the room is safely on disk.
   */
  function flush(name: string, room: Room): boolean {
    clearTimeout(room.saveTimer);
    room.saveTimer = undefined;
    if (!room.dirty) return true;
    try {
      store.save(name, Y.encodeStateAsUpdate(room.doc));
    } catch (error) {
      room.retryMs = Math.min(SAVE_RETRY_MAX_MS, room.retryMs ? room.retryMs * 2 : SAVE_RETRY_MS);
      console.error(`[doc] could not save room "${name}"${closing ? "" : `, retrying in ${room.retryMs} ms`}:`, error);
      if (closing) return false;
      room.saveTimer = setTimeout(() => {
        if (flush(name, room) && room.conns.size === 0) dispose(name, room);
      }, room.retryMs);
      room.saveTimer.unref();
      return false;
    }
    room.dirty = false;
    room.retryMs = 0;
    onDisk.add(name);
    unsaved.delete(name);
    modified.touch(name);
    return true;
  }

  /** Forgets a room nobody is in. Only called once its snapshot is safely written. */
  function dispose(name: string, room: Room) {
    clearTimeout(room.saveTimer);
    clearInterval(room.sweeper);
    room.awareness.destroy();
    room.doc.destroy();
    rooms.delete(name);
    unsaved.delete(name); // closed without a single edit: nothing was written, so it no longer counts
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
    const room: Room = {
      doc,
      awareness,
      conns: new Map(),
      dirty: false,
      sizeBound: persisted?.length ?? 0,
      sizeExact: false,
      retryMs: 0,
    };

    doc.on("update", (update: Uint8Array) => {
      room.dirty = true;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      broadcast(room, encoding.toUint8Array(encoder));
      if (room.retryMs) return; // a failed save is already scheduled to try again; do not hammer the disk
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

  /**
   * The Yjs update a sync message carries (step 2 or update): its byte length and whether it is the empty update.
   * Null for step 1, which changes nothing. Read from a copy of the decoder, so the message itself is handled
   * unchanged afterwards. Throws (the caller closes with 1003) when the declared length is longer than the bytes
   * the frame holds: otherwise a 6-byte frame claiming megabytes would make the cap check measure the document.
   *
   * A v1 update is [clients with structs][structs...][clients in the delete set][ranges...]. It is empty, and so
   * cannot change the store, only when both counts are 0: exactly what a joining client sends as its step 2. Only
   * the two counts are read; the delete set's ranges are never walked. Anything else counts as able to change the
   * store, including delete-only updates (a delete inside an item splits it into more structs).
   */
  function incomingUpdate(decoder: decoding.Decoder): { length: number; empty: boolean } | null {
    const peek = decoding.clone(decoder);
    const kind = decoding.readVarUint(peek);
    if (kind !== syncProtocol.messageYjsSyncStep2 && kind !== syncProtocol.messageYjsUpdate) return null;
    const length = decoding.readVarUint(peek);
    if (length > peek.arr.length - peek.pos) throw new Error("update length exceeds frame");
    const empty = length === 2 && decoding.readVarUint(peek) === 0 && decoding.readVarUint(peek) === 0;
    return { length, empty };
  }

  /**
   * Structs across every client in the document's store: what memory grows with, beyond encoded bytes.
   * `doc.store.pendingStructs` and `pendingDs` (waiting for missing dependencies) are not counted: they are held
   * as encoded updates, so their memory is already bounded by the byte cap through `sizeBound`.
   */
  function structCount(doc: Y.Doc): number {
    let count = 0;
    for (const structs of doc.store.clients.values()) count += structs.length;
    return count;
  }

  /**
   * Whether `incoming` more bytes still fit under the cap. An applied update can grow the encoded state by at
   * most about its own length, so `sizeBound + incoming` is a safe over-estimate; only when that crosses the cap
   * is the real size measured (deletes and merges make it smaller), and the update is refused if it still does.
   * The bound counts every applied update, including ones Yjs only holds as pending, so pending structs cannot
   * be used to grow memory past the cap either.
   */
  function fitsCap(room: Room, incoming: number): boolean {
    if (incoming > limits.maxDocBytes) return false; // cannot fit whatever the document holds: no need to measure
    if (room.sizeBound + incoming <= limits.maxDocBytes) return true;
    if (!room.sizeExact) {
      // Measured at most once per applied update, so repeated refusals cannot make the server encode again and again.
      room.sizeBound = Y.encodeStateAsUpdate(room.doc).length;
      room.sizeExact = true;
    }
    return room.sizeBound + incoming <= limits.maxDocBytes;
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

  /**
   * Sends unless the connection already has more than `maxBufferedBytes` queued: a client that stops reading is
   * closed with 1013 instead of making the server hold every later message for it.
   */
  function send(ws: WebSocket, message: Uint8Array) {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > limits.maxBufferedBytes) return ws.close(1013, "too slow");
    ws.send(message);
  }

  function broadcast(room: Room, message: Uint8Array) {
    for (const conn of room.conns.keys()) send(conn, message);
  }

  wss.on("connection", (ws, req) => {
    // `ws` reports a bad frame (one over `maxPayload`, invalid UTF-8, a protocol error) as an "error" event and closes
    // the socket itself (1009 for an oversized frame), and "close" below cleans up. Without a listener the event
    // would be thrown and take the whole server down, so one client could stop every room. It comes first: a socket
    // refused below (bad room, over a limit) can still send a frame before its close completes.
    ws.on("error", () => {});
    const name = roomFromPath(req.url);
    if (!name) return ws.close(1008, "invalid room");

    // Admission control runs before the room is created, so a refused socket never leaves an empty room behind.
    const ip = clientIp(req);
    const existing = rooms.get(name);
    const sameIpInRoom = existing ? [...existing.conns.keys()].filter((c) => ips.get(c) === ip).length : 0;
    if (
      (existing && existing.conns.size >= limits.maxConnectionsPerRoom) ||
      (!existing && rooms.size >= limits.maxRooms) ||
      sameIpInRoom >= limits.maxConnectionsPerIpPerRoom ||
      (ipTotals.get(ip) ?? 0) >= limits.maxConnectionsPerIp
    ) {
      return ws.close(1013, "too many connections");
    }
    const isNew = !existing && !onDisk.has(name) && registry.get(name) === undefined;
    if (isNew && onDisk.size + unsaved.size >= limits.maxRoomsOnDisk) return ws.close(1013, "too many rooms");

    let room: Room;
    try {
      room = getRoom(name);
    } catch (error) {
      // An unreadable or corrupt snapshot. Refuse the room rather than start it empty: an empty room's first save
      // would overwrite the file, and what is in it may still be recoverable by hand.
      console.error(`[doc] could not load room "${name}"; refusing connections to it:`, error);
      return ws.close(1011, "room unavailable");
    }
    if (isNew) unsaved.add(name);
    ips.set(ws, ip);
    ipTotals.set(ip, (ipTotals.get(ip) ?? 0) + 1);
    room.conns.set(ws, new Set());
    const introduced = new Set<number>(); // every id this connection has ever introduced, even after removal
    // A socket that connects and then says nothing still holds a slot; honest clients send a sync message at once.
    const handshake = setTimeout(() => ws.close(1008, "no sync handshake"), limits.handshakeTimeoutMs);
    let syncRequests = 0;

    ws.on("message", (raw: Buffer) => {
      try {
        const decoder = decoding.createDecoder(new Uint8Array(raw));
        const type = decoding.readVarUint(decoder);
        if (type === MESSAGE_SYNC) {
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, MESSAGE_SYNC);
          clearTimeout(handshake);
          const incoming = incomingUpdate(decoder);
          if (incoming === null && ++syncRequests > limits.maxSyncRequestsPerConn) {
            return ws.close(1008, "too many sync requests");
          }
          // The struct cap exempts only the empty update, so a room at the cap stays joinable and readable (a joining
          // client's step 2 is empty) but is read-only: inserts and deletes alike are refused, as at the byte cap.
          // It is checked before applying, so one frame can overshoot it by that frame's structs; the byte cap and
          // the 1 MiB frame limit bound that overshoot, and every later non-empty update is refused.
          if (
            incoming !== null &&
            (!fitsCap(room, incoming.length) || (!incoming.empty && structCount(room.doc) >= limits.maxStructsPerRoom))
          ) {
            return ws.close(1009, "document too large");
          }
          try {
            syncProtocol.readSyncMessage(decoder, encoder, room.doc, ws);
          } finally {
            // Counted even when reading fails: part of the update may already be in the document. (y-protocols logs
            // and swallows errors from applying an update, so this is a second line of defence.)
            if (incoming !== null) {
              room.sizeBound += incoming.length;
              room.sizeExact = false;
            }
          }
          if (encoding.length(encoder) > 1) send(ws, encoding.toUint8Array(encoder));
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
      // A room whose save failed stays in memory and is dropped by the retry once its snapshot is written.
      if (room.conns.size === 0 && flush(name, room)) dispose(name, room);
    });

    // Offer our state (sync step 1) and the current cursors; the client answers with what we lack.
    const hello = encoding.createEncoder();
    encoding.writeVarUint(hello, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(hello, room.doc);
    send(ws, encoding.toUint8Array(hello));

    const states = room.awareness.getStates();
    if (states.size > 0) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(room.awareness, [...states.keys()]));
      send(ws, encoding.toUint8Array(encoder));
    }
  });

  await new Promise<void>((resolve) => httpServer.listen(port, host, resolve));
  const address = httpServer.address();

  return {
    port: typeof address === "object" && address ? address.port : port,
    /** Rooms held in memory, for tests. */
    openRooms: () => rooms.size,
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
        closing = true; // a save that fails now is logged, not retried
        for (const [name, room] of rooms) flush(name, room); // a debounced save must not be lost on shutdown
        for (const client of wss.clients) client.terminate();
        wss.close(() => httpServer.close(() => resolve()));
      }),
  };
}
