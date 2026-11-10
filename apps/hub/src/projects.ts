export type ProjectStatus = "ready" | "planned";

/** How the demos keep many people's changes consistent. The gallery is grouped by this, in this order. */
export type Pattern = "crdt" | "server-ordered" | "broadcast";

export interface PatternInfo {
  id: Pattern;
  title: string;
  /** The idea in one sentence. */
  summary: string;
}

export const PATTERNS: PatternInfo[] = [
  {
    id: "crdt",
    title: "Merge every edit (CRDT)",
    summary:
      "Every copy can change the data, online or offline. Yjs merges concurrent edits, so nobody's work is lost and no server decides who wins.",
  },
  {
    id: "server-ordered",
    title: "The server orders the writes",
    summary:
      "One server applies changes in arrival order and sends the result to everyone. The latest write to a cell wins, on purpose.",
  },
  {
    id: "broadcast",
    title: "Validate, store, broadcast",
    summary: "The server checks each message, keeps it and fans it out to the room.",
  },
];

/** Where a demo's dev server runs: its portless name (`pnpm dev`) and its fixed port (`pnpm dev:ports`). */
export interface DevApp {
  /** Opened as http://<name>.localhost:1355 under `pnpm dev`. Must match the app's `dev` script. */
  name: string;
  /** Opened as http://localhost:<port> under `pnpm dev:ports`. */
  port: number;
  /** Path and query to open, `/` when absent. */
  path?: string;
}

/** One example in the gallery. All user-facing text lives here so the page can be translated later. */
export interface Project {
  id: string;
  title: string;
  /** What a visitor does in it, in one sentence. */
  summary: string;
  /** The engineering point it makes. */
  proves: string;
  pattern: Pattern;
  tech: string[];
  status: ProjectStatus;
  /** The web client to open. Absent while planned. */
  app?: DevApp;
  /** Folders in this repository that make up the demo: client first, then server and shared packages. */
  source: string[];
  /** Screenshot in `public/shots`. Absent while planned. */
  shot?: string;
  /** Shown when the demo is not running. */
  note?: string;
  featured?: boolean;
}

/** A project with the URL to open from where the gallery itself is being viewed. */
export interface LinkedProject extends Project {
  url?: string;
}

export const REPOSITORY = "https://github.com/nikolai-tatianenko/realtime-examples";
/** The published branch that holds this layout. Switch to `main` once it is merged. */
export const SOURCE_REF = "feat/modern-stack";
/** The port `pnpm dev` serves every named URL on (see scripts/portless-dev.mjs). */
export const PORTLESS_PORT = 1355;

export const PROJECTS: Project[] = [
  {
    id: "document",
    title: "Collaborative document",
    summary: "Several people type in the same text at once and see each other's cursors.",
    proves:
      "Concurrent edits merge instead of overwriting each other, including edits made offline. The server never has to decide who wins.",
    pattern: "crdt",
    tech: ["Vite 8", "React 19", "Tiptap", "Yjs", "WebSocket"],
    status: "ready",
    app: { name: "doc", port: 5174, path: "/?room=showcase" },
    source: ["apps/doc-web", "apps/doc-server", "packages/collab-editor"],
    shot: "/shots/doc.png",
    featured: true,
  },
  {
    id: "workspace",
    title: "Workspace with a whiteboard",
    summary: "A dashboard of shared workspaces, each with a document and a whiteboard.",
    proves:
      "Conflicts on shapes are prevented with presence hints and resolved by merging, with end-to-end tests that drive several real browsers.",
    pattern: "crdt",
    tech: ["Next.js 16", "Yjs", "Canvas", "Playwright"],
    status: "ready",
    app: { name: "workspace", port: 3100 },
    source: ["apps/workspace-web", "apps/doc-server", "packages/whiteboard", "packages/collab-editor"],
    shot: "/shots/workspace.png",
  },
  {
    id: "table",
    title: "Collaborative table",
    summary: "A spreadsheet-style grid where everyone edits cells at the same moment.",
    proves:
      "Last write wins per cell, chosen on purpose for short values. A test pins the trade-off so it cannot change by accident.",
    pattern: "server-ordered",
    tech: ["Next.js 16", "React 19", "WebSocket", "Typed protocol"],
    status: "ready",
    app: { name: "table", port: 3000 },
    source: ["apps/table-web", "apps/table-server", "packages/protocol"],
    shot: "/shots/table.png",
  },
  {
    id: "chat",
    title: "Chat",
    summary: "A shared room with history that is still there after the server restarts.",
    proves:
      "Every message is validated on the server and shown as text, never as markup. History is written to disk safely.",
    pattern: "broadcast",
    tech: ["Vite 8", "React 19", "Socket.IO 4"],
    status: "ready",
    app: { name: "chat", port: 5173 },
    source: ["apps/chat-web", "apps/chat-server"],
    shot: "/shots/chat.png",
  },
];

/**
 * The URL of a demo, seen from the gallery at `origin`. On a portless name (`hub.localhost`) the demo is on its own
 * name with the same scheme and port; on a plain host (`localhost:3200`) it is on its fixed port. Without an origin
 * (server rendering) it assumes `pnpm dev`.
 */
export function demoUrl(app: DevApp, origin: string | null): string {
  const path = app.path ?? "/";
  if (!origin) return `http://${app.name}.localhost:${PORTLESS_PORT}${path}`;
  const from = new URL(origin);
  if (from.hostname.endsWith(".localhost")) {
    return `${from.protocol}//${app.name}.localhost${from.port ? `:${from.port}` : ""}${path}`;
  }
  return `http://localhost:${app.port}${path}`;
}

/** Every project with its URL resolved for `origin`. */
export function linkProjects(projects: Project[], origin: string | null): LinkedProject[] {
  return projects.map((p) => (p.app ? { ...p, url: demoUrl(p.app, origin) } : { ...p }));
}

/** The projects of each pattern, in {@link PATTERNS} order; empty groups are left out. */
export function groupByPattern<T extends Project>(projects: T[]): { pattern: PatternInfo; projects: T[] }[] {
  return PATTERNS.map((pattern) => ({ pattern, projects: projects.filter((p) => p.pattern === pattern.id) })).filter(
    (g) => g.projects.length > 0,
  );
}

/** A repository folder on GitHub. */
export function sourceUrl(path: string): string {
  return `${REPOSITORY}/tree/${SOURCE_REF}/${path}`;
}
