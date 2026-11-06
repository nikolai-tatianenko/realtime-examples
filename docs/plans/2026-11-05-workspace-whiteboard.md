# Workspace with a whiteboard: implementation plan

**Goal:** A Next.js dashboard of shared workspaces, each with a live document and a live whiteboard, with conflicts prevented by presence, resolved by merging, and proven by tests that drive several real browsers.

**Architecture:** One Yjs document per workspace (Tiptap document plus a `shapes` map) synced through the existing `doc-server`, extended with a workspace registry and a small HTTP API. A pure `whiteboard` package owns the data model and conflict rules and is tested without a browser; `apps/workspace-web` renders it; a root `e2e/` suite proves it with Playwright.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Yjs, Tiptap, zod, Vitest, Playwright, `@axe-core/playwright`, pnpm + Turborepo.

**Spec:** `docs/specs/2026-11-05-workspace-whiteboard-design.md` (read it first; "Decisions made after the builder check" there overrides earlier sections). One reconciliation: Tiptap's Yjs binding keeps its default fragment name `default`, not `doc`.

## Global Constraints

- Next.js 16 App Router, React 19, TypeScript strict, pnpm + Turborepo (existing). Node 22.
- Reuse `apps/doc-server`; do not write a second sync server. One `Y.Doc` per workspace holds both the document and the whiteboard.
- Whiteboard is our own SVG code. No tldraw, no Excalidraw.
- Shared contracts live in `packages/protocol` (zod). The awareness schema is **extended deliberately, never loosened** to "anything"; the existing spoofing, limits and caps tests must stay green.
- Conflict rules exactly as the spec's table: per-property merge; same-shape drag converges deterministically with an advisory UI-only soft lock released on pointer-up, disconnect, or 5 s without an update; delete wins and shows a notice with **Restore** (new id, from the last local copy); text merges; strokes are immutable shapes committed on pointer-up; order is a per-shape `z` number with the id as tie-break; undo only touches the local user's changes.
- Limits: strokes capped at 2 000 points (longer strokes are split into several shapes); document state capped at 8 MiB encoded (an update that would exceed it is not applied and the connection is closed with 1009); workspace ids use the shared `roomSchema`.
- English only: code, copy, test names, sample data, screenshots. UI = pure `View` component plus logic in hooks; `data-test-id` on every interactive element; a11y (labels, keyboard-operable tools, visible focus, contrast in light and dark); user-facing strings in a copy module for later i18n.
- Every bug fixed gets a regression test that fails without the fix (run it both ways).
- Done = typecheck, lint, format, build, unit/integration tests, Playwright e2e all green, coverage ≥ 80% on changed logic, README + ADR 0002 updated (the README rule: every resolved problem is explained, with what proves it).

## Review Focus

Failure modes the spec implies but no spec section tests; each has its test in the task named.

1. **A peer writes a hostile shape** (NaN, `Infinity`, a million-point stroke, an unknown `type`, a 10 MB note) and the board must neither crash nor freeze for everyone else. Tasks 1, 4, 10.
2. **Two clients add shapes at the same moment and get the same `z`.** Every screen must show the same stacking order. Task 4.
3. **A user vanishes while holding a drag lock** (closed tab, lost network). The lock must expire; nobody stays blocked. Task 4 (`lockedBy`), Task 10.
4. **Undo after someone else deleted or edited the same shape** must neither resurrect it nor revert their edit. Task 4.
5. **A workspace URL with a bad id** (`..%2Fetc`, uppercase, 200 characters) or an unknown one, and **the sync server being down**, must show a clear message and open no socket to a bad room. Task 6.

## File structure

```
packages/protocol/src/whiteboard.ts        shape + board limits, parseShape, workspace schemas
packages/protocol/src/doc.ts               awareness schema extended (pointer, selected, dragging, tool)
packages/whiteboard/                       pure model over Y.Doc (no React, no DOM)
packages/collab-editor/                    Tiptap + Yjs setup extracted from doc-web
apps/doc-server/src/registry.ts            workspaces.json store
apps/doc-server/src/http.ts                GET/POST /rooms handlers, CORS, rate limit
apps/workspace-web/                        Next.js app (port 3100)
  src/Dashboard/*  src/Workspace/*  src/Board/*  src/copy.ts
e2e/                                       Playwright suite + harness
docs/adr/0002-board-conflict-rules.md
```

