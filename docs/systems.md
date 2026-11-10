# The systems

| Example                    | Transport                | Server (`apps/`)                               | Client (`apps/`)                                   | State owner                                          |
| -------------------------- | ------------------------ | ---------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------- |
| **Chat**                   | Socket.IO 4              | `chat-server`: history, JSON-file archive      | `chat-web`: **Vite 8**, React 19                   | Server (append-only log)                             |
| **Collaborative table**    | Raw WebSocket (`ws` 8)   | `table-server`: in-memory grid, presence       | `table-web`: **Next.js 16**, React 19              | Server (last-write-wins per cell)                    |
| **Collaborative document** | WebSocket + **Yjs** CRDT | `doc-server`: sync, cursors, snapshots on disk | `doc-web`: **Vite 8**, React 19, Tiptap            | Every replica (CRDT merge); server relays and stores |
| **Workspace + whiteboard** | WebSocket + **Yjs** CRDT | `doc-server` (same), plus a `/rooms` HTTP API  | `workspace-web`: **Next.js 16**, Tiptap, SVG board | Every replica; presence (awareness) for soft locks   |

Two transports on purpose: Socket.IO buys reconnection, rooms and fallbacks; raw `ws` shows what you get without them and what you then have to build (the table client reconnects by hand).
Two merge strategies on purpose: the table and the document are the same problem (several writers, one state) solved two ways, so the trade-off can be tested instead of argued. See [ADR 0001](adr/0001-crdt-for-documents-lww-for-cells.md).

![Collaborative document editor](img/doc-editor.png)
Two bundlers on purpose: Vite for a pure SPA, Next.js where SSR/static shell and a future API/auth layer are plausible.

```mermaid
flowchart LR
  subgraph clients
    cw[chat-web · Vite SPA :5173]
    tw[table-web · Next.js :3000]
    dw[doc-web · Vite + Tiptap :5174]
    ww[workspace-web · Next.js :3100]
  end
  cs[chat-server · Socket.IO :8080]
  ts[table-server · ws :8000]
  ds[doc-server · Yjs sync :8090]
  proto[(packages/protocol<br/>types + zod schemas)]
  cw <-->|events| cs
  tw <-->|JSON frames| ts
  dw <-->|Yjs updates + awareness| ds
  ww <-->|Yjs updates + awareness, /rooms| ds
  proto -. imported by .-> cw & tw & dw & ww & cs & ts & ds
```
