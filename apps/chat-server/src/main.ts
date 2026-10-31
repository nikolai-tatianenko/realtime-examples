import { resolve } from "node:path";
import { startChatServer } from "./server";

const port = Number(process.env.PORT ?? 8080);
const corsOrigins = (process.env.CORS_ORIGINS ?? "http://localhost:5173").split(",").map((o) => o.trim());
const archivePath = resolve(process.env.CHAT_ARCHIVE_FILE_PATH ?? "./data/chatArchive.json");

const server = await startChatServer({ port, archivePath, corsOrigins });
console.log(`[chat] listening on http://localhost:${server.port} (archive: ${archivePath})`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close().then(() => process.exit(0)));
}
