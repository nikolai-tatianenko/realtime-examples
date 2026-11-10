# Workspace with a whiteboard

A dashboard of shared workspaces with who is in each right now, and a workspace page with a rich-text document and a whiteboard side by side: pen, shapes, arrows, notes; select, move, resize, recolour, bring to front, delete; per-user undo. Conflicts are prevented with presence, resolved by the CRDT and shown to the user.

| Package                   | Nx project      | Tags                          | `pnpm dev`                        | `pnpm dev:ports` |
| ------------------------- | --------------- | ----------------------------- | --------------------------------- | ---------------- |
| `@realtime/workspace-web` | `web-workspace` | `type:app`, `scope:workspace` | <http://workspace.localhost:1355> | `:3100`          |

Uses [`@realtime/whiteboard`](../../packages/whiteboard), [`@realtime/collab-editor`](../../packages/collab-editor) and [`@realtime/protocol`](../../packages/protocol).

## Run

```bash
pnpm nx run web-workspace:dev  # starts ws-sync first and waits for it
```

## Test

```bash
pnpm nx run web-workspace:test       # 224 tests: gestures, soft lock, notices, Restore, undo, keyboard, hydration, colour contrast
pnpm nx run web-workspace:coverage   # the same with v8 coverage and this project's thresholds
pnpm nx run web-workspace:lint
pnpm nx run web-workspace:typecheck
```

## How it is built

- [`src/Dashboard`](src/Dashboard): the list from `GET /rooms`, live presence per workspace, a suggested name for a new one.
- [`src/Workspace`](src/Workspace): one Yjs document per workspace holds both the document and the board ([`useWorkspaceDoc`](src/Workspace/useWorkspaceDoc.ts)); an unknown id shows a not-found page instead of creating an empty workspace.
- [`src/Board`](src/Board): the SVG board. [`useBoard`](src/Board/useBoard.ts) wraps `@realtime/whiteboard`; [`useSelection`](src/Board/useSelection.ts) and [`useNotices`](src/Board/useNotices.ts) handle the soft lock and the "someone else changed this" notices.
- The rules and their tests: [workspace docs](../../docs/workspace.md) and [ADR 0002](../../docs/adr/0002-board-conflict-rules.md). The Playwright suite in [`e2e/`](../../e2e) drives two and three browsers against a production build of this app.

## Configuration

- `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_SYNC_URL`: the sync server's HTTP API and WebSocket (both `127.0.0.1:8090` by default). See [`.env.example`](.env.example).

Back to the [project list](../../README.md#projects).
