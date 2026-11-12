import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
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
    /** Rooms that have a snapshot on disk. Reads the directory, so call it once at startup, not per connection. */
    list(): string[] {
      return readdirSync(dir)
        .filter((f) => f.endsWith(".bin"))
        .map((f) => f.slice(0, -".bin".length));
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
 *
 * Only rooms `tracked` accepts (the registered workspaces, the only ids ever listed) are kept, so saves of ad hoc
 * rooms cannot grow the map: it holds at most as many entries as the registry.
 */
export function cachedModifiedAt(read: (room: string) => Date | null, tracked: (room: string) => boolean = () => true) {
  const times = new Map<string, Date | null>();
  return {
    get(room: string): Date | null {
      if (times.has(room)) return times.get(room) ?? null;
      const at = read(room);
      if (tracked(room)) times.set(room, at);
      return at;
    },
    touch(room: string, at = new Date()): void {
      if (tracked(room)) times.set(room, at);
    },
    /** Entries held, for tests. */
    get size(): number {
      return times.size;
    },
  };
}
