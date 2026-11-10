# Nx terminal UI and dev:doctor captures

Captured on 9 Nov 2026 with `tui-capture.py` (a pseudo-terminal read by `pyte`) and rendered to PNG by `render.mjs`.

| File                           | What it shows                                                                                                                                              |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `01`–`03`                      | First dashboard, before the role names: tasks listed by package name.                                                                                      |
| `04-task-list-by-role`         | `pnpm dev` on its own proxy (`PORTLESS_PORT=1356`): `hub`, then the `ws-*` servers, then the `web-*` clients once their server is ready, then `dashboard`. |
| `05-dashboard-and-hub-by-role` | Same run, `dashboard` pinned with `1` and `hub` with `2`.                                                                                                  |
| `06-dev-doctor`                | `pnpm dev:doctor` against the shared proxy on 1355, with another worktree holding three names and another app on port 3100.                                |

`web-table` fails in `04` and `05` because the same checkout already had a `pnpm dev` running, and Next.js runs one
`next dev` per app; the dashboard shows it as down, and `dev:doctor` names the cause.

Nx turns its terminal UI off for CI and AI agents; the captures set `NX_TUI=true`.

```sh
NX_TUI=true PORTLESS_PORT=1356 PORTLESS_STATE_DIR=~/.portless-qa \
  python docs/qa/nx-dashboard/tui-capture.py /tmp/qa 200 50 docs/qa/nx-dashboard/tui-steps.json -- pnpm dev
node docs/qa/nx-dashboard/render.mjs /tmp/qa docs/qa/nx-dashboard 04-task-list-by-role 05-dashboard-and-hub-by-role
```
