# Realtime examples

Small, complete realtime systems built on a current stack: **typed WebSocket protocols**, **Node servers**, a **Vite + React** client and a **Next.js (App Router)** client, in one pnpm/Turborepo monorepo.

The goal is not another chat demo. It is to show the decisions that matter once realtime leaves the prototype stage: where the contract lives, who owns state, how invalid input is rejected, what happens on reconnect, and what is deliberately **not** solved yet (see [What is left](#what-is-left)).

> Sibling repo with the same conventions and a much heavier CI/test setup: [`microfrontends-examples`](../microfrontends-examples). Gaps against it are tracked below.

## The systems

| Example                 | Transport              | Server (`apps/`)                          | Client (`apps/`)                      | State owner                       |
| ----------------------- | ---------------------- | ----------------------------------------- | ------------------------------------- | --------------------------------- |
| **Chat**                | Socket.IO 4            | `chat-server`: history, JSON-file archive | `chat-web`: **Vite 8**, React 19      | Server (append-only log)          |
| **Collaborative table** | Raw WebSocket (`ws` 8) | `table-server`: in-memory grid, presence  | `table-web`: **Next.js 16**, React 19 | Server (last-write-wins per cell) |

Two transports on purpose: Socket.IO buys reconnection, rooms and fallbacks; raw `ws` shows what you get without them and what you then have to build (the table client reconnects by hand).
Two bundlers on purpose: Vite for a pure SPA, Next.js where SSR/static shell and a future API/auth layer are plausible.

```mermaid
flowchart LR
  subgraph clients
    cw[chat-web · Vite SPA :5173]
    tw[table-web · Next.js :3000]
  end
  cs[chat-server · Socket.IO :8080]
  ts[table-server · ws :8000]
  proto[(packages/protocol<br/>types + zod schemas)]
  cw <-->|events| cs
  tw <-->|JSON frames| ts
  proto -. imported by .-> cw & tw & cs & ts
```

## Architecture decisions

| Decision                                                                     | Why                                                                                                                                                                                 | Cost / revisit when                                                                                              |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **One `protocol` package** shared by client and server, TS source, no build  | The wire contract is the product. A change that breaks a consumer fails `typecheck` in the same PR. Zod schemas give runtime validation _and_ the static types from one definition. | Fine inside one repo. Across repos/teams it needs versioning (Changesets) and a compatibility policy.            |
| **Servers validate every inbound frame**; invalid input is dropped           | A socket is an untrusted boundary. Cell ids, lengths and shapes are bounded, so memory per connection and per table is bounded. `maxPayload` is capped on the table server.         | Silent drop is friendly to attackers' debugging but unfriendly to client developers: add error frames + metrics. |
| **Realtime servers are separate Node processes, not Next.js route handlers** | Next.js (especially on serverless/edge) does not host long-lived sockets. Keeping the socket tier separate lets it scale, deploy and fail independently of the web tier.            | Two deployables. Needs sticky sessions or a pub/sub backplane to scale past one instance (see below).            |
| **Server is the single source of truth; snapshot on connect**                | The original server never sent state to late joiners and had no per-cell state, so new users saw an empty table. `welcome` carries the whole grid; reconnect simply re-applies it.  | Snapshot is O(cells). Fine for 2 600 cells; large docs need deltas / sync protocol.                              |
| **Last-write-wins per cell**                                                 | Simple, predictable, explainable.                                                                                                                                                   | Concurrent edits to one cell lose data. Real collaboration needs OT/CRDT (Yjs, Automerge).                       |
| **UI = pure `View` component, logic in a hook**                              | `ChatView` / `TableView` take props only: trivially testable and Storybook-able. Sockets live in `useChat` / `useTable`. Pure reducer (`tableState`) holds the transitions.         | —                                                                                                                |
| **Vitest** instead of Jest                                                   | Same config and transform pipeline as Vite; no second toolchain for ESM/TS.                                                                                                         | The sibling repo uses Jest; unify if the two are merged.                                                         |
| **TypeScript 5.9, not 7**                                                    | TS 7 (native) is out, but Next/ESLint/Vitest tooling support is still settling.                                                                                                     | Revisit once the toolchain lists it as supported.                                                                |

## Run it

Node 22, pnpm 10 (`corepack enable`).

```bash
pnpm install
pnpm dev        # chat-server :8080, chat-web :5173, table-server :8000, table-web :3000
```

Open two browser windows on <http://localhost:5173> (chat) or <http://localhost:3000> (table).

| Command                             | What it does                              |
| ----------------------------------- | ----------------------------------------- |
| `pnpm test`                         | 47 unit + integration tests, all packages |
| `pnpm typecheck` · `pnpm lint`      | static gates                              |
| `pnpm build`                        | Vite build + `next build`                 |
| `pnpm format` · `pnpm format:check` | Prettier                                  |

Config via env, see each app's `.env.example` (ports, CORS origins, WebSocket URL, chat archive path).

## Repo map

```text
packages/protocol/   Wire contracts: TS types + zod schemas (chat, table)
apps/chat-server/    Socket.IO 4 server, atomic JSON archive, bounded history
apps/chat-web/       Vite + React: Chat (logic) / ChatView (UI) / useChat (socket)
apps/table-server/   ws 8 server: authoritative grid, presence, validation
apps/table-web/      Next.js App Router: Table / TableView / useTable / tableState
docs/img/            screenshots
```

## What changed from v1

The first version was two vanilla-JS demos with no tooling. Review findings that drove the rewrite:

| v1 finding                                                                                         | Now                                                                                 |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Chat server did not compile (duplicate `io`, undefined `Server`/`Socket`, CJS/TS mixed)            | Typed ESM server, started by `tsx`, covered by integration tests                    |
| **XSS**: chat rendered messages with `innerHTML`                                                   | React text rendering; regression test with an `<img onerror>` payload               |
| No input validation anywhere; any JSON could be stored/broadcast                                   | zod schemas on both servers; bounded sizes and ids                                  |
| Table: no state on server, late joiners saw nothing; `session_id` handled by client but never sent | `welcome` snapshot, presence count; dead code removed                               |
| Chat history written with unsynchronised `fs.writeFile` (interleaving/corruption on crash)         | Serialised, atomic write (temp file + rename); capped at 500 messages               |
| Socket.IO 3.0.5 from a CDN, `ws` 7, `nodemon`+`ts-node`, `npm`, no workspace                       | Socket.IO 4.8, ws 8, tsx, pnpm + Turborepo, pinned toolchain                        |
| `cors: '*'`, hard-coded `127.0.0.1:8000` / `localhost:8080`, deprecated `keyCode`                  | Env-driven CORS and URLs, `<form>` submit                                           |
| No tests                                                                                           | 47 tests (protocol, both servers over real sockets, archive, reducer, hooks, views) |

Verified locally on the final tree: typecheck, lint, format, build and tests green; with all four processes running, both clients returned 200, two browser tabs saw each other's table edits, and a `<b>` chat message rendered as text.

## What is left

Honest gap list, ordered by what I would do first. **P0 = blocks calling this production-shaped.**

### Product / correctness

- **P0 Authentication and identity.** Names are self-declared and spoofable (`author` is client-supplied). Needs a verified identity on the socket handshake and server-stamped authorship.
- **P0 Abuse controls.** No rate limiting, connection caps or per-IP limits; one client can flood broadcasts.
- **P1 Concurrency model for the table.** Last-write-wins loses concurrent edits and has no cursors/selection. Move to Yjs/CRDT before adding formulas or rich text.
- **P1 Durable table state.** Table lives in memory; restart wipes it. Chat has a JSON file, which is not safe for multiple instances.
- **P1 Delivery guarantees.** No acks, message ids on table edits, or resend after reconnect (an edit typed while offline is lost; chat history is re-sent whole).
- **P2 Remaining roadmap from v1:** Feathers.js example, collaborative WYSIWYG editor, realtime drawing, realtime dashboard.

### Scale and operations

- **P0 Horizontal scaling.** Single process. Needs Socket.IO Redis adapter (or equivalent pub/sub) and sticky sessions; table needs shared state.
- **P1 Observability.** Only `console.log`. Add structured logs, metrics (connections, messages/s, dropped frames, reconnects), tracing across web → socket.
- **P1 Containers and deploy.** No Dockerfiles, compose, or deployment target. Next.js on a web host + sockets on a long-lived runtime (Fly/Render/K8s); `NEXT_PUBLIC_TABLE_WS_URL` is baked at build time, which is wrong for promote-the-same-artifact deployments.
- **P2 Graceful shutdown/draining** beyond closing the listener.

### Engineering system (vs `microfrontends-examples`)

- **P0 CI.** No GitHub Actions: nothing enforces lint/typecheck/test/build on PRs. The sibling has reusable workflows and a PR report.
- **P1 End-to-end and visual tests.** Playwright (two-browser realtime scenarios, axe a11y, visual baselines in a Linux container). Today the cross-tab behaviour was verified by hand.
- **P1 Component stories** (Storybook) for `ChatView` / `TableView`; the View split already supports it.
- **P1 Coverage thresholds** and a `coverage:check` gate.
- **P2 i18n** for UI strings; **P2 ADRs** (`docs/adr/`) for the decisions in the table above; **P2 Changesets** if `protocol` is ever published.
- **P2 Rendering cost:** the grid renders 2 600 inputs. Memoisation keeps typing cheap, but virtualisation is needed beyond a few thousand cells.

### Dependencies to watch

- ESLint 10, `eslint-plugin-react-hooks` 7, Prettier 3.9 and TypeScript 7 are available; deliberately pinned to the sibling repo's versions until the whole toolchain moves together.
