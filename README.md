# Realtime examples

**A multi-user whiteboard and document where conflicts are handled and shown, not hidden**, plus three other realtime patterns, in one **Nx** monorepo: typed WebSocket contracts, Node servers, Vite and Next.js clients, and end-to-end tests that drive several real browsers at once.

![Two people editing the same workspace: a shared document, a whiteboard with a selected shape, the other person's cursor and name, and a floating toolbar](apps/hub/public/shots/workspace.png)

## At a glance

| Capability                                          | What you see                                                                                                        |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Shared document and whiteboard** in one workspace | Text, shapes, notes, pen strokes; everyone's cursor, name and selection live                                        |
| **Conflicts handled and shown**                     | A soft lock with the holder's name, delete wins with a Restore button, per-user undo, offline edits merge on return |
| **Infinite board**                                  | Pan, zoom, multi-select, copy and paste, export SVG, PNG and JSON, **Follow** another person's view                 |
| **Proven, not claimed**                             | 772 unit tests, 32 end-to-end tests in two and three real browsers, and a measured 2 000-shape load test            |
| **Servers that distrust every client**              | Strict schemas, size and room caps, origin checks ([ADR 0002](docs/adr/0002-board-conflict-rules.md))               |

![Two browser windows side by side: one person drags a shape, the other sees a dashed outline with the first person's name on it](docs/img/conflict-demo.png)

_Same workspace, two people. One holds a shape; the other sees who has it and cannot grab it. If a race gets through anyway, both screens converge and the loser is told._

**For reviewers.** The point is the decisions, not the demos: where the contract lives, who owns state, how bad input is refused, what happens on reconnect, and what is deliberately not solved yet ([What is left](docs/roadmap.md#what-is-left)). The same problem, many writers on one state, is solved three ways on purpose, and each trade-off is pinned by a test and written down in an [ADR](docs/adr/). A fifteen-minute reading path:

1. [ADR 0001](docs/adr/0001-crdt-for-documents-lww-for-cells.md) and [ADR 0002](docs/adr/0002-board-conflict-rules.md): why a CRDT for text and shapes, why last-write-wins for table cells, and what the user is told when someone has to lose.
2. [`packages/protocol`](packages/protocol): the zod contracts every server checks on every frame.
3. [`apps/doc-server/src/server.ts`](apps/doc-server/src/server.ts): limits, origin checks and crash safety around the sync relay.
4. [`e2e/conflicts.spec.ts`](e2e/conflicts.spec.ts): the conflict rules proven with two real browsers.

## Try it in two minutes

```bash
pnpm install
pnpm dev                      # then open http://workspace.localhost:1355
```

Create a workspace and open the same URL in a second window (a private window gives you a second person). Then:

- **Drag the same shape in both windows.** The second person sees a dashed outline with the first person's name and cannot grab it; if a race gets through, both screens end on the same position and the loser is told.
- **Delete a shape the other person is editing.** They see "Someone deleted a shape you were editing" with a **Restore** button.
- **Go offline** (browser DevTools, Network, Offline), edit both the text and the board, then go back online. Both sets of changes merge; nothing is overwritten.
- **Undo** only reverts your own changes. Pan with the wheel, zoom with Ctrl or Cmd and the wheel, select several shapes with a drag on empty space. Click **Follow** next to a name to watch that person's view; panning or zooming yourself stops it.

The rules behind each of these are in [Workspace with a whiteboard](docs/workspace.md).

| Pattern                        | Demo                   | `pnpm dev` (portless)                      | `pnpm dev:ports` | Source                                                                                                      |
| ------------------------------ | ---------------------- | ------------------------------------------ | ---------------- | ----------------------------------------------------------------------------------------------------------- |
| Merge every edit (CRDT, Yjs)   | Collaborative document | <http://doc.localhost:1355/?room=showcase> | `:5174`          | [`doc-web`](apps/doc-web), [`doc-server`](apps/doc-server), [`collab-editor`](packages/collab-editor)       |
| Merge every edit (CRDT, Yjs)   | Workspace + whiteboard | <http://workspace.localhost:1355>          | `:3100`          | [`workspace-web`](apps/workspace-web), [`doc-server`](apps/doc-server), [`whiteboard`](packages/whiteboard) |
| Server orders the writes (LWW) | Collaborative table    | <http://table.localhost:1355>              | `:3000`          | [`table-web`](apps/table-web), [`table-server`](apps/table-server), [`protocol`](packages/protocol)         |
| Validate, store, broadcast     | Chat                   | <http://chat.localhost:1355>               | `:5173`          | [`chat-web`](apps/chat-web), [`chat-server`](apps/chat-server)                                              |
| Gallery of all of the above    | Hub and test lab       | <http://hub.localhost:1355>                | `:3200`          | [`hub`](apps/hub) (list in [`projects.ts`](apps/hub/src/projects.ts))                                       |

```text
 clients (browser)                    servers (Node)                      shared packages
 doc-web (Vite) ───────┐ ws + Yjs
 workspace-web (Next) ─┴────────────► doc-server  "sync"  → disk snapshots  collab-editor, whiteboard
 table-web (Next) ───── ws, LWW ────► table-server "table-api"              protocol (zod contracts)
 chat-web (Vite) ────── Socket.IO ──► chat-server  "chat-api" → JSON archive
 hub (Next): gallery with live status, and a lab that opens one demo in 2 to 4 windows
```

The [hub](apps/hub) shows live which demos are running and links each one on the right URL for how you started it. Open any demo in two windows to watch it sync, or use the [test lab](docs/testing.md#by-hand-the-test-lab) to see them side by side.

## Benefits

What an engineering manager or a principal engineer gets from reading this repo, and where each claim can be checked.

| You get                                                                            | Backed by                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One problem (many writers, one state) solved three ways, with the trade-offs named | last-write-wins (table), CRDT (document, whiteboard), validate-and-broadcast (chat); [ADR 0001](docs/adr/0001-crdt-for-documents-lww-for-cells.md), [ADR 0002](docs/adr/0002-board-conflict-rules.md)                                                                                   |
| Conflict rules proven in real browsers, not only in unit tests                     | 32 Playwright tests in 10 files, two and three Chromium windows against a production build ([`e2e/conflicts.spec.ts`](e2e/conflicts.spec.ts), [`e2e/multiselect.spec.ts`](e2e/multiselect.spec.ts)); the `End-to-end (Playwright)` job in [CI](.github/workflows/ci.yml)                |
| A test suite that gates every project                                              | 772 unit and integration tests in 12 Nx projects (servers tested over real sockets); per-project coverage thresholds that fail the build; measured lines covered: `workspace-web` 97.7%, `whiteboard` 98.5%, `protocol` 100%, `doc-server` 93.7% ([coverage](docs/tooling.md#coverage)) |
| Servers that treat every socket as hostile                                         | zod schemas in [`packages/protocol`](packages/protocol) on every inbound frame, size and count caps, origin allow-lists; 107 `doc-server` tests cover caps, awareness ownership and crash safety                                                                                        |
| An honest record of what went wrong                                                | 91 rows in the [resolution log](docs/resolution-log.md): the problem, how it was found, the fix, and the test that now stops it coming back                                                                                                                                             |
| Decisions with their cost written down                                             | [architecture decisions](docs/architecture.md) with a "cost / revisit when" column, and [ADRs](docs/adr/README.md) for the expensive ones                                                                                                                                               |
| Monorepo tooling a team can adopt as is                                            | Nx with a local cache, `pnpm affected`, task readiness, named inputs and project tags whose module boundaries fail `pnpm lint` ([tooling](docs/tooling.md)); one `pnpm verify`; CI on affected projects; `nx release` dry run from conventional commits                                 |
| Commit and dependency hygiene                                                      | commitlint and lint-staged hooks installed by `pnpm install`; pnpm refuses dependency versions younger than a week, with dated exclusions ([ADR 0005](docs/adr/0005-minimum-release-age.md))                                                                                            |
| Accessibility checked, not assumed                                                 | axe in light and dark mode ([`e2e/a11y.spec.ts`](e2e/a11y.spec.ts)), keyboard selection of shapes (`e2e/shortcuts.spec.ts`), a 3:1 contrast test for every shape and guest colour                                                                                                       |

### What is not done

Taken from the [gap list](docs/roadmap.md#what-is-left):

- **The load test is a local measurement, not a benchmark.** [ADR 0003](docs/adr/0003-svg-with-culling-not-canvas.md) records 2 000 shapes in two browsers (fitted view 60 fps, all shapes on screen about 30 fps, a remote move drawn in about 5 ms) on one machine against a local server. There is no 5 000-shape run and no comparison without culling.
- **No authentication.** There are no accounts: any client the origin check lets in can join any room; per-user quotas need authenticated sockets.
- **No canvas renderer.** The board is SVG with off-screen culling.
- **No arrow binding.** Arrows do not stick to the shapes they point at.

## Run it

Node 22+ (portless itself asks for 24 but runs on 22), pnpm 10 (`corepack enable`).

```bash
pnpm install          # also installs the git hooks
pnpm dev              # Nx terminal UI: every app at http://<name>.localhost:1355, plus a live status table
pnpm dev:doctor       # why pnpm dev would not start cleanly, with a fix per problem
pnpm dev:ports        # the same apps on fixed ports, no proxy (gallery: localhost:3200)
pnpm verify           # lint + typecheck, tests with coverage, build: all through Nx, cached
pnpm e2e              # Playwright, two and three real browsers against a production build
pnpm affected         # only what your change touches, compared with main
pnpm commit           # a conventional commit, asked for part by part
```

More in [local development](docs/development.md) (Nx, portless, the dashboard) and [tooling](docs/tooling.md) (every gate and where it is configured).

## Projects

Each project has its own README: what it is, how to run and test it, and how it is built.

| Project                                                      | Nx name             | Kind                 | Stack                                   |
| ------------------------------------------------------------ | ------------------- | -------------------- | --------------------------------------- |
| [`apps/hub`](apps/hub/README.md)                             | `hub`               | gallery and test lab | Next.js 16                              |
| [`apps/chat-web`](apps/chat-web/README.md)                   | `web-chat`          | client               | Vite 8, React 19, Socket.IO client      |
| [`apps/doc-web`](apps/doc-web/README.md)                     | `web-doc`           | client               | Vite 8, React 19, Tiptap, Yjs           |
| [`apps/table-web`](apps/table-web/README.md)                 | `web-table`         | client               | Next.js 16, raw WebSocket               |
| [`apps/workspace-web`](apps/workspace-web/README.md)         | `web-workspace`     | client               | Next.js 16, Tiptap, Yjs, SVG whiteboard |
| [`apps/chat-server`](apps/chat-server/README.md)             | `ws-chat`           | realtime server      | Socket.IO 4, JSON archive               |
| [`apps/doc-server`](apps/doc-server/README.md)               | `ws-sync`           | realtime server      | `ws` 8, Yjs sync, `/rooms` HTTP API     |
| [`apps/table-server`](apps/table-server/README.md)           | `ws-table`          | realtime server      | `ws` 8, last-write-wins grid            |
| [`packages/protocol`](packages/protocol/README.md)           | `lib-protocol`      | shared library       | TypeScript types, zod schemas           |
| [`packages/collab-editor`](packages/collab-editor/README.md) | `lib-collab-editor` | shared library       | Tiptap + Yjs editor setup               |
| [`packages/whiteboard`](packages/whiteboard/README.md)       | `lib-whiteboard`    | shared library       | board model on Yjs                      |
| [`tools/dev-dashboard`](tools/dev-dashboard/README.md)       | `dashboard`         | dev tool             | Node, status table for `pnpm dev`       |
| [`e2e`](e2e)                                                 | –                   | end-to-end suite     | Playwright, axe                         |

![Nx project graph](docs/img/project-graph.png)

## Docs

| Read                                                 | For                                                                                         |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [The systems](docs/systems.md)                       | the four examples side by side: transport, server, client, who owns state                   |
| [Workspace with a whiteboard](docs/workspace.md)     | the conflict rules of the whiteboard and its known limits                                   |
| [Architecture decisions](docs/architecture.md)       | every decision with its reason and its cost; full write-ups in [ADRs](docs/adr/README.md)   |
| [How to test](docs/testing.md)                       | the test lab by hand, and what each automatic suite proves                                  |
| [Local development](docs/development.md)             | Nx (cache, affected, readiness, terminal UI), portless, the dashboard and `dev:doctor`      |
| [Tooling and quality gates](docs/tooling.md)         | commit rules, hooks, lint and module boundaries, coverage, releases, CI                     |
| [Commands and configuration](docs/configuration.md)  | fixed ports and environment variables                                                       |
| [How problems were resolved](docs/resolution-log.md) | a running log of what went wrong, how it was found and fixed, and what stops it coming back |
| [Roadmap and what is left](docs/roadmap.md)          | what comes next, and an honest gap list                                                     |
| [What changed from v1](docs/changes-from-v1.md)      | the 2022 vanilla-JS version and the review findings that drove the rewrite                  |
| [QA captures](docs/qa)                               | before/after screenshots of the hub, the Nx terminal UI and `dev:doctor`                    |

## License

[MIT](LICENSE).
