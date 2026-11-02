import { resolve } from "node:path";
import { startDocServer } from "./server";

const host = process.env.HOST ?? "127.0.0.1";
const server = await startDocServer({
  port: Number(process.env.PORT ?? 8090),
  host,
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? "http://localhost:5174").split(",").map((o) => o.trim()),
  dataDir: resolve(process.env.DOC_DATA_DIR ?? "./data"),
  limits: { trustProxy: process.env.TRUST_PROXY === "1" },
});
console.log(`[doc] listening on ws://${host}:${server.port}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close().then(() => process.exit(0)));
}
