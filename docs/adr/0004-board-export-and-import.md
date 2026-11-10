# 0004. Board export and import

Status: Accepted (2026-11-09)

## Context

People want a board out of the workspace as an image or a file, and back in. Both directions cross a trust boundary: an export is opened by other programs (a browser, an image viewer, a document), and an import file is written by anyone. Note and free text are typed by every peer, so they are hostile input.

## Decision

- **SVG is built as a string from validated numbers, `#rrggbb` colours and escaped text.** No `foreignObject` and no HTML: notes and free text are SVG `<text>`/`<tspan>` with every character escaped (`&`, `<`, `>`, quotes become numeric references) and every code point XML 1.0 cannot hold dropped first (C0 controls other than tab, newline and carriage return, U+FFFE, U+FFFF, lone surrogates), so one peer's note cannot make the file ill-formed or the PNG fail to decode. Note lines wrap by code point, never inside a surrogate pair. Nothing but those values is ever written into an attribute, so no script or event attribute can come from shape text. A colour that is not `#rrggbb` falls back to a fixed one.
- **PNG is the same SVG drawn on a canvas at 2x**, fitted to the content with 24 px padding, scaled down so the longest side is at most 8192 px. Because the SVG has no `foreignObject` or external reference, the canvas is never tainted.
- **JSON is `{ format, version, shapes }`**, bottom to top, without ids.
- **Import goes through `parseShape` only.** A file over `maxDocBytes` or with more than `maxShapes` entries is refused before any shape is read; an invalid entry is skipped and counted; unknown fields are dropped (zod strips them); coordinates are clamped like any other shape. The board adds the survivors with `pasteShapes`, so ids and z are new, the board never passes `maxShapes`, and the whole import is one transaction, so one undo step. The undo manager is told to stop merging before and after, so the import never fuses with a neighbouring edit.
- **An import must fit what the sync server accepts, or nothing is written.** The doc-server closes a connection whose frame is over 1 MiB (`BOARD_LIMITS.maxFrameBytes`, its `maxPayload`) or whose update would take the document past `maxDocBytes`. Applied anyway, the import would exist only on the importer's replica. So `pasteFits` first runs the paste on a copy of the document under the same client id, which gives the exact size of the one update it would send, and the import is refused whole when the update (plus a 16-byte frame header) or the resulting document is over the cap.

## Alternatives

- **`foreignObject` with the board's own CSS** (what the screen uses): exact look, but HTML from shape text becomes a surface for markup injection, and a canvas drawn from it is tainted in some browsers.
- **A library (html-to-image, canvg):** a dependency to audit for what is about 150 lines here.
- **Import by writing the file's shapes into the document directly:** skips `parseShape`, so one hostile file could add shapes no client would have accepted.

- **Import what fits, or split a large import across several transactions:** each part would be its own undo step, so one Undo would no longer remove the import, and a partial import near the document cap leaves the board in a state no file describes. Refusing whole keeps "one import, one undo step".

## Consequences

- Exported text is a close approximation of the screen, not identical: notes wrap by an average character width, and fonts depend on the viewer.
- An import appears at the positions saved in the file, so importing the same export twice stacks copies on the originals; they are selected, so one drag moves them.
- Import of a board that is already near `maxShapes` adds only what fits and says how many did not.
- An import of more than about a hundred long pen strokes, or onto a board near 8 MiB, is refused with a message, even when the file itself is within the caps. Measuring encodes and copies the whole document once per import, so an import onto a large board takes longer before anything appears.

## How it is proven

`apps/workspace-web/src/Board/exportBoard.test.ts` (escape test parses the SVG back and finds no script, image or event attribute, and the typed text intact; control characters and lone surrogates dropped and the SVG still well-formed; an emoji at a wrap point kept whole; bounds and padding; PNG size cap; import rejects invalid, oversized and too-many), `useBoard.test.tsx` "useBoard importShapes" (including refusals near the document cap and past one frame), `packages/whiteboard/src/board.test.ts` (`measurePaste` is exact and writes nothing; `pasteFits`), `useFileTransfer.test.tsx`, and `e2e/export.spec.ts` (downloads, a hostile file, import in one undo step, seen by a second browser).