---

### Task 1: Protocol contracts

**Files:**

- Create: `packages/protocol/src/whiteboard.ts`, `packages/protocol/src/whiteboard.test.ts`
- Modify: `packages/protocol/src/doc.ts` (awareness schema), `packages/protocol/src/index.ts`, `packages/protocol/src/protocol.test.ts`

**Interfaces:**

- Produces (used by Tasks 2, 4, 5, 6):
  - `SHAPE_TYPES = ["pen","rect","ellipse","arrow","note"] as const`; `type ShapeType`
  - `BOARD_LIMITS = { maxPoints: 2000, maxCoord: 100_000, maxShapes: 5000, maxNoteChars: 2000, maxDocBytes: 8 * 1024 * 1024 } as const`
  - `interface Shape { id: string; type: ShapeType; x: number; y: number; w: number; h: number; color: string; z: number; points?: number[]; text?: string }` (`points` is flat `[x1,y1,x2,y2,…]`, pen only; `text`, note only)
  - `parseShape(id: string, raw: unknown): Shape | null`: validates, **clamps** numbers to ±`maxCoord`, truncates `points` to `maxPoints` pairs and `text` to `maxNoteChars`, returns `null` for anything it cannot make safe (unknown type, non-finite numbers, non-hex colour)
  - `workspaceSchema = {id: roomSchema, name: string 1..64, createdAt: ISO string}`, `createWorkspaceInputSchema = {name: string 1..64 trimmed}`, `type Workspace`, `slugifyWorkspaceName(name: string): string` (lowercase, non `[a-z0-9]` runs → `-`, trimmed of `-`, max 48 chars, `"workspace"` when empty)
  - Awareness: `awarenessStateSchema` gains optional `pointer: {x,y} | null` (finite, within ±`maxCoord`), `selected: string | null` (max 64 chars), `dragging: {id: string, at: number} | null`, `tool: ShapeType | "select" | null`; still `.strict()`.
  - `type AwarenessState = z.infer<typeof awarenessStateSchema>` and `type Tool = ShapeType | "select"` (used by Tasks 4, 7, 8).

- [ ] **Step 1: Write failing tests** in `whiteboard.test.ts`: `parseShape` accepts a valid rect; clamps `x: 1e9` to `100_000`; returns `null` for `type: "script"`, `x: NaN`, `x: Infinity`, `color: "red"`; truncates a 5 000-point pen stroke to 2 000 pairs; truncates a 10 000-char note to 2 000. `slugifyWorkspaceName("  Team Plan #1! ")` is `"team-plan-1"`, `""` is `"workspace"`, 200 characters is ≤ 48. Awareness: accepts `{user, pointer:{x:1,y:2}, selected:"a", dragging:{id:"a",at:1}, tool:"pen"}`; rejects `pointer:{x:NaN,y:0}`, `tool:"lasso"`, an unknown key.
- [ ] **Step 2: Run** `pnpm --filter @realtime/protocol test`; expected FAIL (missing exports).
- [ ] **Step 3: Implement** the interfaces above; export from `index.ts`. Keep all existing awareness tests green.
- [ ] **Step 4: Run** the same command; expected PASS, and `pnpm --filter @realtime/doc-server test` still PASS (the spoofing suite uses the schema).
- [ ] **Step 5: Commit** `feat(protocol): whiteboard shape contracts and extended awareness schema`

---

### Task 2: doc-server registry, HTTP API and size cap

**Files:**

- Create: `apps/doc-server/src/registry.ts`, `apps/doc-server/src/http.ts`, `apps/doc-server/src/registry.test.ts`, `apps/doc-server/src/http.test.ts`
- Modify: `apps/doc-server/src/server.ts`, `apps/doc-server/src/server.test.ts`, `apps/doc-server/src/main.ts`, `apps/doc-server/.env.example`

