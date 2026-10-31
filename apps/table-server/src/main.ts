import { startTableServer } from "./server";

const server = await startTableServer({
  port: Number(process.env.PORT ?? 8000),
  host: process.env.HOST ?? "127.0.0.1",
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? "http://localhost:3000").split(",").map((o) => o.trim()),
});
console.log(`[table] listening on ws://${process.env.HOST ?? "127.0.0.1"}:${server.port}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close().then(() => process.exit(0)));
}
