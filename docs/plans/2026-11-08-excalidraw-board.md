# Excalidraw-class Board Implementation Plan

**Goal:** Turn the fixed 1600×1000 board in `apps/workspace-web` into an infinite, zoomable, multi-select whiteboard with Excalidraw-class tools, keeping every conflict rule of ADR 0002.

**Architecture:** The camera `{x, y, zoom}` is local view state (never in Yjs). Shapes stay in the shared `Y.Map<string, Y.Map>`; every new shape type and every new gesture follows ADR 0002 (per-property writes, immutable strokes, per-shape z, delete wins with Restore, per-user undo). Rendering stays SVG, with off-screen culling; a canvas renderer is out of scope today and is recorded as a decision.

**Tech Stack:** React 19, Next.js 16, Yjs 13.6, zod 4, Vitest, Playwright. Branch `features/nov08` (worktree `../realtime-examples-nov08`), cut from `feat/modern-stack`. Never merge to `main`.

## Global Constraints

- English only in code, tests, copy and docs. Prettier 120 cols, TypeScript strict, ESLint clean.
- No random or time values during render (hydration rule). `data-test-id` on every interactive element. Light and dark themes; colours stay ≥ 4.04:1 on both surfaces.
- Every bug fixed gets a regression test that fails without the fix. Each resolved problem gets a README resolution row; real decisions get an ADR (next number: 0003).
- Existing gates stay green after every task: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`, `pnpm build`, and the e2e suite (`pnpm e2e` as in README).
- Hostile content: any new shape field is validated in `packages/protocol/src/whiteboard.ts` and capped in `BOARD_LIMITS`.

## Out of scope today (state in README as known limits)

Canvas renderer, hand-drawn (rough) style, arrow binding to shapes, groups, image shapes, auth and view-only share links.

## Task 1: Camera, pan and zoom

**Files:** Create `apps/workspace-web/src/Board/camera.ts` + `camera.test.ts`; modify `geometry.ts` (`clientToBoard` takes the camera), `BoardView.tsx`, `BoardArea.tsx`, `Toolbar.tsx`, `useBoard.ts` as needed.

**Interfaces:**

- Produces `type Camera = {x: number; y: number; zoom: number}`; `screenToWorld(camera, rect, clientX, clientY): Point`; `worldToScreen`; `zoomAt(camera, rect, clientX, clientY, factor): Camera` (keeps the point under the cursor fixed, zoom clamped 0.1–8); `panBy(camera, dx, dy): Camera`; `viewBox(camera, rect): string`.

- [ ] Pure functions with tests first: round trip screen↔world at several zooms, `zoomAt` keeps the anchor fixed, clamp at both limits.
- [ ] Wheel pans; Ctrl/Cmd+wheel and trackpad pinch zoom around the cursor; Space+drag and middle-button drag pan; toolbar shows zoom percent, zoom in/out and "Reset view" (`data-test-id` on each).
- [ ] All pointer handling (draw, drag, resize, remote pointers, notices) uses world coordinates; the fixed `BOARD_WIDTH/HEIGHT` is gone except as the initial view.
- [ ] Remote pointers and selection outlines stay correct while the local camera moves (test: two cameras, same shape).
- [ ] Camera is not written to Yjs (test asserts the doc is unchanged by pan/zoom). Persist per workspace in `localStorage` inside try/catch.
- [ ] Commit.

## Task 2: Redo, shortcuts, duplicate, copy and paste, nudge

**Files:** modify `useBoard.ts`, `BoardView.tsx`, `Toolbar.tsx`; create `shortcuts.ts` + `shortcuts.test.ts`.

**Interfaces:** `useBoard` gains `redo()`, `duplicate(ids)`, `copy(ids)`, `paste()`, `nudge(ids, dx, dy)`. Clipboard is in-memory plus `localStorage`-free; pasted shapes get new ids and new `z`.

- [ ] Cmd/Ctrl+Z undo, Shift+Z / Ctrl+Y redo (per user, scoped `UndoManager`, regression test: redo never re-applies someone else's change).
- [ ] Tool keys V, R, O, D (diamond after Task 4), A, L, P, T, N; Delete/Backspace; Esc clears selection and returns to select; arrows nudge 1 (Shift 10), one nudge burst = one undo step.
- [ ] Cmd+D duplicates with offset; Cmd+C / Cmd+V paste at the pointer; shortcuts ignored while typing in a note or text field.
- [ ] Keyboard-only users can now select the next shape with Tab (closes the documented WCAG 2.1.1 limit; update README known limits).
- [ ] Commit.

## Task 3: Multi-select and marquee

**Files:** modify `useSelection.ts`, `useBoard.ts`, `BoardView.tsx`, `Handles.tsx`, `locks.ts` (lock covers a set), awareness schema in `packages/protocol` and `apps/doc-server` (selection becomes `ids: string[]`, capped at 50).

- [ ] Selection is a set. Shift-click toggles; drag on empty space draws a marquee that selects shapes it intersects; Cmd+A selects all.
- [ ] Moving a selection writes `x`/`y` for each shape in one transaction = one undo step; the soft lock covers every moved id (any lock held by someone else refuses the whole drag and names the holder).
- [ ] Group resize is out of scope; handles show only for a single selection. Delete removes all selected in one transaction; Restore notice handles several.
- [ ] Presence shows each person's whole selection as dotted outlines in their colour. Server schema stays strict (reject more than 50 ids, non-string ids).
- [ ] Tests: marquee hit-test, group move is one undo step, lock refusal for a mixed selection, awareness schema rejects hostile selections.
- [ ] Commit.

## Task 4: More shapes: line, diamond, free text

**Files:** `packages/protocol/src/whiteboard.ts` (`SHAPE_TYPES` + `"line" | "diamond" | "text"`, schema keeps `text` for `note` and `text`), `packages/whiteboard/src/board.ts`, `ShapeView.tsx`, `Toolbar.tsx`, `geometry.ts` (hit-test per type: line distance to segment, diamond polygon, text bounds).

- [ ] Line reuses the arrow geometry without the head; diamond is a rect-bounded rhombus; text is a `Y.Text` shape with auto width, edited in place with the same stale-edit protection as notes (reuse the note field logic, do not copy it).
- [ ] Hit-testing becomes shape-aware for ellipse, diamond and line (a click inside the bounding box but outside an ellipse selects what is behind it). Regression test.
- [ ] Stroke width (1, 2, 4) and fill (none or solid at 20 % opacity) as per-property writes; legacy shapes render as before.
- [ ] Hostile-shape tests extended to the new types. Commit.

## Task 5: Export and import

**Files:** create `apps/workspace-web/src/Board/exportBoard.ts` + test; modify `Toolbar.tsx`.

- [ ] Export SVG (serialize the shapes with their own colours on the current theme surface), PNG (render the SVG to canvas at 2×, fit to content bounds with 24 px padding), JSON (`readShapes`).
- [ ] Import JSON through `parseShape` only (hostile files cannot add invalid shapes; cap `maxShapes`). Imported shapes get new ids; one undo step.
- [ ] Tests: SVG contains every visible shape and no script or event attributes from note text (escape test), PNG bounds, import rejects oversized and invalid input. Commit.

## Task 6: Performance

**Files:** `BoardView.tsx`, `ShapeView.tsx`, `useBoard.ts`; create `viewport.ts` + test, `e2e/perf.spec.ts`.

- [ ] Cull shapes outside the viewport (with margin) before rendering; `React.memo` on `ShapeView` with stable props; pointer awareness throttled to about 30 Hz; wheel and drag updates in `requestAnimationFrame`.
- [ ] Load test: seed 2000 shapes through the doc-server, two real browsers; assert the median pan-frame time and that a remote move reaches the other browser under a stated budget. Record the measured numbers in the README (measured, not claimed). If the budget fails, say so in the README and fix or lower the claim.
- [ ] ADR 0003 "SVG with culling, not canvas, for now": numbers, the threshold where canvas becomes worth it, and what changes (hit-test index) when it does. Commit.

## Task 7: Follow mode

**Files:** awareness schema (`viewport {x, y, zoom}` throttled to 5 Hz, validated), `useSelection.ts` or a new `useFollow.ts`, `Toolbar` presence list.

- [ ] Click a person in the presence list to follow their view; any local pan or zoom stops following. Tests: follow applies remote viewport, local gesture cancels, hostile viewport values ignored. Commit.

## Task 8: E2E, docs, final review

- [ ] Playwright (two real browsers): pan/zoom does not move the other user's view; marquee-select and group-move conflicts show the lock and converge; redo is per user; line and diamond appear for the other user; export downloads a file; follow mode.
- [ ] README: new capability table rows, resolution rows for every problem found, known limits (the out-of-scope list), updated counts. ADR 0002 gets a "multi-select" addendum; ADR 0003 from Task 6. Hub gallery gets a refreshed workspace screenshot.
- [ ] Whole-branch review on the most capable model, one fix wave, all gates green, push `features/nov08`.
