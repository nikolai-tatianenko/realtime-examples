# Architecture decision records

One short file per decision that is expensive to reverse. Format: context, decision, alternatives, consequences, how it is proven.

| #                                                | Decision                                                                                | Status   |
| ------------------------------------------------ | --------------------------------------------------------------------------------------- | -------- |
| [0001](0001-crdt-for-documents-lww-for-cells.md) | CRDT (Yjs) for documents, last-write-wins for table cells                               | Accepted |
| [0002](0002-board-conflict-rules.md)             | Whiteboard conflicts: prevent with presence, resolve with the CRDT, tell the user       | Accepted |
| [0003](0003-svg-with-culling-not-canvas.md)      | Draw the board in SVG with off-screen culling, not on a canvas                          | Accepted |
| [0004](0004-board-export-and-import.md)          | Board export (SVG, PNG, JSON) without `foreignObject`; import only through `parseShape` | Accepted |
| [0005](0005-minimum-release-age.md)              | Install only dependency versions at least a week old (pnpm `minimumReleaseAge`)         | Accepted |
