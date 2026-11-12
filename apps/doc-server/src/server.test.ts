import { existsSync, readdirSync } from "node:fs";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import WebSocket from "ws";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";
import { DEFAULT_ALLOWED_ORIGINS, normalizeAddress, startDocServer, type DocServerLimits } from "./server";

const ORIGIN = "http://app.test";
const servers: Array<{ close: () => Promise<void> }> = [];
const providers: WebsocketProvider[] = [];
const sockets2: WebSocket[] = [];

afterEach(async () => {
  providers.splice(0).forEach((p) => p.destroy());
  sockets2.splice(0).forEach((ws) => ws.terminate());
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function boot(dataDir?: string, port = 0, limits?: Partial<DocServerLimits>) {
  const dir = dataDir ?? (await mkdtemp(join(tmpdir(), "doc-")));
  const server = await startDocServer({ port, allowedOrigins: [ORIGIN], dataDir: dir, limits });
  servers.push(server);
  return { server, dir };
}

/** A client replica. `connect: false` keeps it offline until `provider.connect()`. */
function client(port: number, room = "lobby", connect = true) {
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(`ws://127.0.0.1:${port}`, room, doc, {
    WebSocketPolyfill: class extends WebSocket {
      constructor(url: string) {
        super(url, { origin: ORIGIN });
      }
    } as unknown as typeof globalThis.WebSocket,
    connect,
    disableBc: true, // no BroadcastChannel shortcut: force everything through the server
  });
  providers.push(provider);
  return { doc, provider, text: doc.getText("t") };
}

const synced = (p: WebsocketProvider) =>
  p.synced
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        const onSync = (isSynced: boolean) => {
          if (!isSynced) return;
          p.off("sync", onSync);
          resolve();
        };
        p.on("sync", onSync);
      });

