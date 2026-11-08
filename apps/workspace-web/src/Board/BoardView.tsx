import type { Shape, Tool } from "@realtime/protocol";
import { copy } from "../copy";
import { useRef } from "react";
import { ColorPicker } from "./ColorPicker";
import { BOARD_HEIGHT, BOARD_WIDTH, clientToBoard, normalizeRect, type HandleId } from "./geometry";
import { Handles } from "./Handles";
import { ShapeView } from "./ShapeView";
import { Toolbar } from "./Toolbar";
import { displayColor } from "../palette";
import type { BoardHandlers, DraftShape, PeerSelection, RemotePointer } from "./useBoard";
import type { Locks } from "./useSelection";

/** Props for {@link BoardView}: plain data and callbacks only. */
export interface BoardViewProps {
  /** Validated shapes, bottom to top. */
  shapes: Shape[];
  tool: Tool;
  /** The local user's colour, used for the stroke being drawn. */
  color: string;
  /** The pen stroke being drawn (flat absolute points), or `null`. */
  draftStroke: number[] | null;
  /** The rectangle, ellipse or arrow being dragged out, or `null`. */
  draftShape: DraftShape | null;
  pointers: RemotePointer[];
  /** Shapes other people have selected: a light outline in their colour, with their name. */
  peerSelections: PeerSelection[];
  /** The note whose text field is open, or `null`. */
  editingNoteId: string | null;
  /** The selected shape's id, or `null`. */
  selectedId: string | null;
  /** Shapes other people are dragging, by shape id: they get an outline with the person's name. */
  locks: Locks;
  handlers: BoardHandlers;
  /** What the shape toolbar does to the selected shape. */
  actions: { setColor(color: string): void; bringToFront(): void; deleteSelected(): void };
  /** Undo and redo of the local user's own changes. */
  history: { canUndo: boolean; canRedo: boolean; undo(): void; redo(): void };
  onToolChange(tool: Tool): void;
  /** `base` is the text the field showed before this edit; the model works the change out from it. */
  onNoteText(id: string, text: string, base: string): void;
  onNoteBlur(): void;
}

const NOTE_MAX = 2000;

const TOOL_NAMES: Record<Tool, string> = {
  select: copy.toolSelect,
  pen: copy.toolPen,
  rect: copy.toolRect,
  ellipse: copy.toolEllipse,
  arrow: copy.toolArrow,
  note: copy.toolNote,
};

/** True for elements where typing must never be taken as a board shortcut. */
function isEditable(target: EventTarget): boolean {
  return (
    target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  );
}

