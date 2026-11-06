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
