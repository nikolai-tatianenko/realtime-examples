# 0001. CRDT (Yjs) for documents, last-write-wins for table cells

Status: accepted · 2026-11-01

## Context

Two examples have several people writing to the same state at the same time:

- the **table** (`table-server`): 2 600 independent cells, each holding a short value;
- the **document** (`doc-server`): one rich-text body that people edit in the middle, at the same moment, sometimes offline.

When two writers touch the same state concurrently, something has to decide what the result is. The wrong choice either loses a user's work silently or costs far more complexity than the data deserves.

## Decision

- **Table: last-write-wins (LWW) per cell**, decided by the server in arrival order. Kept deliberately.
- **Document: a CRDT (Yjs)**. The server relays updates and stores a binary snapshot; it never picks a winner, because merging is commutative (order of arrival does not matter) and idempotent (receiving an update twice changes nothing).

The rule of thumb: **LWW is acceptable when the unit of conflict is small, replaceable and rarely contended; a CRDT is required when the unit is long-lived, composed of many small intentions, or edited offline.**

## Alternatives considered

| Option                                   | Why not                                                                                                                                                                                                         |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LWW for the document                     | Sending the whole text on every change means the second saver erases the first person's paragraph. Per-paragraph LWW narrows the loss but does not remove it, and offline edits would always lose on reconnect. |
| Operational Transformation (Google Docs) | Needs a central server that transforms every operation against every concurrent one. Correct implementations are notoriously hard; the payoff (compact operations) is not needed here.                          |
| Automerge                                | Also a CRDT, with a nicer data model, but a larger runtime and a smaller editor ecosystem. Yjs has first-party bindings for Tiptap/ProseMirror, which is what we need.                                          |
| Use `y-websocket`'s bundled server as is | It works, but then the server is a black box. A ~150-line server on `y-protocols` makes the sync handshake, awareness, persistence and origin checking visible and testable in this repo.                       |
| CRDT for the table too                   | Possible (`Y.Map`), but it buys nothing for single short values and adds a per-cell history that must be garbage-collected. See "Revisit when".                                                                 |

## Consequences

- **Good:** no lost edits; offline editing works and merges on reconnect; the server is nearly stateless about conflicts; remote cursors come from Yjs awareness.
- **Cost:** documents carry history (tombstones), so they grow; the stored snapshot is binary and not human-readable; undo is per-user and owned by Yjs (so the editor's own history is switched off); the awareness payload (name, colour, selection) is client-supplied, so the server validates its shape and size and stops one connection from rewriting another's identity, but names stay self-chosen until sockets are authenticated.
- **Revisit when:** the table gets formulas or ranges (then cells depend on each other and LWW per cell is no longer enough), or documents get large enough to need snapshot compaction.

## How it is proven

- `apps/doc-server/src/conflict.test.ts` runs the same concurrent edit through both strategies: LWW loses one author's change; the CRDT keeps both and all replicas converge, in any arrival order, and applying an update twice is harmless.
- `apps/table-server/src/server.test.ts` ("documents last-write-wins") pins the table's behaviour, so the trade-off is explicit and cannot change by accident.
- `apps/doc-server/src/server.test.ts` covers replication, late joiners, room isolation, awareness, persistence across a restart, and rejection of bad origins and rooms.
