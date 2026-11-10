# How to test

## By hand: the test lab

Open **<http://hub.localhost:1355/lab>** (or <http://localhost:3200/lab> under `pnpm dev:ports`; the gallery links to it). It shows one demo at a time in two windows side by side, so you can watch people collide without juggling browser tabs. Add a third or fourth window, start a fresh room for the document, or reload everything. Under the windows is a short list of scenarios for that demo: what to do and what you should see (two people typing at once, the same table cell edited twice, markup in chat, a late joiner). The workspace opens on its dashboard in every window: create a workspace in one, open it in all of them, and work through the whiteboard's conflict rules (move and recolour, the same shape dragged twice, delete while someone edits, one note typed by two people, undo).

## Automatically

| Command                                                             | What it runs                                                               |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `pnpm test`                                                         | every unit and integration suite in every package                          |
| `pnpm e2e`                                                          | the Playwright end-to-end suite (see below)                                |
| `pnpm --filter @realtime/doc-server test`                           | one package (any name from `apps/` or `packages/`)                         |
| `pnpm coverage` · `pnpm coverage:summary`                           | every suite with v8 coverage and its thresholds, then one line per package |
| `pnpm --filter @realtime/doc-server coverage`                       | one package with a coverage report                                         |
| `pnpm typecheck` · `pnpm lint` · `pnpm format:check` · `pnpm build` | the static gates                                                           |
| `pnpm verify`                                                       | all of the above except e2e, through Nx                                    |

| Package                                     | What its tests prove                                                                                                        |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `protocol`                                  | the shared message rules: sizes, ids, room names, who a peer may claim to be                                                |
| `chat-server`, `table-server`, `doc-server` | real sockets against a real server: relay, history, persistence, rejection of bad origins and malformed input, limits       |
| `doc-server` (conflicts)                    | the same concurrent edit merged two ways: last-write-wins loses a change, the CRDT keeps both                               |
| `chat-web`, `table-web`, `doc-web`, `hub`   | the screens (render, interaction, reconnect) and the code that talks to the servers                                         |
| `whiteboard`                                | the board's conflict rules on two in-memory replicas: merge, convergence, delete wins, note text, order, per-user undo      |
| `workspace-web`                             | dashboard, workspace page and whiteboard: gestures, soft lock, notices, Restore, undo, keyboard, hydration, colour contrast |
| `collab-editor`                             | the Tiptap + Yjs editor setup shared by `doc-web` and `workspace-web`: peers, safe caret rendering                          |
| `e2e/` (Playwright)                         | two and three real browsers against a production build: every whiteboard conflict rule, presence, axe, keyboard             |

`pnpm e2e` needs Chromium once (`pnpm exec playwright install chromium`). It starts its own sync server in the test runner (temporary data directory, raised per-address limits because every browser shares one address), builds `workspace-web` into `.next-e2e` with a test-only hook, serves it with `next start` on a free port and runs 31 tests in about 40 seconds. It never touches your development data or your `.next` build. Any browser console error fails a test unless that test declares it with a reason; failures keep a trace and a screenshot in `test-results/`.
