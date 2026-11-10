# What changed from v1

The first version was two vanilla-JS demos with no tooling. Review findings that drove the rewrite:

| v1 finding                                                                                         | Now                                                                                                                                            |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Chat server did not compile (duplicate `io`, undefined `Server`/`Socket`, CJS/TS mixed)            | Typed ESM server, started by `tsx`, covered by integration tests                                                                               |
| **XSS**: chat rendered messages with `innerHTML`                                                   | React text rendering; regression test with an `<img onerror>` payload                                                                          |
| No input validation anywhere; any JSON could be stored/broadcast                                   | zod schemas on both servers; bounded sizes and ids                                                                                             |
| Table: no state on server, late joiners saw nothing; `session_id` handled by client but never sent | `welcome` snapshot, presence count; dead code removed                                                                                          |
| Chat history written with unsynchronised `fs.writeFile` (interleaving/corruption on crash)         | Serialised, atomic write (temp file + rename); capped at 500 messages                                                                          |
| Socket.IO 3.0.5 from a CDN, `ws` 7, `nodemon`+`ts-node`, `npm`, no workspace                       | Socket.IO 4.8, ws 8, tsx, pnpm + Nx (Turborepo until v2.1), pinned toolchain                                                                   |
| `cors: '*'`, hard-coded `127.0.0.1:8000` / `localhost:8080`, deprecated `keyCode`                  | Env-driven CORS and URLs, `<form>` submit                                                                                                      |
| No tests                                                                                           | 503 unit and integration tests (protocol, servers over real sockets, CRDT convergence, archive, reducer, hooks, views) and 23 end-to-end tests |

Verified locally on the final tree: typecheck, lint, format, build and tests green; with all processes running, every client returned 200, two browser tabs saw each other's table edits and document edits (text and remote cursor label), and a `<b>` chat message rendered as text.