**Interfaces:**

- Consumes: `Workspace`, `createWorkspaceInputSchema`, `slugifyWorkspaceName`, `roomSchema`, `BOARD_LIMITS.maxDocBytes` (Task 1).
- Produces (Tasks 6, 10):
  - `createRegistry(dir: string): { list(): Workspace[]; get(id: string): Workspace | undefined; create(name: string): Workspace }`: file `workspaces.json` written atomically; a duplicate slug gets `-2`, `-3`…
  - HTTP on the existing server: `GET /rooms` → `{ rooms: Array<{ id, name, online: number, updatedAt: string }> }` (`updatedAt` = mtime of the room's `.bin` snapshot, else `createdAt`; presence-only activity does not change it); `GET /rooms/:id` → one room or `404 {error}`; `POST /rooms` body `{name}` → `201` with the room, `400` on invalid body, `413` over 1 KiB, `429` after 10 creations per minute per address. Every response carries `Access-Control-Allow-Origin` and `Vary: Origin` **only** when the request's `Origin` is in `allowedOrigins`; `OPTIONS` answers `204`; requests from other origins get `403`. `/health` stays.
  - `startDocServer` option `limits.maxDocBytes` (default `BOARD_LIMITS.maxDocBytes`); `stats(room)` unchanged.

- [ ] **Step 1: Write failing tests.** `registry.test.ts`: create then list returns it; second `"Team Plan"` becomes `team-plan-2`; survives re-creating the registry on the same dir; a corrupt file reads as empty. `http.test.ts` (real server, port 0): `POST /rooms {name:"Team Plan"}` → 201 `{id:"team-plan"}`; `GET /rooms` lists it with `online: 0`, then `online: 1` while a client is connected to `/team-plan`; `GET /rooms/nope` → 404; `POST` with `{name:""}` → 400; with a 2 KiB body → 413; the 11th create in a minute → 429; a disallowed `Origin` → 403 and no CORS header; an allowed one echoes it; `OPTIONS` → 204; `updatedAt` is unchanged by an awareness-only connection and changes after a document edit is persisted. `server.test.ts`: with `limits.maxDocBytes: 2000` a client sending an update that would exceed it is closed with 1009 and a second client's view does not contain that content; a smaller update still applies.
- [ ] **Step 2: Run** `pnpm --filter @realtime/doc-server test`; expected FAIL.
- [ ] **Step 3: Implement** `registry.ts` and `http.ts` (`handleHttp(req, res, deps)`), wire into the existing `createServer` handler in `server.ts`, and enforce the cap before applying a sync update (spec: an update that would push encoded state past the cap is not applied). Read the body with a hard byte limit; reuse the existing `clientIp`/`normalizeAddress` for the rate limit. `main.ts` passes `ALLOWED_ORIGINS` as before; document `ALLOWED_ORIGINS=http://localhost:5174,http://localhost:3100` in `.env.example`.
- [ ] **Step 4: Run** the suite; expected PASS (all prior doc-server tests included).
- [ ] **Step 5: Commit** `feat(doc-server): workspace registry, /rooms API and document size cap`

---

### Task 3: Extract `packages/collab-editor`

**Files:**

- Create: `packages/collab-editor/{package.json,tsconfig.json,src/index.ts}`; move `useCollabDoc.ts`, `caret.ts` and their tests from `apps/doc-web/src/Doc/`
- Modify: `apps/doc-web/src/Doc/Doc.tsx`, `apps/doc-web/package.json`, imports in doc-web tests

**Interfaces:**

- Produces (Tasks 5, 6): `useCollabDoc(url: string, room: string): { session: {doc: Y.Doc; provider: WebsocketProvider} | null; status: "connecting"|"connected"|"disconnected"; peers: DocPeer[] }`, `renderCaret(user): HTMLElement`, `editorExtensions(session, me: DocPeer): Extensions` (StarterKit with `undoRedo: false`, Collaboration on fragment `default`, CollaborationCaret with `renderCaret`). Behaviour identical to today.

- [ ] **Step 1: Safety net first:** run `pnpm --filter @realtime/doc-web test`; expected PASS (17 tests). These tests must pass unchanged in count after the move.
- [ ] **Step 2: Move** the files and tests, add `editorExtensions`, re-export from `src/index.ts`, switch `doc-web` to import from `@realtime/collab-editor`. Moved tests keep their names.
- [ ] **Step 3: Run** `pnpm --filter @realtime/collab-editor test && pnpm --filter @realtime/doc-web test && pnpm typecheck`; expected PASS; total test count not lower than before.
- [ ] **Step 4: Commit** `refactor: extract the Tiptap + Yjs editor setup into a shared package`

---

### Task 4: `packages/whiteboard`, the conflict model

**Files:**

- Create: `packages/whiteboard/{package.json,tsconfig.json,src/index.ts,src/board.ts,src/locks.ts,src/board.test.ts,src/locks.test.ts}`

**Interfaces:**

- Consumes: `Shape`, `parseShape`, `BOARD_LIMITS`, `awarenessStateSchema` types (Task 1).
- Produces (Tasks 7–9, 10):
  - `createBoard(doc: Y.Doc): Board` where `Board = { doc: Y.Doc; shapes: Y.Map<Y.Map<unknown>>; undo: Y.UndoManager; origin: object }`; writes use `origin` so `undo` tracks only the local user.
  - `addShape(board, shape: Omit<Shape,"id"|"z">): string` (z = max z + 1); `updateShape(board, id, patch: Partial<Pick<Shape,"x"|"y"|"w"|"h"|"color">>): boolean` (false when the shape is gone); `setNoteText(board, id, text): boolean`; `deleteShape(board, id): Shape | null` (returns the copy for Restore); `restoreShape(board, copy: Shape): string` (**new id**, z = max + 1); `bringToFront(board, id): boolean`.
  - `readShapes(board): Shape[]` (each through `parseShape`, invalid ones skipped, sorted by `z` then `id`); `splitStroke(points: number[]): number[][]` (chunks of ≤ `maxPoints` pairs, each chunk starting at the previous chunk's last point).
  - `observeShapes(board, cb: (c: {added: string[]; updated: string[]; deleted: string[]; local: boolean}) => void): () => void`.
  - `lockedBy(states: Map<number, AwarenessState>, shapeId: string, selfClientId: number, now: number, ttlMs = 5000): {clientId: number; name: string} | null`: another client whose `dragging.id === shapeId` and `now - dragging.at <= ttlMs`.

- [ ] **Step 1: Write failing tests** in `board.test.ts` (two `Y.Doc` replicas synced by exchanging updates, as in `apps/doc-server/src/conflict.test.ts`):
  - `merges a move and a recolour of the same shape made concurrently` → both applied on both replicas.
  - `converges on one position when two users move the same shape` → `readShapes` equal on both, in either order of update exchange.
  - `delete wins over a concurrent edit` → shape absent on both; `deleteShape` returned a copy with the edited values the deleter had.
  - `restore creates a new shape with a new id` → id differs, same x/y/colour/type, note text copied.
  - `two shapes added at once with the same z keep the same order everywhere` (Review 2) → equal order on both; tie broken by id.
  - `undo only reverts the local user's own change` → A moves, B recolours, A undoes → recolour stays, move reverted.
  - `undo does not resurrect a shape someone else deleted and does not revert their edit` (Review 4).
  - `note text from two users merges` → both strings present, equal on both replicas.
  - `readShapes skips hostile shapes` (Review 1): write `x: NaN`, `type: "x"`, a 1 000 000-number `points`, a 10 MB `text` directly into the map; `readShapes` returns only the valid shapes, clamped, and finishes in under 200 ms.
  - `splitStroke` cuts 4 500 points into 3 chunks of ≤ 2 000 with shared joints; a short stroke stays whole.
  - `observeShapes` reports `local: true` for own writes and `false` for remote.
  - `locks.test.ts`: `lockedBy` returns the holder; null for self; null once `now - at > 5000` (Review 3); null after the holder's awareness entry is removed.
- [ ] **Step 2: Run** `pnpm --filter @realtime/whiteboard test`; expected FAIL.
- [ ] **Step 3: Implement.** Each shape is a `Y.Map` of properties; `text` is a `Y.Text`; strokes' `points` stored once as a plain array and never edited. No shared ordered array.
- [ ] **Step 4: Run** it; expected PASS.
- [ ] **Step 5: Commit** `feat(whiteboard): CRDT board model with conflict rules`

---

### Task 5: `apps/workspace-web` scaffold and dashboard

**Files:**

- Create: `apps/workspace-web/{package.json,tsconfig.json,next.config.ts,vitest.config.ts,.env.example}` (copy the Next 16 setup from `apps/hub`: `agentRules: false`, jsdom Vitest, `data-test-id` configured), `src/app/{layout.tsx,page.tsx,globals.css,icon.svg}`, `src/copy.ts`, `src/api.ts`, `src/Dashboard/{Dashboard.tsx,DashboardView.tsx,useWorkspaces.ts}` + tests

**Interfaces:**

- Consumes: `/rooms` API (Task 2), `Workspace`, `createWorkspaceInputSchema` (Task 1).
- Produces (Task 6): `api.listRooms(): Promise<RoomInfo[]>`, `api.getRoom(id): Promise<RoomInfo | null>`, `api.createRoom(name): Promise<RoomInfo>` where `RoomInfo = {id,name,online,updatedAt}`; base URL from `NEXT_PUBLIC_API_URL` (default `http://127.0.0.1:8090`); `useWorkspaces(): { rooms: RoomInfo[]; error: string | null; create(name): Promise<RoomInfo>; retry(): void }` polling every 3 s. Dev port 3100.

- [ ] **Step 1: Write failing tests** (fetch stubbed): `useWorkspaces` loads rooms, refreshes after 3 s, sets a plain-English `error` when the server is down and clears it on `retry` (Review 5); `DashboardView` lists name, `n people online` (singular for 1, "nobody here" for 0), and a relative "changed …" time, links each row to `/w/<id>`, shows an empty state that invites creating the first workspace, disables Create while the name is blank, shows the error with a Retry button; `Dashboard` creating "Team Plan" calls `createRoom` and then lists it.
- [ ] **Step 2: Run** `pnpm --filter @realtime/workspace-web test`; expected FAIL.
- [ ] **Step 3: Implement** the app shell and dashboard. Visual design is the builder's (design tokens from `apps/hub` may be reused; contrast must pass in light and dark).
- [ ] **Step 4: Run** tests + `pnpm --filter @realtime/workspace-web build`; expected PASS. Start `pnpm dev`, open `http://localhost:3100`, create a workspace, and see it appear with live presence.
- [ ] **Step 5: Commit** `feat(workspace-web): Next.js app with live dashboard of workspaces`

---

### Task 6: Workspace page, document pane and connection state

**Files:**

- Create: `apps/workspace-web/src/app/w/[id]/page.tsx`, `src/Workspace/{Workspace.tsx,WorkspaceView.tsx,useWorkspaceDoc.ts,NotFoundView.tsx}` + tests

**Interfaces:**

- Consumes: `useCollabDoc`, `editorExtensions` (Task 3), `createBoard` (Task 4), `api.getRoom` (Task 5), `roomSchema` (Task 1).
- Produces (Tasks 7–9): `useWorkspaceDoc(id: string): { state: "loading" | "missing" | "ready"; session; board: Board | null; status; peers }`; `WorkspaceView` props include `board`, `session`, `me: DocPeer`, `peers`, `status` and renders a left document pane and a right `<BoardArea />` slot (Task 7). A bad or unknown id renders `NotFoundView`: "This workspace does not exist" with a **Create it** button (calls `createRoom` with a name derived from the id, only when the id passes `roomSchema`).

- [ ] **Step 1: Write failing tests:** an id failing `roomSchema` (`..%2Fetc`, `UPPER`, 200 characters) renders `NotFoundView` and **never constructs a provider** (assert the `y-websocket` mock was not called); a 404 from `getRoom` renders `NotFoundView`; a known id renders the editor and board slot; `status: "disconnected"` shows "Offline. Your changes are kept and will sync."; the page hydrates server HTML without a mismatch (copy the technique from `apps/hub/src/Lab/Lab.test.tsx`; random names such as the guest name and colour are chosen after mount).
- [ ] **Step 2: Run** `pnpm --filter @realtime/workspace-web test`; expected FAIL.
- [ ] **Step 3: Implement** the page, header (workspace name, status, peers, name field) and the document pane via `@realtime/collab-editor`.
- [ ] **Step 4: Run** tests; expected PASS. In the browser, open one workspace in two windows (the hub test lab can do this) and type in both; text converges.
- [ ] **Step 5: Commit** `feat(workspace-web): workspace page with live document and connection state`

---

### Task 7: Whiteboard drawing, tools and rendering

**Files:**

- Create: `apps/workspace-web/src/Board/{BoardArea.tsx,BoardView.tsx,Toolbar.tsx,useBoard.ts,ShapeView.tsx,geometry.ts}` + tests

**Interfaces:**

- Consumes: `Board`, `addShape`, `readShapes`, `observeShapes`, `splitStroke`, `updateShape`, `deleteShape` (Task 4); awareness `pointer`/`tool` (Task 1).
- Produces (Tasks 8–9): `useBoard(board, awareness, me): { shapes: Shape[]; tool: Tool; setTool; draftStroke: number[] | null; pointers: Array<{name,color,x,y}>; handlers: { onPointerDown, onPointerMove, onPointerUp } }`; `BoardView` props are plain data plus callbacks (pure). Pure helpers in `geometry.ts`: `hitTest(shapes: Shape[], x: number, y: number): string | null` (topmost by `z`), `normalizeRect(a, b): {x,y,w,h}`, `clientToBoard(rect: DOMRect, clientX, clientY): {x,y}`.

- [ ] **Step 1: Write failing tests:** `hitTest` returns the topmost shape and `null` on empty space; `normalizeRect` handles any drag direction; dragging a rectangle creates **one** shape on pointer-up (none before); a pen stroke is a local `draftStroke` while the pointer is down and becomes one shape on pointer-up, split when over 2 000 points; a stroke over `maxPoints` produces several shapes; pointer positions go to awareness throttled to ≤ 30 per second (fake timers) and a remote pointer renders with the person's name; tool buttons are a `radiogroup` with labels, keyboard-operable, and the active tool is exposed (`aria-checked`); a note opens an editable text field bound to `setNoteText`; `BoardView` renders every shape type and ignores shapes `readShapes` skipped (feed it one hostile shape through the model, expect no throw).
- [ ] **Step 2: Run** `pnpm --filter @realtime/workspace-web test`; expected FAIL.
- [ ] **Step 3: Implement** pen, rectangle, ellipse, arrow, text note as SVG; remote pointers with names; `BoardArea` wires `useBoard` to `BoardView` inside the workspace page.
- [ ] **Step 4: Run** tests; expected PASS. In two windows draw a stroke and a rectangle; both appear in the other.
- [ ] **Step 5: Commit** `feat(workspace-web): collaborative whiteboard drawing`

---

### Task 8: Selection, move, resize, recolour, delete, order, soft lock

**Files:**

- Create: `apps/workspace-web/src/Board/{useSelection.ts,Handles.tsx,ColorPicker.tsx}` + tests; modify `useBoard.ts`, `BoardView.tsx`

**Interfaces:**

- Consumes: `updateShape`, `deleteShape`, `bringToFront`, `lockedBy` (Task 4); awareness `selected`/`dragging` (Task 1).
- Produces (Task 9): `useSelection(board, awareness): { selectedId: string | null; select(id | null): void; beginDrag(id): boolean; endDrag(): void; lockedByOther(id): {name: string} | null }`. `beginDrag` returns `false` (and does nothing) when `lockedBy` reports another holder.

- [ ] **Step 1: Write failing tests:** clicking selects and publishes `selected` to awareness; dragging moves the shape live (writes `x`/`y` through `updateShape`, throttled) and publishes `dragging: {id, at}`; `endDrag` clears it; `beginDrag` on a shape another user is dragging returns `false` and the shape shows an outline with that person's name (`data-test-id="lock-outline"`); a lock older than 5 s no longer blocks (Review 3); eight resize handles resize with the opposite corner fixed; the colour picker changes only `color`; Delete/Backspace deletes the selected shape and **Escape** deselects; "Bring to front" calls `bringToFront`; all of it works from the keyboard (arrow keys nudge a selected shape by 1, Shift+arrow by 10).
- [ ] **Step 2: Run** tests; expected FAIL.
- [ ] **Step 3: Implement** selection, handles, picker, keyboard handling.
- [ ] **Step 4: Run** tests; expected PASS. In two windows, drag the same shape: the second window sees the outline and cannot start a drag until release.
- [ ] **Step 5: Commit** `feat(workspace-web): select, move, resize, recolour and soft-lock shapes`

---

### Task 9: Notices, Restore and per-user undo

**Files:**

- Create: `apps/workspace-web/src/Board/{useNotices.ts,Notices.tsx}` + tests; modify `useBoard.ts`, `BoardArea.tsx`

**Interfaces:**

- Consumes: `observeShapes`, `deleteShape`, `restoreShape`, `Board.undo` (Task 4); `useSelection` (Task 8).
- Produces: `useNotices(board, localActivity): { notices: Notice[]; dismiss(id): void; restore(id): void }` with `Notice = { id: string; kind: "deleted" | "moved"; message: string; copy?: Shape }`. Rules: a `deleted` notice when a **remote** change deletes a shape this user selected or was dragging within the last 2 s ("Ann deleted a shape you were editing", with **Restore**); a `moved` notice when a drag ends and the shape's final position differs from the last position this user wrote ("Ben moved that shape at the same time; the board kept their position"). Undo/redo buttons and Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z drive `board.undo`.

- [ ] **Step 1: Write failing tests:** a remote delete of the selected shape produces a `deleted` notice carrying a copy; `restore` creates a new shape with a new id and the notice disappears; a remote delete of a shape this user never touched produces **no** notice; a lost drag produces exactly one `moved` notice; no notice when the positions match; notices are announced to screen readers (`role="status"`) and dismissible; undo reverts only this user's last change (spec rule, using two replicas) and the Undo button is disabled when there is nothing to undo.
- [ ] **Step 2: Run** tests; expected FAIL.
- [ ] **Step 3: Implement** notices, Restore, undo/redo UI.
- [ ] **Step 4: Run** tests; expected PASS.
- [ ] **Step 5: Commit** `feat(workspace-web): conflict notices, Restore and per-user undo`

---

### Task 10: Playwright end-to-end suite

**Files:**

- Create: `playwright.config.ts`, `e2e/support/{stack.ts,users.ts}`, `e2e/{dashboard,document,board,conflicts,a11y}.spec.ts`
- Modify: root `package.json` (`"e2e": "playwright test"`, devDependencies `@playwright/test`, `@axe-core/playwright`), `.gitignore` (`e2e/.output`, `test-results`, `playwright-report`)

**Interfaces:**

- Produces: `startStack(): Promise<{ apiUrl: string; syncUrl: string; webUrl: string; stop(): Promise<void> }>` (global setup: starts `startDocServer` programmatically with a temp data dir, `allowedOrigins` for the web URL, and per-address limits raised well above the test load; builds `workspace-web` once and serves it with `next start` on a free port using `NEXT_PUBLIC_*` pointing at the stack); `openUser(browser: Browser, name: string, workspaceId: string): Promise<{ page: Page; context: BrowserContext }>` (a separate context per user, name set through the UI).

- [ ] **Step 1: Install and prove the harness:** `pnpm add -Dw @playwright/test @axe-core/playwright && pnpm exec playwright install chromium`. Write `dashboard.spec.ts` first (smallest): `a created workspace appears on the dashboard of a second user without a reload`, `presence on the dashboard changes as users join and leave`. Run `pnpm e2e -- dashboard`; expected PASS (this proves the harness before the rest is written).
- [ ] **Step 2: Write the remaining specs, one test per behaviour** (each with two or three users):
  - `document.spec.ts`: `text typed by two users at the same time converges`; `a late joiner sees the existing text`.
  - `board.spec.ts`: `a stroke drawn by one user appears for the other`; `a rectangle, ellipse, arrow and note can be created and edited`; `text typed into the same note by two users at once merges and is equal on both screens`; `an unknown workspace id shows the does-not-exist page and creates nothing`.
  - `conflicts.spec.ts`: `moving and recolouring one shape at once keeps both changes`; `dragging one shape from two windows shows the soft lock and ends on the same position on both screens, and the loser sees the notice`; `deleting a shape someone is editing shows the notice and Restore brings it back with the same look`; `bringing two shapes to front at once gives the same stacking on both screens`; `an edit made offline merges after reconnecting` (use `context.setOffline`); `undo changes only your own work`; `a hostile shape written by one client leaves the other usable` (write NaN, an unknown type and a huge stroke through `page.evaluate` on the Yjs doc exposed for tests in development builds only; assert the other page still draws and no console errors); `a user who closes the tab mid-drag releases the lock for others within 6 seconds` (Review 3).
  - `a11y.spec.ts`: axe scan with no serious or critical violations on the dashboard and the workspace, in light and dark (`page.emulateMedia({colorScheme})`); every tool reachable and operable by keyboard.
  - All specs: fail on any `console.error` (collect via `page.on("console")`), keep trace and screenshot on failure.
- [ ] **Step 3: Run** `pnpm e2e`; expected: all pass, three consecutive runs without a flake. Fix product bugs found by the tests (each with a unit regression test per the global rule), never loosen a spec.
- [ ] **Step 4: Commit** `test(e2e): two- and three-browser Playwright suite for the workspace`

---

### Task 11: Gallery, lab, docs and final gates

**Files:**

- Modify: `apps/hub/src/projects.ts` (workspace → `status: "ready"`, `url: "http://localhost:3100/"`, `shot: "/shots/workspace.png"`, drop `note`), `apps/hub/src/lab.ts` (add a `workspace` lab demo with `hasRooms: false` and scenarios mirroring the conflict table), `README.md`
- Create: `apps/hub/public/shots/workspace.png` (real screenshot, English sample data, no dev badge), `docs/adr/0002-board-conflict-rules.md`; update `docs/adr/README.md`

- [ ] **Step 1: Hub tests first:** `apps/hub/src/lab.test.ts` already asserts the lab covers every ready project and `projects.test.ts` asserts each ready project has an existing screenshot, so flipping the status makes them fail until the lab entry and screenshot exist. Run `pnpm --filter @realtime/hub test`; expected FAIL, then add the lab demo and screenshot; expected PASS.
- [ ] **Step 2: ADR 0002** records the conflict table, the prevention-versus-resolution split, alternatives considered (first-grabber-wins enforced by the server, per-paragraph LWW, tldraw) and how each rule is proven (name the test files).
- [ ] **Step 3: README:** gallery/ports (3100), a Workspace section, **How to test** updated with `pnpm e2e`, a "Workspace and whiteboard" block in "How problems were resolved" (every problem met while building, found how, fixed how, proven by what), remove the roadmap/gap lines this resolves (E2E suite, per-room document cap), update test counts.
- [ ] **Step 4: Full gates:** `pnpm typecheck && pnpm lint && pnpm format:check && pnpm build && pnpm test && pnpm e2e`; expected all PASS; coverage ≥ 80% for `packages/whiteboard`, `packages/protocol` additions, `apps/workspace-web` logic and the new `doc-server` files. Run the English-only scan (`grep -rlP "[\x{0400}-\x{04FF}]"` over source, docs and tests; expected empty).
- [ ] **Step 5: Look at it:** with `pnpm dev` running, open the dashboard, a workspace in the hub test lab, and the gallery; check the console is clean at desktop and phone width.
- [ ] **Step 6: Commit** `feat: workspace with a whiteboard in the gallery, lab and docs`
