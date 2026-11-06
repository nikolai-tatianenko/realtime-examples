export type ProjectStatus = "ready" | "planned";

/** One example in the gallery. All user-facing text lives here so the page can be translated later. */
export interface Project {
  id: string;
  title: string;
  /** What a visitor does in it, in one sentence. */
  summary: string;
  /** The engineering point it makes. */
  proves: string;
  stack: string;
  status: ProjectStatus;
  /** Where the running demo is served in development. Absent while planned. */
  url?: string;
  /** Screenshot in `public/shots`. Absent while planned. */
  shot?: string;
  /** Shown when the demo is not running. */
  note?: string;
  featured?: boolean;
}

export const PROJECTS: Project[] = [
  {
    id: "document",
    title: "Collaborative document",
    summary: "Several people type in the same text at once and see each other's cursors.",
    proves:
      "Concurrent edits merge instead of overwriting each other, including edits made offline. The server never has to decide who wins.",
    stack: "Vite 8, React 19, Tiptap, Yjs",
    status: "ready",
    url: "http://localhost:5174/?room=showcase",
    shot: "/shots/doc.png",
    featured: true,
  },
  {
    id: "table",
    title: "Collaborative table",
    summary: "A spreadsheet-style grid where everyone edits cells at the same moment.",
    proves:
      "Last write wins per cell, chosen on purpose for short values. A test pins the trade-off so it cannot change by accident.",
    stack: "Next.js 16, React 19, WebSocket",
    status: "ready",
    url: "http://localhost:3000/",
    shot: "/shots/table.png",
  },
  {
    id: "chat",
    title: "Chat",
    summary: "A shared room with history that is still there after the server restarts.",
    proves:
      "Every message is validated on the server and shown as text, never as markup. History is written to disk safely.",
    stack: "Vite 8, React 19, Socket.IO 4",
    status: "ready",
    url: "http://localhost:5173/",
    shot: "/shots/chat.png",
  },
  {
    id: "workspace",
    title: "Workspace with a whiteboard",
    summary: "A dashboard of shared workspaces, each with a document and a whiteboard.",
    proves:
      "Conflicts on shapes are prevented with presence hints and resolved by merging, with end-to-end tests that drive several real browsers.",
    stack: "Next.js 16, Yjs, Playwright",
    status: "planned",
    note: "The design is written and waiting for approval. Nothing is built yet.",
  },
];
