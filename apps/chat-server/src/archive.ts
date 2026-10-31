import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ChatMessage } from "@realtime/protocol";

/** Messages kept in memory, on disk and sent to a joining client. */
export const HISTORY_LIMIT = 500;

/**
 * JSON-file persistence. Writes are serialised and atomic (temp file + rename), so a crash mid-write
 * cannot corrupt the archive and two quick messages cannot interleave.
 */
export function createArchive(path: string) {
  let pending: Promise<void> = Promise.resolve();

  return {
    async load(): Promise<ChatMessage[]> {
      try {
        const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
        return Array.isArray(parsed) ? (parsed as ChatMessage[]).slice(-HISTORY_LIMIT) : [];
      } catch {
        return [];
      }
    },
    save(history: readonly ChatMessage[]): Promise<void> {
      const snapshot = JSON.stringify(history);
      // A failed write is logged and swallowed so it cannot block the writes queued behind it.
      pending = pending
        .then(async () => {
          await mkdir(dirname(path), { recursive: true });
          await writeFile(`${path}.tmp`, snapshot);
          await rename(`${path}.tmp`, path);
        })
        .catch((error: unknown) => console.error("[chat] archive write failed:", error));
      return pending;
    },
  };
}