describe("doc server", () => {
  it("replicates edits between clients and to late joiners", async () => {
    const { server } = await boot();
    const a = client(server.port);
    const b = client(server.port);
    await Promise.all([synced(a.provider), synced(b.provider)]);

    a.text.insert(0, "hello");
    await expect.poll(() => b.text.toString()).toBe("hello");

    const late = client(server.port);
    await synced(late.provider);
    expect(late.text.toString()).toBe("hello");
  });

  it("keeps rooms isolated", async () => {
    const { server } = await boot();
    const a = client(server.port, "one");
    const b = client(server.port, "two");
    await Promise.all([synced(a.provider), synced(b.provider)]);

    a.text.insert(0, "only in one");
    await new Promise((r) => setTimeout(r, 100));

    expect(b.text.toString()).toBe("");
  });

  it("shares cursors/presence through awareness and drops them on disconnect", async () => {
    const { server } = await boot();
    const a = client(server.port);
    const b = client(server.port);
    await Promise.all([synced(a.provider), synced(b.provider)]);

    a.provider.awareness.setLocalStateField("user", { name: "ann", color: "#ff0000" });
    await expect.poll(() => [...b.provider.awareness.getStates().values()].map((s) => s.user?.name)).toContain("ann");

    a.provider.destroy();
    await expect
      .poll(() => [...b.provider.awareness.getStates().values()].map((s) => s.user?.name))
      .not.toContain("ann");
  });

  it("persists documents across a server restart", async () => {
    const first = await boot();
    const a = client(first.server.port, "saved");
    await synced(a.provider);
    a.text.insert(0, "survives restart");
    await new Promise((r) => setTimeout(r, 100)); // let the update reach the server
    a.provider.destroy();
    await first.server.close();
    servers.length = 0;

    const second = await boot(first.dir);
    const b = client(second.server.port, "saved");
    await synced(b.provider);

    expect(b.text.toString()).toBe("survives restart");
  });

  it("rejects browsers from a disallowed origin and invalid room names", async () => {
    const { server } = await boot();

    const evil = new WebSocket(`ws://127.0.0.1:${server.port}/lobby`, { origin: "http://evil.test" });
    expect((await new Promise<Error>((resolve) => evil.once("error", resolve))).message).toContain("401");

    const badRoom = new WebSocket(`ws://127.0.0.1:${server.port}/..%2Fetc`, { origin: ORIGIN });
    const code = await new Promise<number>((resolve) => badRoom.once("close", resolve));
    expect(code).toBe(1008);
  });

  it("closes a connection that sends garbage", async () => {
    const { server } = await boot();
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/lobby`, { origin: ORIGIN });
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));
    ws.send(Buffer.from([0, 99, 99, 99])); // sync message with an unknown sub-type

    expect(await new Promise<number>((resolve) => ws.once("close", resolve))).toBe(1003);
  });

  it("closes a connection that sends a frame over the 1 MiB limit with 1009 and keeps serving everyone else", async () => {
    const { server } = await boot();
    const watcher = client(server.port);
    await synced(watcher.provider);

    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/lobby`, { origin: ORIGIN });
    sockets2.push(ws);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));
    ws.send(Buffer.alloc(1024 * 1024 + 1));

    expect(await new Promise<number>((resolve) => ws.once("close", resolve))).toBe(1009);
    // The server process is still up and still relays.
    const late = client(server.port);
    await synced(late.provider);
    watcher.text.insert(0, "still here");
    await expect.poll(() => late.text.toString()).toBe("still here");
  });

  it.each([
    ["to an invalid room path", "/..%2Fetc", {}],
    ["over the per-address limit", "/lobby", { maxConnectionsPerIpPerRoom: 1 }],
  ])("survives an oversized frame from a socket refused %s", async (_, path, limits) => {
    const { server } = await boot(undefined, 0, limits as Partial<DocServerLimits>);
    const first = client(server.port); // holds the one slot of this address in "lobby" in the limit case
    await synced(first.provider);

    const ws = new WebSocket(`ws://127.0.0.1:${server.port}${path}`, { origin: ORIGIN });
    sockets2.push(ws);
    ws.on("error", () => {});
    ws.once("open", () => ws.send(Buffer.alloc(1024 * 1024 + 1)));
    await new Promise((resolve) => ws.once("close", resolve));

    // The server process is still up: it answers HTTP, and a new client in another room completes its sync.
    const res = await fetch(`http://127.0.0.1:${server.port}/rooms`);
    expect(res.status).toBe(200);
    await synced(client(server.port, "other").provider);
  });

  describe("document size cap", () => {
    /** A sync "update" frame, [type=0][sub=2][len][update], carrying `text` inserted into a fresh replica. */
    const frameOf = (update: Uint8Array) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      encoding.writeVarUint(encoder, 2);
      encoding.writeVarUint8Array(encoder, update);
      return Buffer.from(encoding.toUint8Array(encoder));
    };
    const updateFrame = (text: string) => {
      const doc = new Y.Doc();
      doc.getText("t").insert(0, text);
      return frameOf(Y.encodeStateAsUpdate(doc));
    };
    const rawSocket = async (port: number) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/lobby`, { origin: ORIGIN });
      sockets2.push(ws);
      await new Promise<void>((resolve) => ws.once("open", () => resolve()));
      return ws;
    };
    const closeCode = (ws: WebSocket) => new Promise<number>((resolve) => ws.once("close", resolve));

    it("refuses an update that would push the document past the cap and keeps it from other clients", async () => {
      const { server } = await boot(undefined, 0, { maxDocBytes: 2000 });
      const watcher = client(server.port);
      await synced(watcher.provider);

      const attacker = await rawSocket(server.port);
      attacker.send(updateFrame("BIG".repeat(1000)));

      expect(await closeCode(attacker)).toBe(1009);
      await new Promise((r) => setTimeout(r, 100));
      expect(watcher.text.toString()).not.toContain("BIG");

      const writer = client(server.port);
      await synced(writer.provider);
      writer.text.insert(0, "small edit");
      await expect.poll(() => watcher.text.toString()).toBe("small edit");
    });

    it("refuses a frame whose declared update length is longer than the frame, without measuring the document", async () => {
      const { server } = await boot(undefined, 0, { maxDocBytes: 2000 });
      const ws = await rawSocket(server.port);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      encoding.writeVarUint(encoder, 2);
      encoding.writeVarUint(encoder, 9_000_000); // claims 9 MB, carries nothing
      ws.send(Buffer.from(encoding.toUint8Array(encoder)));

      expect(await closeCode(ws)).toBe(1003);
    });

    it("refuses updates once the room holds the maximum number of structs", async () => {
      const { server } = await boot(undefined, 0, { maxStructsPerRoom: 3 });
      const watcher = client(server.port);
      await synced(watcher.provider);
      const ws = await rawSocket(server.port);

      for (const text of ["a", "b", "c"]) ws.send(updateFrame(text)); // three replicas: one struct each
      await expect.poll(() => watcher.text.toString().length).toBe(3);
      ws.send(updateFrame("d"));

      expect(await closeCode(ws)).toBe(1009);
      await new Promise((r) => setTimeout(r, 100));
      expect(watcher.text.toString()).not.toContain("d");
    });

    /** A room with `maxStructsPerRoom: 3`, filled to the cap, and a client that sees it. */
    const roomAtStructCap = async () => {
      const { server } = await boot(undefined, 0, { maxStructsPerRoom: 3 });
      const watcher = client(server.port);
      await synced(watcher.provider);
      const writer = await rawSocket(server.port);
      for (const text of ["a", "b", "c"]) writer.send(updateFrame(text));
      await expect.poll(() => watcher.text.toString()).toHaveLength(3);
      return { server, watcher };
    };

    it("refuses a delete-only update while the room is at the struct cap (the room is read-only)", async () => {
      const { server, watcher } = await roomAtStructCap();
      // A real delete: a replica holding the room's content removes one character. Its update lists no clients
      // with structs, only a delete set, and deleting inside items is how deletes can split them into more structs.
      const replica = new Y.Doc();
      Y.applyUpdate(replica, Y.encodeStateAsUpdate(watcher.doc));
      let deleteOnly: Uint8Array | undefined;
      replica.on("update", (update: Uint8Array) => (deleteOnly = update));
      replica.getText("t").delete(1, 1);
      const decoder = decoding.createDecoder(deleteOnly!);
      expect(decoding.readVarUint(decoder)).toBe(0); // no struct clients...
      expect(decoding.readVarUint(decoder)).toBeGreaterThan(0); // ...but a non-empty delete set

      const ws = await rawSocket(server.port);
      ws.send(frameOf(deleteOnly!));

      expect(await closeCode(ws)).toBe(1009);
      await new Promise((r) => setTimeout(r, 100));
      expect(watcher.text.toString()).toHaveLength(3);
    });

    it("never refuses the empty update [0,0] at the struct cap", async () => {
      const { server } = await roomAtStructCap();
      const ws = await rawSocket(server.port);
      let closed = false;
      ws.once("close", () => (closed = true));

      ws.send(frameOf(new Uint8Array([0, 0])));
      await new Promise((r) => setTimeout(r, 150));

      expect(closed).toBe(false);
    });

    it("keeps a room at the struct cap joinable and readable, while updates that add structs are still refused", async () => {
      const { server } = await boot(undefined, 0, { maxStructsPerRoom: 3 });
      const writer = await rawSocket(server.port);
      for (const text of ["a", "b", "c"]) writer.send(updateFrame(text));
      await expect.poll(() => server.stats("lobby").connections).toBe(1);
      await new Promise((r) => setTimeout(r, 100)); // the room is now at its cap

      // A fresh client joins: its handshake ends with an empty sync step 2, which must not count as an update.
      const joiner = client(server.port);
      await synced(joiner.provider);
      await new Promise((r) => setTimeout(r, 200));
      expect(joiner.provider.wsconnected).toBe(true);
      expect(joiner.text.toString()).toHaveLength(3);

      const other = await rawSocket(server.port);
      other.send(updateFrame("d"));
      expect(await closeCode(other)).toBe(1009);
      await new Promise((r) => setTimeout(r, 100));
      expect(joiner.text.toString()).not.toContain("d");
      expect(joiner.provider.wsconnected).toBe(true);
    });

    it("counts what is already in the document: updates that fit alone are refused once the total would not", async () => {
      const { server } = await boot(undefined, 0, { maxDocBytes: 2000 });
      const watcher = client(server.port);
      await synced(watcher.provider);
      const ws = await rawSocket(server.port);

      ws.send(updateFrame("a".repeat(1200)));
      await expect.poll(() => watcher.text.toString().length).toBe(1200);
      ws.send(updateFrame("b".repeat(1200)));

      expect(await closeCode(ws)).toBe(1009);
      await new Promise((r) => setTimeout(r, 100));
      expect(watcher.text.toString()).not.toContain("b");
    });
  });

  describe("awareness is not trusted", () => {
    const user = { name: "ann", color: "#ff0000" };
    const closeCode = (ws: WebSocket) => new Promise<number>((resolve) => ws.once("close", resolve));
    const raw = (port: number) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/lobby`, { origin: ORIGIN });
      return new Promise<WebSocket>((resolve) => ws.once("open", () => resolve(ws)));
    };
    /** A hand-built awareness frame: [type=1][len][count][id][clock][json]. */
    const awarenessFrame = (entries: Array<{ id: number; state: unknown; clock?: number }>) => {
      const inner = encoding.createEncoder();
      encoding.writeVarUint(inner, entries.length);
      for (const { id, state, clock = 1 } of entries) {
        encoding.writeVarUint(inner, id);
        encoding.writeVarUint(inner, clock);
        encoding.writeVarString(inner, JSON.stringify(state));
      }
      const outer = encoding.createEncoder();
      encoding.writeVarUint(outer, 1);
      encoding.writeVarUint8Array(outer, encoding.toUint8Array(inner));
      return Buffer.from(encoding.toUint8Array(outer));
    };

    it("lets a client change only its own identity: another client's id is refused", async () => {
      const { server } = await boot();
      const a = client(server.port);
      await synced(a.provider);
      a.provider.awareness.setLocalStateField("user", user);
      const victim = a.doc.clientID;
      const watcher = client(server.port);
      await synced(watcher.provider);
      await expect.poll(() => watcher.provider.awareness.getStates().has(victim)).toBe(true);

      const attacker = await raw(server.port);
      attacker.send(
        awarenessFrame([{ id: victim, clock: 1_000_000, state: { user: { name: "hacked", color: "#000000" } } }]),
      );

      expect(await closeCode(attacker)).toBe(1008);
      expect(watcher.provider.awareness.getStates().get(victim)?.user?.name).toBe("ann");
    });

    it("refuses to remove another client's presence", async () => {
      const { server } = await boot();
      const a = client(server.port);
      await synced(a.provider);
      a.provider.awareness.setLocalStateField("user", user);
      const victim = a.doc.clientID;
      const clock = a.provider.awareness.meta.get(victim)!.clock;
      const watcher = client(server.port);
      await synced(watcher.provider);
      await expect.poll(() => watcher.provider.awareness.getStates().has(victim)).toBe(true);

      const attacker = await raw(server.port);
      attacker.send(awarenessFrame([{ id: victim, clock, state: null }]));

      expect(await closeCode(attacker)).toBe(1008);
      expect(watcher.provider.awareness.getStates().has(victim)).toBe(true);
    });

    it.each([
      ["a colour that is not a hex colour", { user: { name: "eve", color: "red; background:url(//evil.test)" } }],
      ["unknown fields", { user, isAdmin: true }],
      ["an oversized state", { user: { name: "x".repeat(2000), color: "#ff0000" } }],
      ["a selection with a non-string id", { user, selection: { ids: ["a", 7] } }],
      ["a selection of 51 ids", { user, selection: { ids: Array.from({ length: 51 }, (_, i) => `s${i}`) } }],
      ["a selection with an over-long id", { user, selection: { ids: ["x".repeat(65)] } }],
      ["a selection with an extra field", { user, selection: { ids: ["a"], name: "Alice" } }],
      ["a group drag of 51 ids", { user, dragging: { ids: Array.from({ length: 51 }, (_, i) => `s${i}`), at: 1 } }],
      ["a group drag with a non-string id", { user, dragging: { ids: [["a"]], at: 1 } }],
      // Valid fields, but past the size cap: `cursor` is free-form, so the cap is what bounds it.
      ["a state over 8 KiB", { user, cursor: { anchor: "x".repeat(8200), head: null } }],
    ])("closes a connection that publishes %s", async (_label, state) => {
      const { server } = await boot();
      const ws = await raw(server.port);

      ws.send(awarenessFrame([{ id: 4242, state }]));

      expect(await closeCode(ws)).toBe(1008);
    });

    it("relays a full-size selection and group drag: 50 ids of 64 characters each", async () => {
      const { server } = await boot();
      const watcher = client(server.port);
      await synced(watcher.provider);
      const ws = await raw(server.port);
      let closed = false;
      ws.once("close", () => (closed = true));
      const ids = Array.from({ length: 50 }, (_, i) => String(i).padStart(64, "f"));

      ws.send(awarenessFrame([{ id: 4500, state: { user, selection: { ids }, dragging: { ids, at: 1 } } }]));

      await expect.poll(() => watcher.provider.awareness.getStates().get(4500)?.selection?.ids?.length).toBe(50);
      expect(closed).toBe(false);
    });

    it("limits how many identities one connection can claim", async () => {
      const { server } = await boot();
      const ws = await raw(server.port);

      ws.send(awarenessFrame(Array.from({ length: 5 }, (_, i) => ({ id: 100 + i, state: { user } }))));

      expect(await closeCode(ws)).toBe(1008);
    });

    it("lets a client echo everyone it sees (no-ops do not count against the identity cap)", async () => {
      const { server } = await boot();
      const peers = Array.from({ length: 5 }, () => client(server.port));
      await Promise.all(peers.map((p) => synced(p.provider)));
      peers.forEach((p, i) => p.provider.awareness.setLocalStateField("user", { name: `p${i}`, color: "#ff0000" }));
      const watcher = peers[0]!;
      await expect.poll(() => watcher.provider.awareness.getStates().size).toBe(5);

      const ws = await raw(server.port);
      let closed = false;
      ws.once("close", () => (closed = true));
      // What y-websocket does on receiving a room's presence: send all of it back, unchanged.
      const echo = [...watcher.provider.awareness.getStates()].map(([id, state]) => ({
        id,
        state,
        clock: watcher.provider.awareness.meta.get(id)!.clock,
      }));
      ws.send(awarenessFrame(echo));
      await new Promise((r) => setTimeout(r, 150));

      expect(closed).toBe(false);
    });

    it("limits how many distinct ids one connection can cycle through over its lifetime", async () => {
      const { server } = await boot();
      const ws = await raw(server.port);

      // Add then remove each id: the per-moment cap never trips, but every id leaves a clock in server memory.
      for (let id = 2000; id < 2009; id++) {
        ws.send(awarenessFrame([{ id, clock: 1, state: { user } }]));
        ws.send(awarenessFrame([{ id, clock: 2, state: null }]));
      }

      expect(await closeCode(ws)).toBe(1008);
    });

    it("lets a connection reuse the same id as often as it likes", async () => {
      const { server } = await boot();
      const ws = await raw(server.port);
      let closed = false;
      ws.once("close", () => (closed = true));

      for (let clock = 1; clock < 40; clock += 2) {
        ws.send(awarenessFrame([{ id: 3000, clock, state: { user } }]));
        ws.send(awarenessFrame([{ id: 3000, clock: clock + 1, state: null }]));
      }
      await new Promise((r) => setTimeout(r, 200));

      expect(closed).toBe(false);
    });

    it("bounds the whole room, not just each socket", async () => {
      const { server } = await boot(undefined, 0, { maxAwarenessIdsPerRoom: 3 });
      const a = await raw(server.port);
      const b = await raw(server.port);

      a.send(awarenessFrame([4001, 4002].map((id) => ({ id, state: { user } }))));
      b.send(awarenessFrame([{ id: 4003, state: { user } }])); // the room is now at its limit of 3
      const refused = closeCode(b);
      await new Promise((r) => setTimeout(r, 100));
      b.send(awarenessFrame([{ id: 4004, state: { user } }]));

      expect(await refused).toBe(1008);
    });

    it("forgets the clock of a removed id after its TTL", async () => {
      const { server } = await boot(undefined, 0, { metaTtlMs: 100, metaSweepMs: 40 });
      const ws = await raw(server.port);
      for (const id of [4101, 4102, 4103]) {
        ws.send(awarenessFrame([{ id, clock: 1, state: { user } }]));
        ws.send(awarenessFrame([{ id, clock: 2, state: null }]));
      }
      await expect.poll(() => server.stats("lobby").removedClocks).toBe(3);

      await expect.poll(() => server.stats("lobby").removedClocks, { timeout: 2000 }).toBe(0);
    });

    it("evicts the oldest removed clocks beyond the limit, and cycling ids cannot lock honest users out", async () => {
      const { server } = await boot(undefined, 0, { maxRemovedClocksPerRoom: 2, maxAwarenessIdsPerRoom: 3 });
      const attacker = await raw(server.port);
      for (let id = 4301; id <= 4306; id++) {
        attacker.send(awarenessFrame([{ id, clock: 1, state: { user } }]));
        attacker.send(awarenessFrame([{ id, clock: 2, state: null }]));
      }
      await expect.poll(() => server.stats("lobby").connections).toBe(1);
      await new Promise((r) => setTimeout(r, 150));
      expect(server.stats("lobby").removedClocks).toBeLessThanOrEqual(2);

      // The room's live capacity is untouched by all that history: an honest user still gets in.
      const honest = await raw(server.port);
      let closed = false;
      honest.once("close", () => (closed = true));
      honest.send(awarenessFrame([{ id: 4400, state: { user } }]));
      await new Promise((r) => setTimeout(r, 150));

      expect(closed).toBe(false);
      expect(server.stats("lobby").liveIds).toBe(1);

      // ...and a user whose removal clock was evicted can still echo that removal without being disconnected.
      honest.send(awarenessFrame([{ id: 4301, clock: 2, state: null }]));
      await new Promise((r) => setTimeout(r, 150));
      expect(closed).toBe(false);
    });

    it("keeps a removed id's clock until the TTL, so honest echoes of the removal are still harmless", async () => {
      const { server } = await boot(undefined, 0, { metaTtlMs: 60_000, metaSweepMs: 40 });
      const ws = await raw(server.port);
      let closed = false;
      ws.once("close", () => (closed = true));
      ws.send(awarenessFrame([{ id: 4201, clock: 1, state: { user } }]));
      ws.send(awarenessFrame([{ id: 4201, clock: 2, state: null }]));
      await new Promise((r) => setTimeout(r, 200)); // several sweeps, far inside the TTL

      ws.send(awarenessFrame([{ id: 4201, clock: 2, state: null }])); // another client echoing the removal
      await new Promise((r) => setTimeout(r, 150));

      expect(closed).toBe(false);
    });

    const open = (port: number, room = "lobby", headers: Record<string, string> = {}) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/${room}`, { origin: ORIGIN, headers });
      sockets2.push(ws);
      return ws;
    };
    const opened = (ws: WebSocket) => new Promise<void>((resolve) => ws.once("open", () => resolve()));

    it("does not let one address fill a room", async () => {
      const { server } = await boot(undefined, 0, { maxConnectionsPerIpPerRoom: 2, trustProxy: true });
      const a1 = open(server.port, "lobby", { "x-forwarded-for": "10.0.0.1" });
      const a2 = open(server.port, "lobby", { "x-forwarded-for": "10.0.0.1" });
      await Promise.all([opened(a1), opened(a2)]);

      const a3 = open(server.port, "lobby", { "x-forwarded-for": "10.0.0.1" });
      expect(await closeCode(a3)).toBe(1013);

      const other = open(server.port, "lobby", { "x-forwarded-for": "10.0.0.2" }); // a different source still gets in
      await opened(other);
      expect(other.readyState).toBe(WebSocket.OPEN);
    });

    it("ignores X-Forwarded-For unless told to trust the proxy (a client cannot pick its own address)", async () => {
      const { server } = await boot(undefined, 0, { maxConnectionsPerIpPerRoom: 2 });
      const a1 = open(server.port, "lobby", { "x-forwarded-for": "10.0.0.1" });
      const a2 = open(server.port, "lobby", { "x-forwarded-for": "10.0.0.2" });
      await Promise.all([opened(a1), opened(a2)]);

      const a3 = open(server.port, "lobby", { "x-forwarded-for": "10.0.0.3" });

      expect(await closeCode(a3)).toBe(1013);
    });

    it("counts ::ffff:a.b.c.d and a.b.c.d as the same client", async () => {
      const { server } = await boot(undefined, 0, { maxConnectionsPerIpPerRoom: 2, trustProxy: true });
      const a1 = open(server.port, "lobby", { "x-forwarded-for": "10.0.0.1" });
      const a2 = open(server.port, "lobby", { "x-forwarded-for": "::ffff:10.0.0.1" });
      await Promise.all([opened(a1), opened(a2)]);

      expect(await closeCode(open(server.port, "lobby", { "x-forwarded-for": "::ffff:a00:1" }))).toBe(1013);
    });

    it("groups IPv6 clients by /64, so rotating the low bits does not dodge the limit", async () => {
      const { server } = await boot(undefined, 0, { maxConnectionsPerIpPerRoom: 2, trustProxy: true });
      const a1 = open(server.port, "lobby", { "x-forwarded-for": "2001:db8:1:2::1" });
      const a2 = open(server.port, "lobby", { "x-forwarded-for": "2001:db8:1:2:aaaa:bbbb:cccc:dddd" });
      await Promise.all([opened(a1), opened(a2)]);

      expect(await closeCode(open(server.port, "lobby", { "x-forwarded-for": "2001:db8:1:2:1:2:3:4" }))).toBe(1013);
      const elsewhere = open(server.port, "lobby", { "x-forwarded-for": "2001:db8:1:3::1" }); // another /64
      await opened(elsewhere);
      expect(elsewhere.readyState).toBe(WebSocket.OPEN);
    });

    it("ignores an X-Forwarded-For that is not an IP address and uses the socket's", async () => {
      const { server } = await boot(undefined, 0, { maxConnectionsPerIpPerRoom: 2, trustProxy: true });
      const a1 = open(server.port, "lobby", { "x-forwarded-for": "junk-1" });
      const a2 = open(server.port, "lobby", { "x-forwarded-for": "junk-2" });
      await Promise.all([opened(a1), opened(a2)]);

      expect(await closeCode(open(server.port, "lobby", { "x-forwarded-for": "junk-3" }))).toBe(1013);
    });

    it("limits one address across all rooms, and frees the slot when a connection closes", async () => {
      const { server } = await boot(undefined, 0, { maxConnectionsPerIp: 2 });
      const a1 = open(server.port, "one");
      const a2 = open(server.port, "two");
      await Promise.all([opened(a1), opened(a2)]);

      expect(await closeCode(open(server.port, "three"))).toBe(1013);
      expect(server.stats("three").connections).toBe(0); // a refused socket leaves no empty room behind

      a1.close();
      await expect.poll(() => server.stats("one").connections).toBe(0);
      const again = open(server.port, "three");
      await opened(again);
      expect(again.readyState).toBe(WebSocket.OPEN);
    });

    it("limits how many rooms the process keeps open, and lets a connection join a room that is already open", async () => {
      const { server } = await boot(undefined, 0, { maxRooms: 2 });
      const one = open(server.port, "one");
      const two = open(server.port, "two");
      await Promise.all([opened(one), opened(two)]);

      expect(await closeCode(open(server.port, "three"))).toBe(1013);
      expect(server.stats("three").connections).toBe(0);
      const again = open(server.port, "one");
      await opened(again);
      expect(again.readyState).toBe(WebSocket.OPEN);
    });

    it("closes a connection that never completes the sync handshake, but not one that does", async () => {
      const { server } = await boot(undefined, 0, { handshakeTimeoutMs: 150 });
      const silent = open(server.port);
      const honest = client(server.port);
      await synced(honest.provider);

      expect(await closeCode(silent)).toBe(1008);
      await new Promise((r) => setTimeout(r, 200));
      expect(honest.provider.wsconnected).toBe(true);
    });

    it("turns away connections beyond the per-room limit", async () => {
      const { server } = await boot(undefined, 0, { maxConnectionsPerRoom: 2 });
      await raw(server.port);
      await raw(server.port);

      const third = new WebSocket(`ws://127.0.0.1:${server.port}/lobby`, { origin: ORIGIN });

      expect(await closeCode(third)).toBe(1013);
    });

    it("drops removals of ids the server has never seen: no disconnect, no clock written to memory", async () => {
      const { server } = await boot();
      const ws = await raw(server.port);
      let closed = false;
      ws.once("close", () => (closed = true));

      // Honest clients echo removals; an attacker can make them look unknown by evicting clocks. Refusing would
      // kick the honest ones, so the entries are stripped from the frame before y-protocols sees them.
      ws.send(awarenessFrame([{ id: 777, clock: 1_000_000, state: null }]));
      ws.send(
        awarenessFrame([
          { id: 778, clock: 5, state: { user } },
          { id: 779, clock: 9, state: null },
        ]),
      );
      await new Promise((r) => setTimeout(r, 200));

      expect(closed).toBe(false);
      expect(server.stats("lobby")).toMatchObject({ liveIds: 1, removedClocks: 0 }); // 778 applied, 777/779 dropped
    });

    it("refuses a frame with an absurd number of entries", async () => {
      const { server } = await boot();
      const ws = await raw(server.port);

      ws.send(awarenessFrame(Array.from({ length: 257 }, (_, i) => ({ id: 10_000 + i, state: null }))));

      expect(await closeCode(ws)).toBe(1008);
    });

    it("still accepts a normal user + cursor update", async () => {
      const { server } = await boot();
      const ws = await raw(server.port);
      let closed = false;
      ws.once("close", () => (closed = true));

      ws.send(awarenessFrame([{ id: 7, state: { user, cursor: { anchor: { type: 1 }, head: { type: 1 } } } }]));
      await new Promise((r) => setTimeout(r, 150));

      expect(closed).toBe(false);
    });
  });
});

