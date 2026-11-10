# Local development: Nx and portless

```bash
pnpm dev          # Nx terminal UI: every app behind portless at http://<name>.localhost:1355, plus a live status table
pnpm urls         # that status table once: app, Nx project, URL, port, up or down (pnpm dev:stream: plain logs)
pnpm dev:doctor   # why pnpm dev would not start cleanly, with a fix per problem
pnpm dev:ports    # the same apps on fixed ports, no proxy (gallery: localhost:3200)
```

## Nx

Nx runs every task (`nx run-many`, `nx affected`) with a **local cache only**: `.nx/cache`, no Nx Cloud, analytics off.

- `build` depends on `^build` and caches `dist` and `.next` (not `.next/cache`). `lint`, `typecheck`, `test` and `coverage` are cached on their inputs; production inputs leave tests out, and `lint` also depends on the ESLint config (`lintConfig` in [`nx.json`](../nx.json)). An unchanged `pnpm build` or `pnpm test` replays from the cache in about 0.1 s.
- `pnpm affected` (and `affected:lint`, `affected:test`, `affected:coverage`, …) runs only what a change touches, compared with `main`.
- Project names say the role: `hub`, `web-*` (clients), `ws-*` (realtime servers), `lib-*` (shared packages) and `dashboard`. Package names stay `@realtime/*` for `pnpm --filter`. Tags (`type:*`, `scope:*`) and the rules between them are in [tooling](tooling.md#module-boundaries).
- Each `dev` task is ready once its app prints `✔ <name> ready at <url>` (`readyWhen` in `nx.json`), and each web client waits for its server to be ready (`dependsOn` with `waitFor: "ready"`), so `nx run web-chat:dev` alone starts `ws-chat` first.
- The terminal UI lists running tasks in the order they start, so it reads `hub`, the `ws-*` servers, the `web-*` clients, then `dashboard`; a failed task drops to the bottom. Press `1` on `dashboard:dev` to pin the status table and `2` on any app to watch its log beside it. Nx turns the terminal UI off in CI and for AI agents; `NX_TUI=true` forces it.

![Project graph](img/project-graph.png)

`pnpm graph` opens the same graph interactively.

## portless

[portless](https://github.com/vercel-labs/portless) gives every dev server a stable name instead of a port: one local proxy on port 1355, plain HTTP, no `sudo`, nothing added to the trust store.

- [`scripts/portless-dev.mjs`](../scripts/portless-dev.mjs) points each client at its server's name (`sync`, `table-api`, `chat-api`) and allows each client's origin on its server. `PORTLESS=0 pnpm dev` or `pnpm dev:ports` skips it. `pnpm dev:portless` is the same as `pnpm dev`.
- The `dashboard:dev` task ([`tools/dev-dashboard`](../tools/dev-dashboard)) keeps a live table of every app: name, Nx project, URL, port and state, including names served by another checkout.
- `pnpm dev:doctor` runs `portless doctor` and then checks what only this repo knows: a name already served by another checkout (for example a second worktree on the same proxy), a dev server of this checkout already running, and who holds each fixed port for `pnpm dev:ports`. Each problem comes with a fix.
- A second checkout can run its own proxy: `PORTLESS_PORT=1356 PORTLESS_STATE_DIR=~/.portless-1356 pnpm dev`.

Captures of the terminal UI and `dev:doctor` are in [`docs/qa/nx-dashboard`](qa/nx-dashboard/README.md).
