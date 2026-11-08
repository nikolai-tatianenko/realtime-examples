import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * One binary Yjs update per room. Synchronous on purpose: a document is loaded before the first
 * message is handled (no "message arrived before the doc was ready" window) and flushed before the
 * last connection's room is dropped. Writes are atomic (temp file + rename).
 */
export function createStore(dir: string) {
  mkdirSync(dir, { recursive: true });
  const file = (room: string) => join(dir, `${room}.bin`);

  return {
    load(room: string): Uint8Array | null {
      return existsSync(file(room)) ? new Uint8Array(readFileSync(file(room))) : null;
    },
    save(room: string, update: Uint8Array): void {
      writeFileSync(`${file(room)}.tmp`, update);
      renameSync(`${file(room)}.tmp`, file(room));
    },
    /** When the room's snapshot was last written, or null when it has none. */
    modifiedAt(room: string): Date | null {
      return existsSync(file(room)) ? statSync(file(room)).mtime : null;
    },
  };
}

/**
 * Snapshot times kept in memory, so listing workspaces does not stat every file on every request. Each room is
 * read from disk at most once; after that the server records its own writes with `touch`.
 */
export function cachedModifiedAt(read: (room: string) => Date | null) {
  const times = new Map<string, Date | null>();
  return {
    get(room: string): Date | null {
      if (!times.has(room)) times.set(room, read(room));
      return times.get(room) ?? null;
    },
    touch(room: string, at = new Date()): void {
      times.set(room, at);
    },
  };
}
