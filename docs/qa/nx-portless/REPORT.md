# QA: Nx + portless + grouped hub (branch `feat/nx-portless`)

![Before and after](contact-sheet.png)

| Check                                                       | Result                                                                      | Evidence                      |
| ----------------------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------- |
| `pnpm install --frozen-lockfile`                            | ok                                                                          |                               |
| `pnpm typecheck` (Nx, 11 projects, then `tsc -p e2e`)       | pass                                                                        | `logs/typecheck-run1.log`     |
| `pnpm test` (Nx, 11 projects)                               | 503 unit + integration tests pass                                           | `logs/test-run1.log`          |
| `pnpm build` (Nx, 5 projects)                               | pass                                                                        | `logs/build-run1.log`         |
| `pnpm lint`, `pnpm format:check`                            | pass                                                                        |                               |
| `pnpm e2e` (Playwright, Chromium)                           | 23 passed in 31 s                                                           |                               |
| Nx local cache, second run                                  | typecheck 11/11, test 11/11, build 5/5 hits, about 0.1 s each               | `logs/*-run2.log`             |
| Nx cache restore                                            | `dist` and `.next` deleted, `pnpm build` restores them from `[local cache]` | `logs/build-restore.log`      |
| portless: every client reaches its server through the proxy | 4/4 pass (WebSocket frames, or `/rooms` 200)                                | `smoke.mjs`, `logs/smoke.log` |
| Hub links on a portless name                                | named URLs (`doc.localhost`, `workspace.localhost`, ...)                    | `logs/capture-after.log`      |
| Hub links under `pnpm dev:ports`                            | fixed ports (`localhost:3100`, ...)                                         | `logs/capture-dev-ports.log`  |

Screenshots: `before/` (Turbo, `localhost:3200`, all four demos running) and `after/` (Nx + portless, `hub.localhost`,
all four running), each at 1440x900 and 390x844, light theme, English. Retake with `capture.mjs`, rebuild the sheet with
`contact-sheet.mjs`.

Not covered: the after screenshots were taken on a test proxy (port 1356, own state directory) because another
worktree held the default names on 1355 at the time; the URLs differ only in the port. Dark theme, Safari and HTTPS mode
were not checked. Node 24 is what portless asks for; everything here ran on Node 22.23.
