import type { IncomingMessage, ServerResponse } from "node:http";
import { createWorkspaceInputSchema, roomSchema, type Workspace } from "@realtime/protocol";
import { RegistryFullError, type Registry } from "./registry";

/** A create request is `{"name": "..."}`; anything near this size is not one. */
export const MAX_BODY_BYTES = 1024;
/** Workspace creations allowed per client address in each window. */
export const MAX_CREATES_PER_WINDOW = 10;
const CREATE_WINDOW_MS = 60_000;
/** A body that has not arrived by then is abandoned (a client trickling bytes keeps a socket busy). */
const BODY_TIMEOUT_MS = 10_000;

/** A workspace as the dashboard sees it. */
export interface RoomView {
  id: string;
  name: string;
  /** Connections in the room right now. */
  online: number;
  /** Last time the document was written to disk, else when the workspace was created. Presence never moves it. */
  updatedAt: string;
}

export interface HttpDeps {
  /** The same allow-list as the WebSocket. Requests without an Origin (non-browser clients) are served. */
  allowedOrigins: string[];
  registry: Registry;
  online: (id: string) => number;
  modifiedAt: (id: string) => Date | null;
  /** The normalised client address, the same key the WebSocket limits use. */
  clientAddress: (req: IncomingMessage) => string;
  /** Counts one creation attempt for `address`; false once it is over its budget. */
  allowCreate: (address: string) => boolean;
}

/**
 * A fixed-window counter per key. Keys whose window has passed are swept out at most once a window, so a
 * stream of distinct addresses cannot grow the map beyond one window's worth.
 */
export function createRateLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const windows = new Map<string, { start: number; count: number }>();
  let lastSweep = now();
  return (key: string): boolean => {
    const t = now();
    if (t - lastSweep >= windowMs) {
      for (const [k, w] of windows) if (t - w.start >= windowMs) windows.delete(k);
      lastSweep = t;
    }
    const current = windows.get(key);
    if (!current || t - current.start >= windowMs) {
      windows.set(key, { start: t, count: 1 });
      return true;
    }
    current.count++;
    return current.count <= max;
  };
}

export const createCreationLimiter = (max = MAX_CREATES_PER_WINDOW) => createRateLimiter(max, CREATE_WINDOW_MS);

/** Reads at most `limit` bytes; resolves null as soon as the body is longer. */
function readBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => {
      req.destroy();
      reject(new Error("body timeout"));
    }, BODY_TIMEOUT_MS);
    const done = (result: Buffer | null) => {
      clearTimeout(timer);
      req.removeAllListeners("data");
      resolve(result);
    };
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        req.pause(); // stop reading; the response closes the connection
        return done(null);
      }
      chunks.push(chunk);
    });
    req.on("end", () => done(Buffer.concat(chunks)));
    req.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/**
 * The plain-HTTP side of the doc server: `/health` and the workspace registry under `/rooms`.
 * Error bodies are a fixed `{ error }` string: never a stack, a parser message or a file path.
 */
export async function handleHttp(req: IncomingMessage, res: ServerResponse, deps: HttpDeps): Promise<void> {
  const cors: Record<string, string> = {};
  /** Responses to a POST that was refused before its body was read close the connection instead of draining it. */
  const send = (status: number, body?: unknown, extra: Record<string, string> = {}) => {
    const headers: Record<string, string> = { ...cors, ...extra, "Cache-Control": "no-store" };
    if (req.method === "POST" && status >= 400) headers.Connection = "close";
    if (body === undefined) return void res.writeHead(status, headers).end();
    headers["Content-Type"] = "application/json; charset=utf-8";
    headers["X-Content-Type-Options"] = "nosniff";
    res.writeHead(status, headers).end(JSON.stringify(body));
  };

  try {
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/health") return void res.writeHead(200).end();

    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (!deps.allowedOrigins.includes(origin)) return send(403, { error: "origin not allowed" });
      cors["Access-Control-Allow-Origin"] = origin;
      cors.Vary = "Origin";
    }

    const view = (w: Workspace): RoomView => ({
      id: w.id,
      name: w.name,
      online: deps.online(w.id),
      updatedAt: (deps.modifiedAt(w.id) ?? new Date(w.createdAt)).toISOString(),
    });

    const match = /^\/rooms(?:\/([^/]*))?$/.exec(path ?? "");
    if (!match) return send(404, { error: "not found" });
    const rawId = match[1];

    if (req.method === "OPTIONS") {
      return send(204, undefined, {
        "Access-Control-Allow-Methods": rawId === undefined ? "GET, POST, OPTIONS" : "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "600",
      });
    }

    if (rawId !== undefined) {
      if (req.method !== "GET") return send(405, { error: "method not allowed" }, { Allow: "GET, OPTIONS" });
      const id = roomSchema.safeParse(rawId);
      const workspace = id.success ? deps.registry.get(id.data) : undefined;
      return workspace ? send(200, view(workspace)) : send(404, { error: "not found" });
    }

    if (req.method === "GET") return send(200, { rooms: deps.registry.list().map(view) });
    if (req.method !== "POST") return send(405, { error: "method not allowed" }, { Allow: "GET, POST, OPTIONS" });

    // Counted before the body is read, so refused attempts are as cheap as possible and still count.
    if (!deps.allowCreate(deps.clientAddress(req))) {
      return send(429, { error: "too many workspaces created, try again later" }, { "Retry-After": "60" });
    }
    if (Number(req.headers["content-length"] ?? 0) > MAX_BODY_BYTES) return send(413, { error: "body too large" });
    const body = await readBody(req, MAX_BODY_BYTES);
    if (!body) return send(413, { error: "body too large" });

    let json: unknown;
    try {
      json = JSON.parse(body.toString("utf8"));
    } catch {
      return send(400, { error: "invalid body" });
    }
    const input = createWorkspaceInputSchema.safeParse(json);
    if (!input.success) return send(400, { error: "invalid body" });

    return send(201, view(deps.registry.create(input.data.name)));
  } catch (error) {
    if (error instanceof RegistryFullError) {
      return send(507, { error: "The server has reached its limit of workspaces." });
    }
    if (res.headersSent) res.destroy();
    else send(500, { error: "internal error" });
  }
}
