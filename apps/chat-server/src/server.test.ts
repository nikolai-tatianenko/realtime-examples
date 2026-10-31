import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatMessage } from "@realtime/protocol";
import { io as connect, type Socket } from "socket.io-client";
import { afterEach, describe, expect, it } from "vitest";
import { startChatServer } from "./server";

const open: Array<{ close: () => Promise<void> }> = [];
const sockets: Socket[] = [];

afterEach(async () => {
  sockets.splice(0).forEach((s) => s.disconnect());
  await Promise.all(open.splice(0).map((s) => s.close()));
});

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "chat-"));
  const archivePath = join(dir, "archive.json");
  const server = await startChatServer({ port: 0, archivePath, corsOrigins: [] });
  open.push(server);
  return { server, archivePath };
}

function client(port: number): Socket {
  const socket = connect(`http://localhost:${port}`, { transports: ["websocket"] });
  sockets.push(socket);
  return socket;
}

const once = <T>(socket: Socket, event: string) => new Promise<T>((res) => socket.once(event, res));

describe("chat server", () => {
  it("broadcasts a valid message to every client, sender included", async () => {
    const { server } = await setup();
    const a = client(server.port);
    const b = client(server.port);
    await Promise.all([once(a, "loadHistory"), once(b, "loadHistory")]);

    const received = Promise.all([once<ChatMessage>(a, "message"), once<ChatMessage>(b, "message")]);
    a.emit("message", { username: "ann", message: "hello" });

    for (const m of await received) expect(m).toMatchObject({ username: "ann", message: "hello" });
  });

  it("drops invalid payloads", async () => {
    const { server } = await setup();
    const a = client(server.port);
    await once(a, "loadHistory");

    a.emit("message", { username: "", message: "x" });
    a.emit("message", "nonsense");
    const valid = once<ChatMessage>(a, "message");
    a.emit("message", { username: "ann", message: "ok" });

    expect((await valid).message).toBe("ok"); // the first message the client sees is the valid one
  });

  it("sends history to a late joiner and persists it to disk", async () => {
    const { server, archivePath } = await setup();
    const a = client(server.port);
    await once(a, "loadHistory");
    const sent = once(a, "message");
    a.emit("message", { username: "ann", message: "first" });
    await sent;

    const late = client(server.port);
    const history = await once<ChatMessage[]>(late, "loadHistory");
    expect(history.map((m) => m.message)).toEqual(["first"]);

    await expect.poll(async () => JSON.parse(await readFile(archivePath, "utf8")).length).toBe(1);
  });
});
