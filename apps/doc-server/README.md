# Sync server (documents and workspaces)

The Yjs sync server behind the document and the workspace: the sync handshake, awareness (cursors and presence), disk snapshots, an origin allow-list, and a small HTTP API for the workspace registry (`GET /rooms`, `GET /rooms/:id`, `POST /rooms`). Every resource is bounded, per room, per socket and per address.

| Package                | Nx project | Tags                       | `pnpm dev`                   | `pnpm dev:ports` |
| ---------------------- | ---------- | -------------------------- | ---------------------------- | ---------------- |
| `@realtime/doc-server` | `ws-sync`  | `type:server`, `scope:doc` | <http://sync.localhost:1355> | `:8090`          |

Uses [`@realtime/protocol`](../../packages/protocol).

## Run

```bash
pnpm nx run ws-sync:dev        # tsx watch, behind portless
pnpm --filter @realtime/doc-server start
```

## Test

```bash
pnpm nx run ws-sync:test       # 102 tests over real sockets: sync, awareness ownership, caps, crash safety, the /rooms API, LWW versus CRDT
pnpm nx run ws-sync:coverage   # the same with v8 coverage and this project's thresholds
pnpm nx run ws-sync:lint
pnpm nx run ws-sync:typecheck
```

## How it is built

- [`server.ts`](src/server.ts) (about 600 lines): rooms, the Yjs sync and awareness protocols, and `DocServerLimits` (connections, awareness ids, document size and structs, frame size, send buffers). A peer can only speak for its own awareness entries.
- [`store.ts`](src/store.ts): one binary Yjs update per room, written atomically and coalesced; [`registry.ts`](src/registry.ts): the workspace list in `workspaces.json`; [`http.ts`](src/http.ts): the `/rooms` API with a body cap and a per-address creation limit.
- Why its own server instead of the bundled one: [architecture decisions](../../docs/architecture.md). What each fix stopped: [resolution log](../../docs/resolution-log.md).

## Configuration

- `HOST`, `PORT`, `ALLOWED_ORIGINS`, `DOC_DATA_DIR`, `TRUST_PROXY`, and optional per-address limits. See [`.env.example`](.env.example).

Back to the [project list](../../README.md#projects).