/** The toolbar, the SVG board and the actions for the selected shape. Holds no state. */
export function BoardView(props: BoardViewProps) {
  const { shapes, tool, color, draftStroke, draftShape, pointers, editingNoteId, handlers, selectedId, locks } = props;
  const surface = useRef<SVGSVGElement>(null);
  const selected = tool === "select" ? shapes.find((s) => s.id === selectedId) : undefined;
  const locked = shapes.filter((s) => locks[s.id]);
  const status = [
    selected ? copy.selected(copy.shapeNames[selected.type]) : "",
    ...locked.map((s) => copy.lockedBy(locks[s.id]!.name, copy.shapeNames[s.type])),
  ]
    .filter(Boolean)
    .join(". ");

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Undo/redo only when the board surface itself has focus: the note editor, the document editor (which has its own
    // undo) and any field keep their own Ctrl+Z.
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "z") {
      if (e.target === surface.current && !e.defaultPrevented) {
        e.preventDefault();
        if (e.shiftKey) props.history.redo();
        else props.history.undo();
      }
      return;
    }
    // Typing in a note or any field must never delete or move a shape; keys already used by the toolbar are left alone.
    if (e.defaultPrevented || isEditable(e.target)) return;
    // Arrow keys nudge only from the board itself, so they still operate the tool and swatch buttons.
    if (e.key.startsWith("Arrow") && e.target !== surface.current) return;
    if (handlers.onKey(e.key, e.shiftKey)) {
      e.preventDefault();
      if (e.key === "Escape" || e.key === "Delete" || e.key === "Backspace") surface.current?.focus();
    }
  };

  /** Converts a pointer event to board space using the SVG's rendered box. */
  const point = (e: React.PointerEvent<SVGSVGElement>) =>
    clientToBoard(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);

  return (
    <div className="board" data-test-id="board" onKeyDown={onKeyDown}>
      <Toolbar tool={tool} onToolChange={props.onToolChange} />
      <div role="group" aria-label={copy.historyLabel} className="toolbar" data-test-id="history-toolbar">
        <button
          type="button"
          className="tool"
          data-test-id="undo"
          disabled={!props.history.canUndo}
          onClick={props.history.undo}
        >
          {copy.undo}
        </button>
        <button
          type="button"
          className="tool"
          data-test-id="redo"
          disabled={!props.history.canRedo}
          onClick={props.history.redo}
        >
          {copy.redo}
        </button>
      </div>
      <svg
        ref={surface}
        tabIndex={0}
        className="board-surface"
        data-test-id="board-surface"
        data-tool={tool}
        viewBox={`0 0 ${BOARD_WIDTH} ${BOARD_HEIGHT}`}
        role="group"
        aria-label={copy.boardName}
        onPointerDown={(e) => {
          // Only the primary pointer's main button draws: a right click or a second finger must not start a drag.
          if (!e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const handle = (e.target as Element).closest?.("[data-handle]")?.getAttribute("data-handle");
          handlers.onPointerDown(point(e), (handle as HandleId | null) ?? undefined);
        }}
        onPointerMove={(e) => e.isPrimary && handlers.onPointerMove(point(e))}
        onPointerUp={(e) => e.isPrimary && handlers.onPointerUp(point(e))}
        onPointerCancel={handlers.onPointerCancel}
        onLostPointerCapture={handlers.onPointerCancel}
        onPointerLeave={handlers.onPointerLeave}
      >
        <title>{copy.boardName}</title>
        {shapes.map((shape) => (
          <ShapeView
            key={shape.id}
            shape={shape}
            testId={`shape-${shape.id}`}
            noteEditor={
              shape.type === "note" && shape.id === editingNoteId ? (
                <textarea
                  className="note-input"
                  data-test-id={`note-text-${shape.id}`}
                  aria-label={copy.noteText}
                  maxLength={NOTE_MAX}
                  autoFocus
                  value={shape.text ?? ""}
                  onChange={(e) => props.onNoteText(shape.id, e.target.value, shape.text ?? "")}
                  onBlur={props.onNoteBlur}
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                  onPointerMove={(e) => e.stopPropagation()}
                />
              ) : undefined
            }
          />
        ))}
        {props.peerSelections.map((sel) => {
          const s = locks[sel.shapeId] ? undefined : shapes.find((shape) => shape.id === sel.shapeId);
          if (!s) return null; // gone, or someone is dragging it and the lock outline says so already
          const r = normalizeRect({ x: s.x, y: s.y }, { x: s.x + s.w, y: s.y + s.h });
          return (
            <g key={sel.clientId} className="peer-selection" data-test-id="peer-selection" pointerEvents="none">
              <rect className="peer-selection-halo" x={r.x - 6} y={r.y - 6} width={r.w + 12} height={r.h + 12} />
              <rect
                className="peer-selection-line"
                x={r.x - 6}
                y={r.y - 6}
                width={r.w + 12}
                height={r.h + 12}
                stroke={displayColor(sel.color)}
              />
              <text x={r.x - 6} y={Math.max(30, r.y - 14)} className="peer-selection-name">
                {sel.name}
              </text>
            </g>
          );
        })}
        {locked.map((s) => {
          const r = normalizeRect({ x: s.x, y: s.y }, { x: s.x + s.w, y: s.y + s.h });
          return (
            <g key={s.id} className="lock-outline" data-test-id="lock-outline" pointerEvents="none">
              <rect x={r.x - 10} y={r.y - 10} width={r.w + 20} height={r.h + 20} />
              <text x={r.x - 10} y={Math.max(30, r.y - 18)} className="lock-name">
                {locks[s.id]!.name}
              </text>
            </g>
          );
        })}
        {selected && <Handles shape={selected} />}
        {draftStroke && (
          <ShapeView
            testId="draft-stroke"
            shape={{ type: "pen", x: 0, y: 0, w: 0, h: 0, color, points: draftStroke }}
          />
        )}
        {draftShape && <ShapeView testId="draft-shape" shape={draftShape} />}
        {pointers.map((p) => (
          <g
            key={p.id}
            className="remote-pointer"
            data-test-id={`pointer-${p.id}`}
            transform={`translate(${p.x} ${p.y})`}
          >
            <path d="M0 0 L0 28 L8 21 L14 34 L20 31 L14 19 L25 19 Z" fill={p.color} className="pointer-arrow" />
            <text x={26} y={46} className="pointer-name">
              {copy.pointerLabel(p.name, p.tool ? TOOL_NAMES[p.tool] : null)}
            </text>
          </g>
        ))}
      </svg>
      {/* Below the board, never above it: it appears when a press selects a shape, and anything inserted above would
          move the board under the pointer of the drag that press starts. */}
      {selected && (
        <div role="toolbar" aria-label={copy.shapeActionsLabel} className="toolbar" data-test-id="shape-toolbar">
          <ColorPicker value={selected.color} onChange={props.actions.setColor} />
          <button type="button" className="tool" data-test-id="bring-to-front" onClick={props.actions.bringToFront}>
            {copy.bringToFront}
          </button>
          <button
            type="button"
            className="tool"
            data-test-id="delete-shape"
            onClick={() => {
              props.actions.deleteSelected();
              surface.current?.focus();
            }}
          >
            {copy.deleteShape}
          </button>
        </div>
      )}
      <p className="visually-hidden" role="status" data-test-id="selection-status">
        {status}
      </p>
      <p className="board-count" role="status" data-test-id="board-count">
        {copy.shapeCount(shapes.length)}
      </p>
    </div>
  );
}
