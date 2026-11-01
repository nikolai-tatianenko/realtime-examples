# Realtime examples

Small, complete realtime systems built on a current stack: **typed WebSocket protocols**, **Node servers**, a **Vite + React** client and a **Next.js (App Router)** client, in one pnpm/Turborepo monorepo.

The goal is not another chat demo. It is to show the decisions that matter once realtime leaves the prototype stage: where the contract lives, who owns state, how invalid input is rejected, what happens on reconnect, and what is deliberately **not** solved yet (see [What is left](#what-is-left)).

> Sibling repo with the same conventions and a much heavier CI/test setup: [`microfrontends-examples`](../microfrontends-examples). Gaps against it are tracked below.

## The systems

| Example                    | Transport                | Server (`apps/`)                               | Client (`apps/`)                        | State owner                                          |
| -------------------------- | ------------------------ | ---------------------------------------------- | --------------------------------------- | ---------------------------------------------------- |
| **Chat**                   | Socket.IO 4              | `chat-server`: history, JSON-file archive      | `chat-web`: **Vite 8**, React 19        | Server (append-only log)                             |
| **Collaborative table**    | Raw WebSocket (`ws` 8)   | `table-server`: in-memory grid, presence       | `table-web`: **Next.js 16**, React 19   | Server (last-write-wins per cell)                    |
| **Collaborative document** | WebSocket + **Yjs** CRDT | `doc-server`: sync, cursors, snapshots on disk | `doc-web`: **Vite 8**, React 19, Tiptap | Every replica (CRDT merge); server relays and stores |

Two transports on purpose: Socket.IO buys reconnection, rooms and fallbacks; raw `ws` shows what you get without them and what you then have to build (the table client reconnects by hand).
Two merge strategies on purpose: the table and the document are the same problem (several writers, one state) solved two ways, so the trade-off can be tested instead of argued. See [ADR 0001](docs/adr/0001-crdt-for-documents-lww-for-cells.md).

![Collaborative document editor](docs/img/doc-editor.png)
Two bundlers on purpose: Vite for a pure SPA, Next.js where SSR/static shell and a future API/auth layer are plausible.

```mermaid
flowchart LR
  subgraph clients
    cw[chat-web · Vite SPA :5173]
    tw[table-web · Next.js :3000]
    dw[doc-web · Vite + Tiptap :5174]
  end
  cs[chat-server · Socket.IO :8080]
  ts[table-server · ws :8000]
  ds[doc-server · Yjs sync :8090]
  proto[(packages/protocol<br/>types + zod schemas)]
  cw <-->|events| cs
  tw <-->|JSON frames| ts
  dw <-->|Yjs updates + awareness| ds
  proto -. imported by .-> cw & tw & dw & cs & ts & ds
```

## Architecture decisions

| Decision                                                                     | Why                                                                                                                                                                                                                                              | Cost / revisit when                                                                                                              |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| **One `protocol` package** shared by client and server, TS source, no build  | The wire contract is the product. A change that breaks a consumer fails `typecheck` in the same PR. Zod schemas give runtime validation _and_ the static types from one definition.                                                              | Fine inside one repo. Across repos/teams it needs versioning (Changesets) and a compatibility policy.                            |
| **Servers validate every inbound frame**; invalid input is dropped           | A socket is an untrusted boundary. Cell ids, lengths and shapes are bounded, so memory per connection and per table is bounded. `maxPayload` is capped on the table server.                                                                      | Silent drop is friendly to attackers' debugging but unfriendly to client developers: add error frames + metrics.                 |
| **Realtime servers are separate Node processes, not Next.js route handlers** | Next.js (especially on serverless/edge) does not host long-lived sockets. Keeping the socket tier separate lets it scale, deploy and fail independently of the web tier.                                                                         | Two deployables. Needs sticky sessions or a pub/sub backplane to scale past one instance (see below).                            |
| **Server is the single source of truth; snapshot on connect**                | The original server never sent state to late joiners and had no per-cell state, so new users saw an empty table. `welcome` carries the whole grid; reconnect simply re-applies it.                                                               | Snapshot is O(cells). Fine for 2 600 cells; large docs need deltas / sync protocol.                                              |
| **Last-write-wins per cell** (table)                                         | Simple, predictable, explainable. A cell is a short, replaceable value, so a lost concurrent edit costs one re-type.                                                                                                                             | Concurrent edits to one cell lose data (pinned by a test). Revisit if cells get formulas.                                        |
| **CRDT (Yjs) for the document**                                              | A document is long-lived and edited in the middle, sometimes offline; LWW would erase someone's paragraph. A CRDT merges in any order, so the server needs no conflict logic. See [ADR 0001](docs/adr/0001-crdt-for-documents-lww-for-cells.md). | Documents carry history and grow; needs compaction at scale. Names in awareness are validated but self-chosen until auth exists. |
| **Own ~150-line Yjs sync server** instead of the bundled one                 | Sync handshake, awareness, persistence, origin check and room validation are visible and tested here rather than hidden in a dependency.                                                                                                         | We own protocol upgrades. Switch to a maintained server if requirements grow (auth hooks, Redis, compaction).                    |
| **UI = pure `View` component, logic in a hook**                              | `ChatView` / `TableView` take props only: trivially testable and Storybook-able. Sockets live in `useChat` / `useTable`. Pure reducer (`tableState`) holds the transitions.                                                                      | —                                                                                                                                |
| **Vitest** instead of Jest                                                   | Same config and transform pipeline as Vite; no second toolchain for ESM/TS.                                                                                                                                                                      | The sibling repo uses Jest; unify if the two are merged.                                                                         |
| **TypeScript 5.9, not 7**                                                    | TS 7 (native) is out, but Next/ESLint/Vitest tooling support is still settling.                                                                                                                                                                  | Revisit once the toolchain lists it as supported.                                                                                |

## Run it

Node 22, pnpm 10 (`corepack enable`).

```bash
pnpm install
pnpm dev        # chat :8080/:5173 · table :8000/:3000 · document :8090/:5174
```

Open two browser windows on <http://localhost:5173> (chat), <http://localhost:3000> (table) or <http://localhost:5174/?room=demo> (document; any `?room=` name is its own document).

| Command                             | What it does                              |
| ----------------------------------- | ----------------------------------------- |
| `pnpm test`                         | 99 unit + integration tests, all packages |
| `pnpm typecheck` · `pnpm lint`      | static gates                              |
| `pnpm build`                        | Vite build + `next build`                 |
| `pnpm format` · `pnpm format:check` | Prettier                                  |

Config via env, see each app's `.env.example` (ports, CORS origins, WebSocket URL, chat archive path).

## Repo map

```text
packages/protocol/   Wire contracts: TS types + zod schemas (chat, table, document rooms)
apps/chat-server/    Socket.IO 4 server, atomic JSON archive, bounded history
apps/chat-web/       Vite + React: Chat (logic) / ChatView (UI) / useChat (socket)
apps/table-server/   ws 8 server: authoritative grid, presence, validation
apps/table-web/      Next.js App Router: Table / TableView / useTable / tableState
apps/doc-server/     Yjs sync server: rooms, awareness, disk snapshots, origin allow-list
apps/doc-web/        Vite + Tiptap: Doc (logic) / DocView (UI) / useCollabDoc (provider)
docs/adr/            architecture decision records
docs/img/            screenshots
```

## What changed from v1

The first version was two vanilla-JS demos with no tooling. Review findings that drove the rewrite:

| v1 finding                                                                                         | Now                                                                                                    |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Chat server did not compile (duplicate `io`, undefined `Server`/`Socket`, CJS/TS mixed)            | Typed ESM server, started by `tsx`, covered by integration tests                                       |
| **XSS**: chat rendered messages with `innerHTML`                                                   | React text rendering; regression test with an `<img onerror>` payload                                  |
| No input validation anywhere; any JSON could be stored/broadcast                                   | zod schemas on both servers; bounded sizes and ids                                                     |
| Table: no state on server, late joiners saw nothing; `session_id` handled by client but never sent | `welcome` snapshot, presence count; dead code removed                                                  |
| Chat history written with unsynchronised `fs.writeFile` (interleaving/corruption on crash)         | Serialised, atomic write (temp file + rename); capped at 500 messages                                  |
| Socket.IO 3.0.5 from a CDN, `ws` 7, `nodemon`+`ts-node`, `npm`, no workspace                       | Socket.IO 4.8, ws 8, tsx, pnpm + Turborepo, pinned toolchain                                           |
| `cors: '*'`, hard-coded `127.0.0.1:8000` / `localhost:8080`, deprecated `keyCode`                  | Env-driven CORS and URLs, `<form>` submit                                                              |
| No tests                                                                                           | 99 tests (protocol, three servers over real sockets, CRDT convergence, archive, reducer, hooks, views) |

Verified locally on the final tree: typecheck, lint, format, build and tests green; with all processes running, every client returned 200, two browser tabs saw each other's table edits and document edits (text and remote cursor label), and a `<b>` chat message rendered as text.

## How problems were resolved

A running log of what went wrong, how it was found, how it was fixed, and what now stops it coming back. Newest first.
Rule for this repo: every problem or trade-off resolved is explained here, and real decisions also get an [ADR](docs/adr).

### Document editor (Yjs)

| Problem                                                                                                                                              | How it was found                                                                          | Resolution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | What proves it                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Concurrent edits to shared text lose data** under last-write-wins                                                                                  | Design review of the table: two people editing one value, the later arrival silently wins | Documents use a CRDT (Yjs). The server relays and stores updates but never picks a winner. The table keeps LWW on purpose. Decision, alternatives and "revisit when" are in [ADR 0001](docs/adr/0001-crdt-for-documents-lww-for-cells.md)                                                                                                                                                                                                                                                                                                                                         | `conflict.test.ts` runs the same edit both ways: LWW drops one author, the CRDT keeps both, any arrival order, idempotent                                  |
| **React error "Cannot update a component while rendering a different component"** in the browser                                                     | Only visible in a real browser console; all unit tests were green                         | Tiptap's cursor extension sets our awareness state _during render_, which fired my awareness listener, which called `setState` on the parent. The listener now defers its state update to a microtask (and is ignored after unmount). Lesson: green unit tests are not evidence the UI works; run it and read the console                                                                                                                                                                                                                                                         | Regression test renders a child that sets awareness during render; it fails without the fix and passes with it                                             |
| **A shutdown could lose up to 300 ms of edits** (saves are debounced to batch keystrokes)                                                            | Review of the persistence path while writing the restart test                             | `close()` flushes every room synchronously before closing sockets; the last client leaving a room also flushes before the room is dropped. Writes are atomic (temp file + rename)                                                                                                                                                                                                                                                                                                                                                                                                 | "persists documents across a server restart" test                                                                                                          |
| **Message arriving before the document is loaded** is a classic sync-server race                                                                     | Design: async load means the client's first message can precede the listener              | Persistence is read synchronously when a room is created, so the document is ready before the first message is handled. Documents are small; if they stop being small this must become an explicit "loading" state                                                                                                                                                                                                                                                                                                                                                                | Late-joiner and restart tests                                                                                                                              |
| **Untrusted input into a file path** (room name becomes `<room>.bin`)                                                                                | Threat review of the new server                                                           | Room names are validated against `^[a-z0-9-]{1,64}$` in the shared protocol package; anything else closes the socket with 1008. Malformed Yjs frames close it with 1003                                                                                                                                                                                                                                                                                                                                                                                                           | Protocol tests (`/../etc/passwd`, uppercase, nested paths) and the server "rejects invalid room" / "garbage" tests                                         |
| **Anyone could impersonate another person's cursor.** Awareness is a shared map keyed by client id and the server relayed whatever it was sent       | Automated security review of the document server                                          | The server now decodes every awareness frame. An update that would _change_ an id owned by another connection (newer clock, or a removal) closes the socket with 1008. Ids per connection are capped at 4, each state at 1 024 characters, and the state must match a strict schema (`user` + `cursor` only). The first attempt refused every foreign id and disconnected honest clients: the y-websocket client echoes every awareness change it receives back to the server. Found by running it, fixed by allowing echoes (they change nothing) and refusing only real changes | Six spoofing tests, each shown to fail with the check disabled; "refuses to remove another client's presence"; a live two-tab run with real Tiptap traffic |
| **CSS injection through a peer's colour.** The cursor colour came from other browsers and was pasted into a `style` attribute by the caret extension | Same review                                                                               | One shared `docPeerSchema` (name ≤ 32 chars, colour must be `#rrggbb`) validates peers on the server and again in the client before they are listed. The caret is drawn by our own `renderCaret`: validated values, one style property at a time, the name as text. The library's default renderer is not used                                                                                                                                                                                                                                                                    | `caret.test.ts` (hostile colour and name fall back to a neutral guest), protocol schema tests, `useCollabDoc` ignores invalid peers                        |
| **Cross-site WebSocket hijacking**: browsers attach any page's WebSocket to the user, and WebSockets ignore CORS                                     | Automated security review flagged `table-server`; the same applies to `doc-server`        | Both servers take an `ALLOWED_ORIGINS` allow-list and refuse other origins during the upgrade. Requests with no `Origin` (non-browser clients) are accepted, so this is not authentication                                                                                                                                                                                                                                                                                                                                                                                        | Tests connect with a foreign `Origin` and expect rejection                                                                                                 |

### Chat and table (first rewrite)

| Problem                                                                                              | Resolution                                                                                                                                                                 | What proves it                                          |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| **Archive writer stalled forever after one failed write** (found in my own new code)                 | A rejected promise in the write queue made every later `.then` skip. The queue now catches and logs each failure so later writes still run                                 | "keeps saving after a failed write"                     |
| **Tests passed but typecheck failed** in one app only                                                | pnpm gave `chat-web` a different `vitest` copy than the one `jest-dom` augments, so matchers had no types. Local `vitest.d.ts` augments the copy the app actually resolves | `pnpm typecheck` now passes for every package           |
| **Local `pnpm` shim was broken** (corepack pointed at a missing binary)                              | Commands run through `corepack pnpm@10.28.1`, matching `packageManager`. Fixing the global shim is an environment task, not a repo change                                  | Install and every gate ran this way                     |
| **Component tests silently shared DOM** (Testing Library cleanup is off when Vitest globals are off) | Register `cleanup` in the setup file                                                                                                                                       | Previously failing "multiple elements found" tests pass |
| Everything under [What changed from v1](#what-changed-from-v1)                                       | XSS, uncompilable server, no validation, empty table for late joiners, unsafe archive writes, outdated dependencies                                                        | Listed below with their tests                           |

## Roadmap

Chosen for the decision each one lets me defend, not for more UI. Status is honest.

| #   | Topic                                                                           | Status                                                                  |
| --- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1   | Conflict resolution: LWW vs CRDT (Yjs document editor)                          | **Done**, [ADR 0001](docs/adr/0001-crdt-for-documents-lww-for-cells.md) |
| 2   | Horizontal scaling (Redis adapter, two instances, failover test)                | Next                                                                    |
| 3   | Delivery guarantees and reconnect (ids, acks, resume, offline queue)            | Planned                                                                 |
| 4   | Auth on the socket (handshake identity, server-stamped authorship, rate limits) | Planned                                                                 |
| 5   | Observability and SLOs (OpenTelemetry, p99 delivery alert)                      | Planned                                                                 |
| 6   | Load and capacity test (connections and memory per instance)                    | Planned                                                                 |
| 7   | Transport comparison: WebSocket vs SSE vs polling                               | Planned                                                                 |
| 8   | Back-fill ADRs for the decisions table                                          | In progress (1 of ~8)                                                   |
| 9   | CI/CD and deploy (runtime config, one artifact promoted)                        | Planned                                                                 |
| 10  | Realtime dashboard: backpressure and slow consumers                             | Planned                                                                 |

Dropped from the v1 list: a Feathers.js example and a plain drawing demo. They add breadth without a decision to defend.

## What is left

Honest gap list, ordered by what I would do first. **P0 = blocks calling this production-shaped.**

### Product / correctness

- **P0 Authentication and identity.** Names are self-declared (`author` in the table, awareness `user` in documents). Documents now prevent impersonating _another connection_, but anyone can still call themselves anything. Needs a verified identity on the socket handshake and server-stamped authorship. The origin allow-list stops other websites, not other users.
- **P0 Abuse controls.** No rate limiting, connection caps or per-IP limits; one client can flood broadcasts.
- ~~Concurrency model for rich text~~ resolved for documents by Yjs ([ADR 0001](docs/adr/0001-crdt-for-documents-lww-for-cells.md)). The table is still last-write-wins on purpose and has no cursors; move it to a CRDT before adding formulas.
- **P1 Document growth.** Yjs keeps history. Needs snapshot compaction/garbage collection and a size cap per room.
- **P1 Per-room authorisation.** Anyone who knows a room name can read and write it; there are no document owners or permissions.
- **P1 Durable table state.** Table lives in memory; restart wipes it. Chat and documents use files, which are not safe for multiple instances.
- **P1 Delivery guarantees.** No acks, message ids on table edits, or resend after reconnect (an edit typed while offline is lost; chat history is re-sent whole).

### Scale and operations

- **P0 Horizontal scaling.** Single process per server. Needs Socket.IO Redis adapter (or equivalent pub/sub) and sticky sessions; table and documents need shared state (a Yjs room must live on one node or sync through a backplane).
- **P1 Observability.** Only `console.log`. Add structured logs, metrics (connections, messages/s, dropped frames, reconnects), tracing across web → socket.
- **P1 Containers and deploy.** No Dockerfiles, compose, or deployment target. Next.js on a web host + sockets on a long-lived runtime (Fly/Render/K8s); `NEXT_PUBLIC_TABLE_WS_URL` is baked at build time, which is wrong for promote-the-same-artifact deployments.
- **P2 Graceful shutdown/draining** beyond closing the listener.

### Engineering system (vs `microfrontends-examples`)

- **P0 CI.** No GitHub Actions: nothing enforces lint/typecheck/test/build on PRs. The sibling has reusable workflows and a PR report.
- **P1 End-to-end and visual tests.** Playwright (two-browser realtime scenarios, axe a11y, visual baselines in a Linux container). Today the cross-tab behaviour was verified by hand.
- **P1 Component stories** (Storybook) for `ChatView` / `TableView` / `DocView`; the View split already supports it.
- **P1 Coverage thresholds** and a `coverage:check` gate.
- **P2 i18n** for UI strings; **P2 ADRs:** only 0001 is written; back-fill the rest of the decisions table. **P2 Changesets** if `protocol` is ever published.
- **P2 Rendering cost:** the grid renders 2 600 inputs. Memoisation keeps typing cheap, but virtualisation is needed beyond a few thousand cells.

### Dependencies to watch

- ESLint 10, `eslint-plugin-react-hooks` 7, Prettier 3.9 and TypeScript 7 are available; deliberately pinned to the sibling repo's versions until the whole toolchain moves together.
