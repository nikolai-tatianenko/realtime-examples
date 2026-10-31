import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { tableClientMessageSchema, type CellState, type TableServerMessage } from "@realtime/protocol";
import { WebSocket, WebSocketServer } from "ws";

export interface TableServerOptions {
  port: number;
  host?: string;
  /** Browser origins allowed to connect. Requests without an Origin header (non-browser clients) are accepted. */
  allowedOrigins: string[];
}

/**
 * Authoritative table state in memory, last-write-wins per cell.
 * Late joiners get the full table in `welcome`; every edit goes to everyone except its author.
 */
export async function startTableServer({ port, host = "127.0.0.1", allowedOrigins }: TableServerOptions) {
  const cells = new Map<string, CellState>();

  // Plain HTTP only answers health checks; the UI is served by the Next.js app.
  const httpServer = createServer((req, res) => {
    res.writeHead(req.url === "/health" ? 200 : 404).end();
  });
  const wss = new WebSocketServer({
    server: httpServer,
    maxPayload: 4 * 1024,
    // Browsers attach cross-site WebSockets to the user's session; the Origin check is the only defence.
    verifyClient: ({ origin }: { origin: string }) => !origin || allowedOrigins.includes(origin),
  });

  const send = (ws: WebSocket, message: TableServerMessage) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  };
  const broadcast = (message: TableServerMessage, except?: WebSocket) => {
    for (const client of wss.clients) if (client !== except) send(client, message);
  };

  wss.on("connection", (ws) => {
    const sessionId = randomUUID().slice(0, 8);
    send(ws, { type: "welcome", sessionId, cells: Object.fromEntries(cells), online: wss.clients.size });
    broadcast({ type: "presence", online: wss.clients.size }, ws);

    ws.on("message", (raw) => {
      let json: unknown;
      try {
        json = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const parsed = tableClientMessageSchema.safeParse(json);
      if (!parsed.success || parsed.data.type !== "edit") return;

      const { cell, value, author } = parsed.data;
      cells.set(cell, { value, author });
      broadcast({ type: "cell", cell, value, author }, ws);
    });

    ws.on("close", () => broadcast({ type: "presence", online: wss.clients.size }));
  });

  await new Promise<void>((resolve) => httpServer.listen(port, host, resolve));
  const address = httpServer.address();

  return {
    port: typeof address === "object" && address ? address.port : port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) client.terminate();
        wss.close(() => httpServer.close(() => resolve()));
      }),
  };
}
