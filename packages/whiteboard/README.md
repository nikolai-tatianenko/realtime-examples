# Whiteboard model

The whiteboard as plain functions over a `Y.Doc`: shapes, conflict rules, per-user undo and the soft drag lock. No React: `workspace-web` renders it.

| Package                | Nx project       | Tags                          | `pnpm dev` | `pnpm dev:ports` |
| ---------------------- | ---------------- | ----------------------------- | ---------- | ---------------- |
| `@realtime/whiteboard` | `lib-whiteboard` | `type:lib`, `scope:workspace` | –          | –                |

Uses [`@realtime/protocol`](../protocol).

## Run

```bash
# a library: no dev server. Used by web-workspace.
```

## Test

```bash
pnpm nx run lib-whiteboard:test       # 54 tests on two in-memory replicas: merge, convergence, delete wins, note text, order, per-user undo
pnpm nx run lib-whiteboard:coverage   # the same with v8 coverage and this project's thresholds
pnpm nx run lib-whiteboard:lint
pnpm nx run lib-whiteboard:typecheck
```

## How it is built

- [`board.ts`](src/board.ts): each shape is a `Y.Map` of properties (concurrent edits of different properties both apply), order is a number per shape with the id as tie-break, a note's text is a `Y.Text`, a pen stroke is written once, delete wins and `restoreShape` brings a shape back under a new id, and undo tracks only this user's origin.
- [`locks.ts`](src/locks.ts): who holds the advisory drag lock, read from awareness with a time-to-live. The CRDT still decides the final position.
- Rules, alternatives and the test behind each one: [ADR 0002](../../docs/adr/0002-board-conflict-rules.md).

Back to the [project list](../../README.md#projects).
