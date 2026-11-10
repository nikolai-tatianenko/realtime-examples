# Collaborative document client

A rich-text document edited by several people at once: Tiptap on a Yjs document, synced through the `doc-server`, with every peer's caret and name. Any `?room=` name is its own document.

| Package             | Nx project | Tags                    | `pnpm dev`                                 | `pnpm dev:ports` |
| ------------------- | ---------- | ----------------------- | ------------------------------------------ | ---------------- |
| `@realtime/doc-web` | `web-doc`  | `type:app`, `scope:doc` | <http://doc.localhost:1355/?room=showcase> | `:5174`          |

Uses [`@realtime/collab-editor`](../../packages/collab-editor) and [`@realtime/protocol`](../../packages/protocol).

## Run

```bash
pnpm nx run web-doc:dev        # starts ws-sync first and waits for it
```

## Test

```bash
pnpm nx run web-doc:test       # 7 tests: the editor view, connection state, names
pnpm nx run web-doc:coverage   # the same with v8 coverage and this project's thresholds
pnpm nx run web-doc:lint
pnpm nx run web-doc:typecheck
```

## How it is built

- `Doc` (logic) · [`DocView`](src/Doc/DocView.tsx) (UI). The Yjs document, the provider and the caret rendering come from `@realtime/collab-editor`, shared with `workspace-web`.
- The CRDT merges every edit, so the server holds no conflict logic; see [ADR 0001](../../docs/adr/0001-crdt-for-documents-lww-for-cells.md).

## Configuration

- `VITE_DOC_URL`: the sync WebSocket (default `ws://127.0.0.1:8090`). See [`.env.example`](.env.example).

Back to the [project list](../../README.md#projects).
