# Table server

A raw `ws` 8 server that owns the table: it holds the grid in memory, applies last-write-wins per cell, sends late joiners the whole table in `welcome`, and relays each edit to everyone else.

| Package                  | Nx project | Tags                         | `pnpm dev`                        | `pnpm dev:ports` |
| ------------------------ | ---------- | ---------------------------- | --------------------------------- | ---------------- |
| `@realtime/table-server` | `ws-table` | `type:server`, `scope:table` | <http://table-api.localhost:1355> | `:8000`          |

Uses [`@realtime/protocol`](../../packages/protocol).

## Run

```bash
pnpm nx run ws-table:dev       # tsx watch, behind portless
pnpm --filter @realtime/table-server start
```

## Test

```bash
pnpm nx run ws-table:test       # 7 tests over real sockets: relay without echo, the late joiner's table, malformed frames, presence, origins, and the edit last-write-wins loses
pnpm nx run ws-table:coverage   # the same with v8 coverage and this project's thresholds
pnpm nx run ws-table:lint
pnpm nx run ws-table:typecheck
```

## How it is built

- [`server.ts`](src/server.ts): origin check on upgrade, zod validation of every frame, presence count.
- State is in memory on purpose (a restart wipes it); see the [gap list](../../docs/roadmap.md#what-is-left).

## Configuration

- `HOST`, `PORT`, `ALLOWED_ORIGINS`. See [`.env.example`](.env.example).

Back to the [project list](../../README.md#projects).
