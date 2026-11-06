import { copy } from "./copy";

/** One workspace as the sync server reports it. */
export interface RoomInfo {
  id: string;
  name: string;
  /** People connected right now. */
  online: number;
  /** ISO time of the last change. */
  updatedAt: string;
}

/** An error whose message is safe to show to the user. */
export class ApiError extends Error {}

const base = () => (process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8090").replace(/\/$/, "");

async function send(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(`${base()}${path}`, { cache: "no-store", ...init });
  } catch {
    throw new ApiError(copy.serverDown);
  }
}

function isRoom(value: unknown): value is RoomInfo {
  const r = value as Partial<RoomInfo> | null;
  return !!r && typeof r.id === "string" && typeof r.name === "string" && typeof r.online === "number";
}

async function fixedError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return new ApiError(typeof body?.error === "string" ? body.error : copy.serverDown);
}

/** All workspaces, newest change first as the server orders them. */
export async function listRooms(): Promise<RoomInfo[]> {
  const res = await send("/rooms");
  if (!res.ok) throw new ApiError(copy.serverDown);
  const body = (await res.json().catch(() => null)) as { rooms?: unknown } | null;
  if (!Array.isArray(body?.rooms) || !body.rooms.every(isRoom)) throw new ApiError(copy.serverDown);
  return body.rooms;
}

/** One workspace, or `null` when the server does not know it. */
export async function getRoom(id: string): Promise<RoomInfo | null> {
  const res = await send(`/rooms/${encodeURIComponent(id)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiError(copy.serverDown);
  const room: unknown = await res.json().catch(() => null);
  if (!isRoom(room)) throw new ApiError(copy.serverDown);
  return room;
}

/** Creates a workspace. Rejects with the server's own plain-English message when it refuses. */
export async function createRoom(name: string): Promise<RoomInfo> {
  const res = await send("/rooms", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw await fixedError(res);
  const room: unknown = await res.json().catch(() => null);
  if (!isRoom(room)) throw new ApiError(copy.serverDown);
  return room;
}
