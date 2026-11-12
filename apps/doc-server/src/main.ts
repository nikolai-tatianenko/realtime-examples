import { resolve } from "node:path";
import { DEFAULT_ALLOWED_ORIGINS, startDocServer, type DocServerLimits } from "./server";

/** A positive integer from the environment, else undefined (unset or malformed values keep the default). */
const positiveInt = (value: string | undefined) => {
  const n = Number(value);
  return value && Number.isSafeInteger(n) && n > 0 ? n : undefined;
};

const limits: Partial<DocServerLimits> = { trustProxy: process.env.TRUST_PROXY === "1" };
const perIp = positiveInt(process.env.LIMIT_MAX_CONNECTIONS_PER_IP);
const perIpPerRoom = positiveInt(process.env.LIMIT_MAX_CONNECTIONS_PER_IP_PER_ROOM);
if (perIp) limits.maxConnectionsPerIp = perIp;
if (perIpPerRoom) limits.maxConnectionsPerIpPerRoom = perIpPerRoom;
const roomsOnDisk = positiveInt(process.env.LIMIT_MAX_ROOMS_ON_DISK);
if (roomsOnDisk) limits.maxRoomsOnDisk = roomsOnDisk;

const host = process.env.HOST ?? "127.0.0.1";
const server = await startDocServer({
  port: Number(process.env.PORT ?? 8090),
  host,
  allowedOrigins: process.env.ALLOWED_ORIGINS?.split(",").map((o) => o.trim()) ?? DEFAULT_ALLOWED_ORIGINS,
  dataDir: resolve(process.env.DOC_DATA_DIR ?? "./data"),
  limits,
});
console.log(`[doc] listening on ws://${host}:${server.port}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close().then(() => process.exit(0)));
}
