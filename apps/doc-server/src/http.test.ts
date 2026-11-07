import { mkdtemp } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";
import { startDocServer, type DocServerLimits } from "./server";

const ORIGIN = "http://app.test";
const servers: Array<{ close: () => Promise<void> }> = [];
const providers: WebsocketProvider[] = [];

afterEach(async () => {
  providers.splice(0).forEach((p) => p.destroy());
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function boot(limits?: Partial<DocServerLimits>) {
  const dataDir = await mkdtemp(join(tmpdir(), "doc-http-"));
  const server = await startDocServer({ port: 0, allowedOrigins: [ORIGIN], dataDir, limits });
  servers.push(server);
  const base = `http://127.0.0.1:${server.port}`;
  const call = (path: string, init: RequestInit & { origin?: string | null } = {}) => {
    const { origin = ORIGIN, ...rest } = init;
    const headers = new Headers(rest.headers);
    if (origin) headers.set("origin", origin);
    return fetch(`${base}${path}`, { ...rest, headers });
  };
  const create = (name: unknown) =>
    call("/rooms", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
  return { server, call, create };
}

function client(port: number, room: string) {
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(`ws://127.0.0.1:${port}`, room, doc, {
    WebSocketPolyfill: class extends WebSocket {
      constructor(url: string) {
        super(url, { origin: ORIGIN });
      }
    } as unknown as typeof globalThis.WebSocket,
    disableBc: true,
  });
  providers.push(provider);
  const synced = new Promise<void>((resolve) => provider.once("sync", () => resolve()));
  return { doc, provider, synced };
}

describe("/rooms HTTP API", () => {
  it("creates a workspace and lists it with live presence", async () => {
    const { server, call, create } = await boot();

    const created = await create("Team Plan");
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "team-plan", name: "Team Plan", online: 0 });

    const listed = await (await call("/rooms")).json();
    expect(listed).toEqual({
      rooms: [{ id: "team-plan", name: "Team Plan", online: 0, updatedAt: expect.any(String) }],
    });

    const a = client(server.port, "team-plan");
    await a.synced;
    expect((await (await call("/rooms")).json()).rooms[0].online).toBe(1);
    expect((await (await call("/rooms/team-plan")).json()).online).toBe(1);

    a.provider.destroy();
    await expect.poll(async () => (await (await call("/rooms")).json()).rooms[0].online).toBe(0);
  });

  it("answers 404 for an unknown or invalid id", async () => {
    const { call } = await boot();

    const missing = await call("/rooms/nope");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: expect.any(String) });
    expect((await call("/rooms/..%2F..%2Fetc")).status).toBe(404);
    expect((await call("/nowhere")).status).toBe(404);
  });

  it.each([
    ["an empty name", { name: "" }],
    ["a name of only spaces", { name: "   " }],
    ["a name that is too long", { name: "x".repeat(65) }],
    ["a name that is not a string", { name: 42 }],
    ["no name", {}],
  ])("refuses %s with 400", async (_label, body) => {
    const { call } = await boot();

    const res = await call("/rooms", { method: "POST", body: JSON.stringify(body) });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: expect.any(String) });
  });

  it("refuses a body that is not JSON with 400 and does not leak parser details", async () => {
    const { call } = await boot();

    const res = await call("/rooms", { method: "POST", body: "{nope" });

    expect(res.status).toBe(400);
    expect(await res.text()).not.toMatch(/JSON|position|token/i);
  });

  it("refuses a body over 1 KiB with 413", async () => {
    const { call } = await boot();

    const res = await call("/rooms", { method: "POST", body: JSON.stringify({ name: "x", pad: "y".repeat(2048) }) });

    expect(res.status).toBe(413);
    expect((await (await call("/rooms")).json()).rooms).toEqual([]);
  });

  it("stops reading a chunked body without Content-Length once it passes 1 KiB", async () => {
    const { server, call } = await boot();

    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: server.port, path: "/rooms", method: "POST" }, (res) =>
        resolve(res.statusCode ?? 0),
      );
      req.on("error", reject);
      for (let i = 0; i < 4; i++) req.write("y".repeat(512)); // 2 KiB in chunks: Transfer-Encoding: chunked
      req.end();
    });

    expect(status).toBe(413);
    expect((await (await call("/rooms")).json()).rooms).toEqual([]);
  });

  it("limits creations to 10 per minute per address", async () => {
    const { call, create } = await boot();

    for (let i = 0; i < 10; i++) expect((await create(`Room ${i}`)).status).toBe(201);
    const refused = await create("One too many");

    expect(refused.status).toBe(429);
    expect((await (await call("/rooms")).json()).rooms).toHaveLength(10);
  });

  it("takes the creation budget from the limits, so a test stack can raise it", async () => {
    const { create } = await boot({ maxCreatesPerMinute: 2 });

    expect((await create("One")).status).toBe(201);
    expect((await create("Two")).status).toBe(201);
    expect((await create("Three")).status).toBe(429);
  });

  it("answers 507 with a plain error once the workspace cap is reached", async () => {
    const { call, create } = await boot({ maxWorkspaces: 2 });
    expect((await create("One")).status).toBe(201);
    expect((await create("Two")).status).toBe(201);

    const full = await create("Three");

    expect(full.status).toBe(507);
    expect(await full.json()).toEqual({ error: "The server has reached its limit of workspaces." });
    expect((await (await call("/rooms")).json()).rooms).toHaveLength(2);
  });

  it("refuses a disallowed origin with 403 and no CORS headers", async () => {
    const { call } = await boot();

    for (const res of [
      await call("/rooms", { origin: "http://evil.test" }),
      await call("/rooms", { method: "POST", origin: "http://evil.test", body: JSON.stringify({ name: "x" }) }),
      await call("/rooms", { method: "OPTIONS", origin: "http://evil.test" }),
    ]) {
      expect(res.status).toBe(403);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      expect(res.headers.get("vary")).toBeNull();
    }
    expect((await (await call("/rooms")).json()).rooms).toEqual([]);
  });

  it("echoes an allowed origin and answers a preflight with 204", async () => {
    const { call } = await boot();

    const get = await call("/rooms");
    expect(get.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(get.headers.get("vary")).toBe("Origin");

    const preflight = await call("/rooms", {
      method: "OPTIONS",
      headers: { "access-control-request-method": "POST", "access-control-request-headers": "content-type" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(preflight.headers.get("access-control-allow-methods")).toContain("POST");
    expect(preflight.headers.get("access-control-allow-headers")).toContain("Content-Type");
  });

  it("serves requests without an Origin (non-browser clients) but sends them no CORS headers", async () => {
    const { call } = await boot();

    const res = await call("/rooms", { origin: null });

    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("keeps /health", async () => {
    const { call } = await boot();

    expect((await call("/health", { origin: null })).status).toBe(200);
  });

  it("moves updatedAt on a persisted document edit, never on presence alone", async () => {
    const { server, call, create } = await boot();
    await create("Notes");
    const updatedAt = async () => (await (await call("/rooms/notes")).json()).updatedAt as string;
    const visit = async (edit?: string) => {
      const c = client(server.port, "notes");
      await c.synced;
      c.provider.awareness.setLocalStateField("user", { name: "ann", color: "#ff0000" });
      if (edit) c.doc.getText("t").insert(0, edit);
      await new Promise((r) => setTimeout(r, 100)); // let the frames reach the server
      c.provider.destroy();
      await expect.poll(() => server.stats("notes").connections).toBe(0);
    };

    const createdAt = await updatedAt();
    await visit();
    expect(await updatedAt()).toBe(createdAt);

    await visit("hello");
    const edited = await updatedAt();
    expect(Date.parse(edited)).toBeGreaterThan(Date.parse(createdAt));

    await new Promise((r) => setTimeout(r, 20));
    await visit();
    expect(await updatedAt()).toBe(edited);
  });
});
