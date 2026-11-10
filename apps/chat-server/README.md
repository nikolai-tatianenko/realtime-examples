# Chat server

A Socket.IO 4 server: validates each message, keeps the last 500 in a JSON archive on disk, and sends the history to every client that joins.

| Package                 | Nx project | Tags                        | `pnpm dev`                       | `pnpm dev:ports` |
| ----------------------- | ---------- | --------------------------- | -------------------------------- | ---------------- |
| `@realtime/chat-server` | `ws-chat`  | `type:server`, `scope:chat` | <http://chat-api.localhost:1355> | `:8080`          |

Uses [`@realtime/protocol`](../../packages/protocol).

## Run

```bash
pnpm nx run ws-chat:dev        # tsx watch, behind portless
pnpm --filter @realtime/chat-server start
```

## Test

```bash
pnpm nx run ws-chat:test       # 6 tests: broadcast and invalid payloads over real sockets, history for late joiners, the archive surviving a missing, corrupt or failed file
pnpm nx run ws-chat:coverage   # the same with v8 coverage and this project's thresholds
pnpm nx run ws-chat:lint
pnpm nx run ws-chat:typecheck
```

## How it is built

- [`server.ts`](src/server.ts) starts the server (port `0` for tests) and validates every event with the `protocol` schemas; [`main.ts`](src/main.ts) reads the environment.
- [`archive.ts`](src/archive.ts): serialised, atomic writes (temp file + rename), so a crash mid-write cannot corrupt the file and two quick messages cannot interleave.

## Configuration

- `PORT`, `CORS_ORIGINS` (comma-separated), `CHAT_ARCHIVE_FILE_PATH`. See [`.env.example`](.env.example).

Back to the [project list](../../README.md#projects).