describe("normalizeAddress", () => {
  it.each([
    ["1.2.3.4", "1.2.3.4"],
    ["::ffff:1.2.3.4", "1.2.3.4"],
    ["::ffff:0102:0304", "1.2.3.4"],
    ["::FFFF:1.2.3.4", "1.2.3.4"],
    ["fe80::1%eth0", "fe80:0:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["2001:db8:1:2::1", "2001:db8:1:2::/64"],
    ["2001:DB8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"],
    [" 10.0.0.1 ", "10.0.0.1"],
  ])("%s -> %s", (input, key) => expect(normalizeAddress(input)).toBe(key));

  it.each(["", undefined, "junk", "999.1.1.1", "1.2.3", "2001:db8::zz"])("rejects %j", (input) =>
    expect(normalizeAddress(input)).toBeNull(),
  );

  it("keeps different /64s apart", () => {
    expect(normalizeAddress("2001:db8:1:2::1")).not.toBe(normalizeAddress("2001:db8:1:3::1"));
  });
});

describe("doc server under load and failure", () => {
  const syncFrame = (sub: number, payload: Uint8Array) => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, 0);
    encoding.writeVarUint(encoder, sub);
    encoding.writeVarUint8Array(encoder, payload);
    return Buffer.from(encoding.toUint8Array(encoder));
  };
  /** Sync step 1 with an empty state vector: "send me everything". */
  const step1 = () => syncFrame(0, Y.encodeStateVector(new Y.Doc()));
  const textUpdate = (text: string) => {
    const doc = new Y.Doc();
    doc.getText("t").insert(0, text);
    return Y.encodeStateAsUpdate(doc);
  };
  const rawSocket = async (port: number, room = "lobby") => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/${room}`, { origin: ORIGIN });
    sockets2.push(ws);
    ws.on("error", () => {});
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));
    return ws;
  };
  const closeCode = (ws: WebSocket) => new Promise<number>((resolve) => ws.once("close", resolve));

  it("answers only a couple of full-state requests per connection, then closes it, and keeps serving others", async () => {
    const { server } = await boot();
    const writer = client(server.port);
    await synced(writer.provider);
    writer.text.insert(0, "x".repeat(200_000));
    await new Promise((r) => setTimeout(r, 100));

    const ws = await rawSocket(server.port);
    let replies = 0;
    ws.on("message", () => replies++);
    const closed = closeCode(ws);
    for (let i = 0; i < 10; i++) ws.send(step1());

    expect(await closed).toBe(1008);
    expect(replies).toBeLessThan(6); // the hello, the awareness and at most two answers; not ten full documents
    const late = client(server.port);
    await synced(late.provider);
    expect(late.text.length).toBe(200_000);
  });

  it("closes a connection that does not read with 1013 once its send buffer passes the cap, and keeps serving others", async () => {
    const { server } = await boot(undefined, 0, { maxBufferedBytes: 256 * 1024, maxDocBytes: 64 * 1024 * 1024 });
    const slow = await rawSocket(server.port);
    slow.send(step1());
    await new Promise((r) => setTimeout(r, 100));
    (slow as unknown as { _socket: { pause(): void; resume(): void } })._socket.pause();

    const writer = await rawSocket(server.port);
    for (let i = 0; i < 30; i++)
      writer.send(syncFrame(2, textUpdate(String.fromCharCode(97 + (i % 26)).repeat(200_000))));
    const watcher = client(server.port);
    await synced(watcher.provider);
    await expect.poll(() => watcher.text.length, { timeout: 10_000 }).toBe(30 * 200_000);

    const closed = closeCode(slow);
    (slow as unknown as { _socket: { resume(): void } })._socket.resume();
    expect(await closed).toBe(1013);
  }, 20_000);

  it("keeps running and serving other rooms when a snapshot cannot be written, and saves once it can", async () => {
    const { server, dir } = await boot();
    const writer = client(server.port, "notes");
    await synced(writer.provider);
    await chmod(dir, 0o500); // read-only: the debounced save and the save on the last close both fail
    try {
      writer.text.insert(0, "kept in memory");
      await new Promise((r) => setTimeout(r, 500));
      writer.provider.destroy();
      await new Promise((r) => setTimeout(r, 200));

      const other = client(server.port, "other");
      await synced(other.provider);
      const again = client(server.port, "notes");
      await synced(again.provider);
      expect(again.text.toString()).toBe("kept in memory"); // the unsaved room was not dropped
      again.provider.destroy();
    } finally {
      await chmod(dir, 0o700);
    }
    // The retry writes the snapshot once the directory is writable again.
    const { existsSync } = await import("node:fs");
    await expect.poll(() => existsSync(join(dir, "notes.bin")), { timeout: 5_000 }).toBe(true);
  });

  it("refuses a room whose snapshot is corrupt with 1011, does not overwrite it, and keeps serving other rooms", async () => {
    const dir = await mkdtemp(join(tmpdir(), "doc-"));
    const garbage = Buffer.from("this is not a yjs update");
    await writeFile(join(dir, "broken.bin"), garbage);
    const { server } = await boot(dir);

    const ws = await rawSocket(server.port, "broken");
    expect(await closeCode(ws)).toBe(1011);
    const other = client(server.port, "other");
    await synced(other.provider);
    await server.close();
    servers.splice(servers.indexOf(server), 1);
    const { readFile } = await import("node:fs/promises");
    expect(await readFile(join(dir, "broken.bin"))).toEqual(garbage);
  });

  it("counts an update that failed half way against the size cap, since part of it is already in the document", async () => {
    const { server } = await boot(undefined, 0, { maxDocBytes: 2500 });
    const watcher = client(server.port);
    await synced(watcher.provider);
    // Valid structs followed by a delete set that claims five clients and stops: Yjs integrates the text, then throws.
    const valid = textUpdate("A".repeat(1500));
    const broken = new Uint8Array([...valid.slice(0, -1), 5]);
    const first = await rawSocket(server.port);
    first.send(syncFrame(2, broken)); // y-protocols logs and swallows the error, so the connection stays open
    await expect.poll(() => watcher.text.length).toBe(1500);

    const second = await rawSocket(server.port);
    second.send(syncFrame(2, textUpdate("B".repeat(1500))));
    expect(await closeCode(second)).toBe(1009);
    expect(watcher.text.toString()).not.toContain("B");
  });

  describe("rooms on disk", () => {
    const snapshots = (dir: string) => readdirSync(dir).filter((f) => f.endsWith(".bin"));
    /**
     * Opens `room`, sends one tiny update and resolves with "saved" once its snapshot is on disk (then disconnects,
     * so the room is unloaded and only its file stays), or with the close code if the server refuses the socket.
     */
    const writeOnce = async (port: number, dir: string, room: string): Promise<"saved" | number> => {
      const ws = await rawSocket(port, room);
      const closed = closeCode(ws);
      ws.send(syncFrame(2, textUpdate(room)));
      const saved = new Promise<"saved">((resolve) => {
        const timer = setInterval(() => {
          if (!existsSync(join(dir, `${room}.bin`))) return;
          clearInterval(timer);
          resolve("saved");
        }, 20);
        void closed.then(() => clearInterval(timer));
      });
      const outcome = await Promise.race([saved, closed]);
      if (outcome === "saved") {
        ws.close();
        await closed;
      }
      return outcome;
    };

    it("refuses a new room with 1013 once the snapshots on disk reach the cap, so the directory stays bounded", async () => {
      const { server, dir } = await boot(undefined, 0, { maxRoomsOnDisk: 3 });
      const outcomes: Array<"saved" | number> = [];
      for (let i = 0; i < 6; i++) outcomes.push(await writeOnce(server.port, dir, `spam-${i}`));

      expect(outcomes).toEqual(["saved", "saved", "saved", 1013, 1013, 1013]);
      await new Promise((r) => setTimeout(r, 400)); // past the save debounce
      expect(snapshots(dir)).toHaveLength(3);
    });

    it("counts a loaded room that is not saved yet, so simultaneous new rooms cannot overshoot the cap", async () => {
      const { server, dir } = await boot(undefined, 0, { maxRoomsOnDisk: 2 });
      const a = await rawSocket(server.port, "fresh-a");
      const b = await rawSocket(server.port, "fresh-b"); // neither has written anything yet

      expect(await closeCode(await rawSocket(server.port, "fresh-c"))).toBe(1013);
      a.send(syncFrame(2, textUpdate("a")));
      b.send(syncFrame(2, textUpdate("b")));
      await expect.poll(() => snapshots(dir).length).toBe(2);
    });

    it("still lets a registered workspace and an already saved room connect at the cap, also after a restart", async () => {
      const first = await boot(undefined, 0, { maxRoomsOnDisk: 2 });
      const res = await fetch(`http://127.0.0.1:${first.server.port}/rooms`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Team board" }),
      });
      const { id } = (await res.json()) as { id: string };
      for (const room of ["kept-1", "kept-2"])
        expect(await writeOnce(first.server.port, first.dir, room)).toBe("saved");
      expect(await closeCode(await rawSocket(first.server.port, "one-too-many"))).toBe(1013);

      expect(await writeOnce(first.server.port, first.dir, id)).toBe("saved"); // registered: allowed past the cap
      const old = client(first.server.port, "kept-1");
      await synced(old.provider);
      expect(old.text.toString()).toBe("kept-1");
      old.provider.destroy();
      await first.server.close();
      servers.splice(servers.indexOf(first.server), 1);

      // The known rooms are read from the directory at startup: the cap still holds and saved rooms still open.
      const second = await boot(first.dir, 0, { maxRoomsOnDisk: 2 });
      expect(await closeCode(await rawSocket(second.server.port, "one-too-many"))).toBe(1013);
      const again = client(second.server.port, "kept-2");
      await synced(again.provider);
      expect(again.text.toString()).toBe("kept-2");
      const workspace = client(second.server.port, id);
      await synced(workspace.provider);
      expect(snapshots(first.dir).sort()).toEqual([`${id}.bin`, "kept-1.bin", "kept-2.bin"].sort());
    });

    it("leaves nothing in memory or on disk for a socket refused at the cap", async () => {
      const { server, dir } = await boot(undefined, 0, { maxRoomsOnDisk: 1 });
      expect(await writeOnce(server.port, dir, "only")).toBe("saved");
      await expect.poll(() => server.openRooms()).toBe(0);

      const refused = await rawSocket(server.port, "refused");
      refused.send(syncFrame(2, textUpdate("never stored")));
      expect(await closeCode(refused)).toBe(1013);
      expect(server.openRooms()).toBe(0);
      expect(server.stats("refused").connections).toBe(0);
      await new Promise((r) => setTimeout(r, 400));
      expect(snapshots(dir)).toEqual(["only.bin"]);
    });
  });

  it("allows the development clients from localhost and from 127.0.0.1 by default", () => {
    for (const port of [5174, 3100]) {
      expect(DEFAULT_ALLOWED_ORIGINS).toContain(`http://localhost:${port}`);
      expect(DEFAULT_ALLOWED_ORIGINS).toContain(`http://127.0.0.1:${port}`);
    }
  });
});
