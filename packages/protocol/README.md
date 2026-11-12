# Protocol: the wire contracts

Types and zod schemas for every message between a client and a server: chat events, table frames, document rooms and peers, whiteboard shapes and workspaces. Servers validate everything they receive with these schemas; clients use the same types.

| Package              | Nx project     | Tags                       | `pnpm dev` | `pnpm dev:ports` |
| -------------------- | -------------- | -------------------------- | ---------- | ---------------- |
| `@realtime/protocol` | `lib-protocol` | `type:lib`, `scope:shared` | –          | –                |

## Run

```bash
# a library: no dev server. Used by every app.
```

## Test

```bash
pnpm nx run lib-protocol:test       # 83 tests: sizes, ids, room names, who a peer may claim to be
pnpm nx run lib-protocol:coverage   # the same with v8 coverage and this project's thresholds
pnpm nx run lib-protocol:lint
pnpm nx run lib-protocol:typecheck
```

## How it is built

- One file per area: [`chat.ts`](src/chat.ts), [`table.ts`](src/table.ts), [`doc.ts`](src/doc.ts), [`room.ts`](src/room.ts), [`whiteboard.ts`](src/whiteboard.ts); [`index.ts`](src/index.ts) re-exports them.
- Source is consumed directly (no build step); `type:lib`, `scope:shared`, so every app may import it and it imports no other project.

Back to the [project list](../../README.md#projects).
