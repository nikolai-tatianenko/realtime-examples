import type { TableServerMessage } from "@realtime/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startTableServer } from "./server";

const servers: Array<{ close: () => Promise<void> }> = [];
const sockets: WebSocket[] = [];

afterEach(async () => {
  sockets.splice(0).forEach((s) => s.terminate());
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function boot() {
  const server = await startTableServer({ port: 0, allowedOrigins: ["http://app.test"] });
  servers.push(server);
  return server.port;
}

/** Buffers every message from the moment of connecting, so none is lost between awaits. */
async function connect(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  sockets.push(ws);
  const inbox: TableServerMessage[] = [];
  const waiting: Array<() => void> = [];
  ws.on("message", (raw) => {
    inbox.push(JSON.parse(raw.toString()));
    waiting.splice(0).forEach((wake) => wake());
  });
  await new Promise<void>((resolve) => ws.once("open", () => resolve()));

  /** Next message of the given type, skipping others (e.g. presence updates). */
  const next = async <T extends TableServerMessage["type"]>(type: T) => {
    for (;;) {
      const index = inbox.findIndex((m) => m.type === type);
      if (index >= 0) return inbox.splice(index, 1)[0] as Extract<TableServerMessage, { type: T }>;
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
  };
  const edit = (cell: string, value: string) => ws.send(JSON.stringify({ type: "edit", cell, value, author: "ann" }));

  return { ws, next, edit, inbox };
}

describe("table server", () => {
  it("relays an edit to the other clients", async () => {
    const port = await boot();
    const a = await connect(port);
    const b = await connect(port);
    await Promise.all([a.next("welcome"), b.next("welcome")]);

    a.edit("B2", "42");

    expect(await b.next("cell")).toEqual({ type: "cell", cell: "B2", value: "42", author: "ann" });
  });

  it("does not echo an edit back to its author", async () => {
    const port = await boot();
    const a = await connect(port);
    const b = await connect(port);
    await Promise.all([a.next("welcome"), b.next("welcome")]);

    a.edit("B2", "42");
    await b.next("cell"); // the server has processed the edit and broadcast it

    expect(a.inbox.some((m) => m.type === "cell")).toBe(false);
  });

  it("gives a late joiner the current table", async () => {
    const port = await boot();
    const a = await connect(port);
    const b = await connect(port);
    await Promise.all([a.next("welcome"), b.next("welcome")]);
    a.edit("A1", "hello");
    await b.next("cell");

    const late = await connect(port);

    expect(await late.next("welcome")).toMatchObject({ cells: { A1: { value: "hello", author: "ann" } } });
  });

  it("ignores malformed and out-of-range messages", async () => {
    const port = await boot();
    const a = await connect(port);
    const b = await connect(port);
    await Promise.all([a.next("welcome"), b.next("welcome")]);

    a.ws.send("not json");
    a.edit("A999", "x");
    a.edit("A2", "ok");

    expect(await b.next("cell")).toMatchObject({ cell: "A2" }); // the first edit b sees is the valid one
  });

  it("reports how many clients are online", async () => {
    const port = await boot();
    const a = await connect(port);
    expect(await a.next("welcome")).toMatchObject({ online: 1 });

    await connect(port);

    expect(await a.next("presence")).toEqual({ type: "presence", online: 2 });
  });

  it("rejects browsers connecting from an origin that is not allowed", async () => {
    const port = await boot();
    const evil = new WebSocket(`ws://127.0.0.1:${port}`, { origin: "http://evil.test" });
    sockets.push(evil);
    const error = await new Promise<Error>((resolve) => evil.once("error", resolve));
    expect(error.message).toContain("401");

    const good = new WebSocket(`ws://127.0.0.1:${port}`, { origin: "http://app.test" });
    sockets.push(good);
    await new Promise<void>((resolve) => good.once("open", () => resolve()));
  });

  it("documents last-write-wins: the earlier of two concurrent edits to one cell is lost", async () => {
    const port = await boot();
    const ann = await connect(port);
    const bob = await connect(port);
    await Promise.all([ann.next("welcome"), bob.next("welcome")]);

    ann.edit("A1", "ann's text");
    bob.edit("A1", "bob's text"); // sent before bob has seen ann's edit
    await Promise.all([ann.next("cell"), bob.next("cell")]);

    const late = await connect(port);
    const { cells } = await late.next("welcome");
    expect(Object.values(cells)).toHaveLength(1); // one cell, one value: somebody's work is gone
    expect(["ann's text", "bob's text"]).toContain(cells.A1!.value);
  });
});
