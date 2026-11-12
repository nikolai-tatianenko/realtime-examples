# Commands and configuration

See [Run it](../README.md#run-it) at the top for the commands and URLs. Under `pnpm dev:ports` the fixed ports are: chat :8080/:5173 · table :8000/:3000 · document :8090/:5174 · workspace :8090/:3100 · gallery :3200. Any `?room=` name on the document is its own document; the document and the workspace share one sync server.

| Command                                  | What it does                                           |
| ---------------------------------------- | ------------------------------------------------------ |
| `pnpm test` · `pnpm coverage`            | unit + integration tests, all packages (with coverage) |
| `pnpm e2e`                               | 31 Playwright tests, two or three browsers             |
| `pnpm lint` · `pnpm typecheck`           | static gates, cached per project by Nx                 |
| `pnpm build`                             | Vite build + `next build`, cached by Nx                |
| `pnpm format` · `pnpm format:check`      | Prettier                                               |
| `pnpm affected` · `pnpm affected:<task>` | only the projects a change touches                     |
| `pnpm release:dry-run`                   | the next version and changelog, nothing written        |

Config via env, see each app's `.env.example` (ports, CORS origins, WebSocket URL, chat archive path). `apps/workspace-web/.env.example` holds the sync server's HTTP and WebSocket URLs (`NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SYNC_URL`, both `127.0.0.1:8090` by default); `apps/doc-server/.env.example` allows the origins of `doc-web` (5174) and `workspace-web` (3100), which is also its built-in default because no `.env` file is loaded, and documents the optional sync-server limits: `LIMIT_MAX_CONNECTIONS_PER_IP`, `LIMIT_MAX_CONNECTIONS_PER_IP_PER_ROOM` and `LIMIT_MAX_ROOMS_ON_DISK` (default 1 000 room snapshots; past it a new room is refused with 1013, while saved rooms and registered workspaces still open); under `pnpm dev`, `scripts/portless-dev.mjs` sets the named URLs and origins instead.
