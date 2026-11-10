# Collaborative editor setup

The Tiptap + Yjs editor setup shared by `doc-web` and `workspace-web`: a hook that owns the Yjs document and its provider, the editor extensions, and a safe caret renderer for other people's cursors.

| Package                   | Nx project          | Tags                       | `pnpm dev` | `pnpm dev:ports` |
| ------------------------- | ------------------- | -------------------------- | ---------- | ---------------- |
| `@realtime/collab-editor` | `lib-collab-editor` | `type:lib`, `scope:shared` | –          | –                |

Uses [`@realtime/protocol`](../protocol).

## Run

```bash
# a library: no dev server. Used by web-doc and web-workspace.
```

## Test

```bash
pnpm nx run lib-collab-editor:test       # 11 tests: the hook's lifecycle, peers, caret rendering
pnpm nx run lib-collab-editor:coverage   # the same with v8 coverage and this project's thresholds
pnpm nx run lib-collab-editor:lint
pnpm nx run lib-collab-editor:typecheck
```

## How it is built

- [`useCollabDoc`](src/useCollabDoc.ts) returns `session: null` until its effect has run, so React StrictMode's mount/unmount/mount never leaves a destroyed provider in use.
- [`renderCaret`](src/caret.ts) validates the peer first (hex colour only) and sets styles one property at a time: awareness comes from other browsers, so the default renderer would let a hostile peer inject CSS.

Back to the [project list](../../README.md#projects).
