# Collaborative table client

A 26 × 100 grid that several people edit at once over a raw WebSocket. The server orders the writes (last write wins per cell), and the client shows who is in the table.

| Package               | Nx project  | Tags                      | `pnpm dev`                    | `pnpm dev:ports` |
| --------------------- | ----------- | ------------------------- | ----------------------------- | ---------------- |
| `@realtime/table-web` | `web-table` | `type:app`, `scope:table` | <http://table.localhost:1355> | `:3000`          |

Uses [`@realtime/protocol`](../../packages/protocol).

## Run

```bash
pnpm nx run web-table:dev      # starts ws-table first and waits for it
```

## Test

```bash
pnpm nx run web-table:test       # 12 tests: the reducer, the socket hook with reconnect, the full grid with presence
pnpm nx run web-table:coverage   # the same with v8 coverage and this project's thresholds
pnpm nx run web-table:lint
pnpm nx run web-table:typecheck
```

## How it is built

- `Table` (logic) · [`TableView`](src/Table/TableView.tsx) (UI) · [`useTable`](src/Table/useTable.ts) (socket and reconnect by hand: raw `ws` has none) · [`tableState`](src/Table/tableState.ts) (pure reducer).
- Next.js App Router; the grid is memoised so typing in one cell does not re-render 2 600 inputs.

## Configuration

- `NEXT_PUBLIC_TABLE_WS_URL`: the table server (default `ws://127.0.0.1:8000`), baked in at build time. See [`.env.example`](.env.example).

Back to the [project list](../../README.md#projects).
