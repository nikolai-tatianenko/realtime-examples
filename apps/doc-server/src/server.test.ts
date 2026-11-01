import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as encoding from "lib0/encoding";
import WebSocket from "ws";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";
import { startDocServer } from "./server";

const ORIGIN = "http://app.test";
const servers: Array<{ close: () => Promise<void> }> = [];
const providers: WebsocketProvider[] = [];

afterEach(async () => {
  providers.splice(0).forEach((p) => p.destroy());
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function boot(dataDir?: string, port = 0) {
  const dir = dataDir ?? (await mkdtemp(join(tmpdir(), "doc-")));
  const server = await startDocServer({ port, allowedOrigins: [ORIGIN], dataDir: dir });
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
    ])("closes a connection that publishes %s", async (_label, state) => {
      const { server } = await boot();
      const ws = await raw(server.port);

      ws.send(awarenessFrame([{ id: 4242, state }]));

      expect(await closeCode(ws)).toBe(1008);
    });

    it("limits how many identities one connection can claim", async () => {
      const { server } = await boot();
      const ws = await raw(server.port);

      ws.send(awarenessFrame(Array.from({ length: 5 }, (_, i) => ({ id: 100 + i, state: { user } }))));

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
