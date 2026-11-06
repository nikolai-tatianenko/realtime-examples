# Collaborative workspace: dashboard, document and whiteboard

Status: draft for approval · 2026-11-05

## Intent and why

Nikolai wants a Next.js demo where several people work in the same place at once: a **dashboard** of shared workspaces, and inside each workspace a **document** and a **whiteboard**, edited live by many users. The thing that must be right is **conflicts**: when people act on the same thing at the same time, nobody's work is silently lost and every screen ends up identical.

This is a portfolio piece for an engineering-manager / principal-engineer audience, so the deliverable is the _decisions_ (how conflicts are prevented, resolved and shown) and the _proof_ (tests, including real two-browser end-to-end tests), not the amount of UI.

## Goals

1. A Next.js (App Router) app, `apps/workspace-web`, with:
   - a **dashboard** at `/`: lists workspaces, shows who is in each one right now and when it last changed, and creates a workspace;
   - a **workspace** at `/w/[id]`: a rich-text document and a whiteboard side by side, both live-collaborative.
2. Conflicts handled on both surfaces by one mechanism (Yjs CRDT, as in [ADR 0001](../adr/0001-crdt-for-documents-lww-for-cells.md)), plus **prevention** through presence so that most conflicts never happen.
3. The whiteboard supports: pen, rectangle, ellipse, arrow, text note; select, move, resize, recolour, delete; per-user undo/redo.
4. Offline-tolerant: a user who loses the connection keeps working and their changes merge when they return.
5. **Playwright end-to-end tests with two or more real browser contexts**, covering the happy path and every conflict rule below.
6. Docs: a README section and an ADR (0002) explaining the conflict rules and how each is proven, per the repo rule that every resolved problem is explained in the README.

## Non-goals

