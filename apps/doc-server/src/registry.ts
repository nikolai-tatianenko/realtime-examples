import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { slugifyWorkspaceName, workspaceSchema, type Workspace } from "@realtime/protocol";

export type Registry = ReturnType<typeof createRegistry>;

/** Workspaces one server holds. Each create rewrites the whole file and `GET /rooms` lists all of them. */
export const DEFAULT_MAX_WORKSPACES = 1000;

/** Thrown by `create` when the registry already holds its maximum number of workspaces. */
export class RegistryFullError extends Error {
  constructor() {
    super("workspace registry is full");
    this.name = "RegistryFullError";
  }
}

/**
 * The list of workspaces, kept in `workspaces.json` in the data directory. Synchronous and atomic like the
 * document store (temp file + rename), so a crash never leaves half a file. A file that cannot be read is
 * treated as empty and entries that fail the schema are dropped: ids become file names, so nothing read
 * back from disk is trusted either.
 */
export function createRegistry(dir: string, { maxWorkspaces = DEFAULT_MAX_WORKSPACES } = {}) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "workspaces.json");
  const workspaces = new Map<string, Workspace>();

  try {
    const raw: unknown = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
    for (const entry of Array.isArray(raw) ? raw : []) {
      const parsed = workspaceSchema.safeParse(entry);
      if (parsed.success && !workspaces.has(parsed.data.id)) workspaces.set(parsed.data.id, parsed.data);
    }
  } catch {
    workspaces.clear(); // unreadable or not JSON: start empty, the next create rewrites the file
  }

  return {
    list(): Workspace[] {
      return [...workspaces.values()];
    },
    get(id: string): Workspace | undefined {
      return workspaces.get(id);
    },
    /** Adds a workspace named `name`; a slug already taken gets `-2`, `-3`... Throws `RegistryFullError` at the cap. */
    create(name: string): Workspace {
      if (workspaces.size >= maxWorkspaces) throw new RegistryFullError(); // before any write: the file stays as it is
      const base = slugifyWorkspaceName(name);
      let id = base;
      for (let n = 2; workspaces.has(id); n++) id = `${base}-${n}`;
      const workspace = workspaceSchema.parse({ id, name, createdAt: new Date().toISOString() });

      const next = [...workspaces.values(), workspace];
      writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2));
      renameSync(`${file}.tmp`, file);
      workspaces.set(id, workspace); // only after the write succeeded
      return workspace;
    },
  };
}
