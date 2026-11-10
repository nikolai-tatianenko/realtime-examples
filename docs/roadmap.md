# Roadmap and what is left

Chosen for the decision each one lets me defend, not for more UI. Status is honest.

| #   | Topic                                                                           | Status                                                                |
| --- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1   | Conflict resolution: LWW vs CRDT (Yjs document editor)                          | **Done**, [ADR 0001](adr/0001-crdt-for-documents-lww-for-cells.md)    |
| 2   | Horizontal scaling (Redis adapter, two instances, failover test)                | Next                                                                  |
| 3   | Delivery guarantees and reconnect (ids, acks, resume, offline queue)            | Planned                                                               |
| 4   | Auth on the socket (handshake identity, server-stamped authorship, rate limits) | Planned                                                               |
| 5   | Observability and SLOs (OpenTelemetry, p99 delivery alert)                      | Planned                                                               |
| 6   | Load and capacity test (connections and memory per instance)                    | Planned                                                               |
| 7   | Transport comparison: WebSocket vs SSE vs polling                               | Planned                                                               |
| 8   | Back-fill ADRs for the decisions table                                          | In progress (2 of ~8)                                                 |
| 9   | CI/CD and deploy (runtime config, one artifact promoted)                        | CI **done** ([workflow](../.github/workflows/ci.yml)); deploy planned |
| 10  | Realtime dashboard: backpressure and slow consumers                             | Planned                                                               |
| 11  | Workspace with a whiteboard: conflict prevention and resolution, e2e suite      | **Done**, [ADR 0002](adr/0002-board-conflict-rules.md)                |
| 12  | Keyboard selection and resizing of whiteboard shapes (WCAG 2.1.1)               | Selection **done** (Tab); keyboard resize still open                  |

Dropped from the v1 list: a Feathers.js example and a plain drawing demo. They add breadth without a decision to defend.

## What is left

Honest gap list, ordered by what I would do first. **P0 = blocks calling this production-shaped.**

### Product / correctness

- **P0 Authentication and identity.** Names are self-declared (`author` in the table, awareness `user` in documents). Documents now prevent impersonating _another connection_, but anyone can still call themselves anything. Needs a verified identity on the socket handshake and server-stamped authorship. The origin allow-list stops other websites, not other users.
- **P0 Abuse controls.** The document server now caps connections and awareness ids per room and per socket, document size per room, open rooms, workspaces and workspace creations per address, but nothing yet limits message rate or anything per _user_ (per-address limits exist, users behind one NAT share them, and many addresses can fill the shared caps), and the chat and table servers have no caps at all; one client can flood broadcasts.
- ~~Concurrency model for rich text~~ resolved for documents by Yjs ([ADR 0001](adr/0001-crdt-for-documents-lww-for-cells.md)). The table is still last-write-wins on purpose and has no cursors; move it to a CRDT before adding formulas.
- **P1 Document growth.** Yjs keeps history. Each room is now capped (8 MiB encoded, 500 000 structs; a room at the cap becomes read-only), but nothing compacts history, so a busy room reaches the cap sooner than its visible content suggests. Needs snapshot compaction.
- **P1 Per-room authorisation.** Anyone who knows a room name can read and write it; there are no document owners or permissions.
- **P1 Durable table state.** Table lives in memory; restart wipes it. Chat and documents use files, which are not safe for multiple instances.
- **P1 Delivery guarantees.** No acks, message ids on table edits, or resend after reconnect (an edit typed while offline is lost; chat history is re-sent whole).

### Scale and operations

- **P0 Horizontal scaling.** Single process per server. Needs Socket.IO Redis adapter (or equivalent pub/sub) and sticky sessions; table and documents need shared state (a Yjs room must live on one node or sync through a backplane).
- **P1 Observability.** Only `console.log`. Add structured logs, metrics (connections, messages/s, dropped frames, reconnects), tracing across web → socket.
- **P1 Containers and deploy.** No Dockerfiles, compose, or deployment target. Next.js on a web host + sockets on a long-lived runtime (Fly/Render/K8s); `NEXT_PUBLIC_TABLE_WS_URL` is baked at build time, which is wrong for promote-the-same-artifact deployments.
- **P2 Graceful shutdown/draining** beyond closing the listener.

### Engineering system (vs `microfrontends-examples`)

- ~~CI~~ resolved: [GitHub Actions](../.github/workflows/ci.yml) runs `nx affected` lint, typecheck, coverage and build, the format check, commitlint on pull requests and the Playwright suite. Still missing: a PR report like the sibling's.
- **P1 End-to-end coverage beyond the workspace, and visual tests.** The workspace has a Playwright suite (two and three browsers, axe in light and dark). Chat, table and the standalone document are still checked by hand in the lab, and there are no visual baselines (they need a Linux container to be stable).
- **P1 Component stories** (Storybook) for `ChatView` / `TableView` / `DocView`; the View split already supports it.
- ~~Coverage thresholds~~ resolved: every project has v8 coverage with thresholds just under the measured numbers, run by `pnpm coverage` (see [tooling](tooling.md#coverage)).
- **P2 i18n** for UI strings; **P2 ADRs:** 0001 and 0002 are written; back-fill the rest of the decisions table. **P2 Changesets** if `protocol` is ever published.
- **P2 Rendering cost:** the grid renders 2 600 inputs. Memoisation keeps typing cheap, but virtualisation is needed beyond a few thousand cells.

### Dependencies to watch

- ESLint 10, `eslint-plugin-react-hooks` 7, Prettier 3.9 and TypeScript 7 are available; deliberately pinned to the sibling repo's versions until the whole toolchain moves together.