- Authentication, accounts, workspace permissions. Anyone with the link joins and picks a name (the repo's open P0; see roadmap #4).
- Infinite canvas, zoom performance at thousands of shapes, minimap, export (PNG/PDF), images, mobile touch polish.
- Changing what `doc-web` does. Its editor setup moves into a shared package (see call 7) with its behaviour and tests unchanged.
- Horizontal scaling of the sync server (roadmap #2).

## Anti-goals (a failure even if it technically works)

- Any case where two users act at once and one change vanishes with no trace and no way back.
- Screens that disagree after the traffic settles.
- State that exists only in one browser.
- A demo that only works with one tab open.

## Constraints

- **Stack:** Next.js 16 App Router, React 19, TypeScript strict, pnpm + Turborepo monorepo (existing). Client components for anything interactive; the dashboard list can be server-rendered but its presence numbers are live.
- **Sync server:** reuse `apps/doc-server` (generic Yjs rooms with persistence, origin allow-list, caps). Do not write a second sync server.
- **One Yjs document per workspace** holds both the document text and the whiteboard, so the two stay consistent and there is one connection per user.
- **Shared contracts** live in `packages/protocol` (zod), including any new awareness fields. The server's strict awareness schema must be extended deliberately, never loosened to "anything".
- **Whiteboard is our own code** (SVG), not tldraw (commercial licence for production use) or Excalidraw (no collaboration backend included).
- **Repo conventions:** UI = pure `View` component + logic in hooks; `data-test-id` on every interactive element; a11y (labels, keyboard operable tools, visible focus, contrast in light and dark); i18n-ready strings; Vitest for units; every bug fixed gets a regression test that fails without the fix.
- **Quality gates** before calling it done: typecheck, lint, format, build, unit/integration tests, Playwright e2e, coverage ≥ 80% on changed logic.

## Conflict rules (these are my calls, for Nikolai to confirm)

The principle: **prevent with presence, resolve with the CRDT, and show the user when something happened.**

| Situation                                                                              | What happens                                                                                                                                                                                                                                                                                                 | Why                                                                                                                                                       |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two people edit **different properties** of one shape (one moves it, one recolours it) | Both apply                                                                                                                                                                                                                                                                                                   | Each shape is a map of properties, merged per property                                                                                                    |
| Two people **drag the same shape** at once                                             | Both see it converge to the same position on every screen. The winner is deterministic, not "who was first". To make this rare, the shape a user is dragging is **soft-locked in presence**: others see an outline with the name and cannot start dragging it until it is released (or the user disconnects) | A CRDT guarantees convergence, not intent; the soft lock supplies intent. The lock is advisory, so a stale or malicious lock cannot block anyone for long |
| One person **deletes** a shape while another is **editing** it                         | Delete wins. The editor sees a notice ("Ann deleted a shape you were editing") with **Restore**, which re-creates it from their local copy                                                                                                                                                                   | Matches Yjs semantics; the restore makes the loss recoverable, which is the anti-goal                                                                     |
| Two people **type in the same text note or document paragraph**                        | Characters merge (text is a Yjs text type)                                                                                                                                                                                                                                                                   | Same as the existing editor                                                                                                                               |
| Two people **draw** at once                                                            | Never conflicts: each stroke is its own shape and is immutable after it is finished                                                                                                                                                                                                                          | Append-only data cannot conflict                                                                                                                          |
| Two people **reorder** shapes (bring to front)                                         | Order is a per-shape number with the shape id as tie-break, so the result is the same everywhere                                                                                                                                                                                                             | Avoids the duplicated-entry problem of a shared ordered list                                                                                              |
| **Undo**                                                                               | Undoes only your own last change, never someone else's                                                                                                                                                                                                                                                       | Yjs `UndoManager` scoped to the local user                                                                                                                |
| A user goes **offline** and edits                                                      | Their changes merge on return; the UI says they are offline and that changes are kept                                                                                                                                                                                                                        | CRDT merge                                                                                                                                                |

"Conflict resolved" notices are shown only where the user would otherwise be surprised: delete-versus-edit and a drag that lost its position to a concurrent drag.

## Dashboard

- Lists workspaces with: name, people online now (live), last changed time.
- "New workspace" creates one by name; the id is a validated slug (the same alphabet as document rooms).
- Live numbers and the workspace list come from the sync server's HTTP API (see "Workspace registry and `/rooms`" below), and refresh without a reload.
- Opening a workspace from the dashboard goes to `/w/[id]`. An id that is not in the registry shows "This workspace does not exist" with a button to create it, so a typo in the URL never silently makes a new empty workspace.
- No charts or analytics; "dashboard" here means an overview of shared spaces.

## Workspace page

- Header: workspace name, connection status, people present (colour + name), a name field.
- Left: the document (Tiptap + Yjs, as in `doc-web`). Right: the whiteboard with a toolbar. The split can be resized or stacked on narrow screens.
- Remote cursors/pointers: in the document as carets with names (existing), on the whiteboard as pointers with names.
- Presence shown for: pointer position, selected shape, shape being dragged (soft lock), current tool.

## Data model (decided, so the plan does not have to guess)

One `Y.Doc` per workspace:

- `doc` — `Y.XmlFragment` for the Tiptap document (existing binding).
- `shapes` — `Y.Map<string, Y.Map>`: shape id → properties (`type`, `x`, `y`, `w`, `h`, `color`, `z`, plus `points` for strokes as an immutable array and `text` as `Y.Text` for notes).
- No shared ordered array of shapes; order comes from `z`.

## Realtime and server changes

- Awareness schema gains `pointer {x, y}`, `selected` (shape id or null), `dragging` (shape id or null), `tool`, all bounded in size; the server's strict schema and caps are extended, not relaxed, and stay covered by the existing spoofing/limits tests.
- `GET /rooms` as above. Everything else in `doc-server` is reused unchanged.
- Rate: pointer/drag awareness updates are throttled client-side (about 30 per second).

## Testing (required)

1. **Unit (Vitest):** the whiteboard model as pure functions over a `Y.Doc`: concurrent move + recolour merge; concurrent same-property edits converge identically on both replicas in any arrival order; delete-versus-edit; text-note merge; per-user undo; idempotent re-apply.
2. **Integration:** two real Yjs clients through a real `doc-server` (existing harness), including `GET /rooms` and the extended awareness schema.
3. **Playwright end-to-end** (`e2e/`, new; runs against built apps with the servers started by the test runner), using **two or three browser contexts** as different users:
   - dashboard lists a created workspace and shows presence changing as users join and leave;
   - a stroke and a shape drawn by one user appear for the other;
   - document text typed by both users at once converges;
   - every conflict rule in the table above, one test each (same-shape drag shows the soft lock and converges; delete-while-editing shows the notice and Restore works; reorder converges; offline edit merges after reconnect; undo affects only the local user);
   - no console errors; basic a11y checks (axe) on dashboard and workspace in light and dark.
4. A CI-style script `pnpm e2e` that builds, starts everything and runs the suite; failures keep traces and screenshots.

## Left to the builder

- Exact visual design, toolbar layout and icons, colour palette (must pass contrast in light and dark).
- Pen smoothing and stroke simplification.
- Hit-testing and resize-handle details.
- How the dashboard's live numbers refresh (polling interval versus a push channel), as long as they update without a reload.
- File layout inside `apps/workspace-web`.

## Open points for Nikolai

- The conflict table above is my proposal; the same-shape drag rule (deterministic winner plus soft lock) is the one most worth confirming.
- Document and whiteboard are in one workspace page and one Yjs document by my choice.

## Decisions made after the builder check (my calls, flagged for Nikolai)

These answer the questions a fresh reader of this document raised. None of them changes what the user sees; each is a call I made and Nikolai can overrule.

1. **Hostile or malformed content in the shared document.** The server does not understand whiteboard content (it relays Yjs updates), and without authentication there is no one to hold accountable, so full server-side schema validation is a non-goal. Instead: (a) the whiteboard **validates every shape it reads** and ignores or clamps malformed ones (unknown `type`, non-finite or huge numbers, oversized `points`) so one bad shape cannot crash or freeze other clients; (b) strokes are capped at 2 000 points and long strokes are split into several shapes, which keeps every update far below the server's 1 MiB frame limit; (c) the server gets a **document size cap** (default 8 MiB of encoded state; a connection whose update would exceed it is closed) and the client shows a clear "this workspace is full" state. Tests: a unit test that feeds malformed shapes to the renderer and one e2e test where a second client writes a hostile shape and the first stays usable.
2. **Same-shape drag, precisely.** The winner is whatever the CRDT converges to (for a plain `x`/`y` value, deterministic by Yjs client id), not the lock holder. The soft lock is **advisory and UI-only**: it stops a second user from _starting_ a drag on a shape that someone is already dragging, which prevents nearly all real conflicts; the CRDT guarantees convergence for the races that remain. A drag that lost shows a notice, derived by comparing the shape's final position with the last position this user wrote. A lock is released on pointer-up, on disconnect, or after 5 s without an update, so a stale lock cannot block anyone. e2e expected end state: both screens show the same final position and the loser sees the notice.
3. **Restore after a delete.** Restore creates a **new shape with a new id**, built from the last copy of that shape the editor had before the delete (a note's text is copied as plain text into a new text object). Yjs does not allow reusing a deleted entry, and a new id avoids any ambiguity with the deleted one.
4. **Workspace registry and `/rooms`.** The registry is a small file in the sync server's data directory (`workspaces.json`: id, name, createdAt), owned by the server that already owns the data directory. The server gains `GET /rooms` (all registered workspaces with `{ id, name, online, updatedAt }`), `GET /rooms/:id` (404 when unknown) and `POST /rooms` (create from a name; the id is a slug validated with the shared `roomSchema`; duplicate names get a numeric suffix). `updatedAt` is the modification time of the persisted document, so presence-only activity does not change it. Joining a registered workspace needs no other step; a workspace exists as soon as `POST /rooms` returns. All of these use the same origin allow-list as the WebSocket, send CORS headers only for allowed origins, validate and size-limit the body, and count against a small per-address rate limit.
5. **Ports, origins and the e2e harness.** `workspace-web` runs on port 3100 in development and on a free port for e2e. `ALLOWED_ORIGINS` is configured from the environment for both. The Playwright runner starts its **own** `doc-server` programmatically with a temporary data directory and raised per-address limits (all browser contexts share one address), so tests neither depend on nor touch developer data and are not blocked by the caps. The default limits stay as they are and keep their own tests.
6. **Strokes and undo.** A stroke is drawn locally while the pointer is down and **committed as one shape on pointer-up** (so other users see it appear whole; they see the drawer's pointer move live meanwhile). Undoing your own drawing removes that shape, which other users see as a deletion; undo only ever touches changes this user made, so it can never resurrect something someone else deleted or revert someone else's edit.
7. **Shared editor code.** The Tiptap + Yjs editor setup (extensions, caret renderer, peer validation, the connection hook) moves into `packages/collab-editor`, used by both `doc-web` and `workspace-web`, so the portfolio does not show copy-paste. `doc-web`'s behaviour and its existing tests must stay green and unchanged. Identity and colour scheme are the same in both.
8. **Slugs and unknown ids.** Workspace ids use the shared `roomSchema` from `packages/protocol`. An unknown or invalid id gets the "does not exist" page described under Dashboard, with its own e2e case.
