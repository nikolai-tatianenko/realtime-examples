import type { Shape, Tool } from "@realtime/protocol";
import { copy } from "../copy";
import { useEffect, useRef, useState, type RefObject } from "react";
import { ColorPicker } from "./ColorPicker";
import { screenToWorld, viewBox, type Camera, type SurfaceSize } from "./camera";
import { normalizeRect, type HandleId } from "./geometry";
import { Handles } from "./Handles";
import { shortcutFor } from "./shortcuts";
import { ShapeView } from "./ShapeView";
import { Toolbar, ZoomControls } from "./Toolbar";
import type { CameraActions } from "./useCamera";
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
  /** The local view: which part of the world the surface shows. Never shared. */
  camera: Camera;
  /** The surface size in screen pixels; with the camera it gives the SVG `viewBox`. */
  size: SurfaceSize;
  cameraActions: CameraActions;
  /** The SVG element, shared with the code that measures it. Optional: the view keeps its own when absent. */
  surfaceRef?: RefObject<SVGSVGElement | null>;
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

/** Gap between a shape and another person's selection outline or drag lock outline, in screen pixels. */
const PEER_PAD = 6;
const LOCK_PAD = 10;
/** Gap between an outline and the name above it, in screen pixels. */
const LABEL_GAP = 8;

/** The outline rectangle of a shape, `pad` world units outside it. The caller divides screen pixels by the zoom. */
function outlineBox(s: Pick<Shape, "x" | "y" | "w" | "h">, pad: number) {
  const r = normalizeRect({ x: s.x, y: s.y }, { x: s.x + s.w, y: s.y + s.h });
  return { x: r.x - pad, y: r.y - pad, width: r.w + 2 * pad, height: r.h + 2 * pad };
}

/** Zoom factor of the zoom in and out buttons. */
const ZOOM_STEP = 1.25;

/**
 * The toolbar, the SVG board and the actions for the selected shape. Holds no shared state, only the pan gesture in
 * progress. Every pointer position handed to the handlers is in world coordinates.
 */
export function BoardView(props: BoardViewProps) {
  const { shapes, tool, color, draftStroke, draftShape, pointers, editingNoteId, handlers, selectedId, locks } = props;
  const { camera, size, cameraActions } = props;
  const ownSurface = useRef<SVGSVGElement>(null);
  const surface = props.surfaceRef ?? ownSurface;
  // Pan: Space held (ready) or a middle-button drag (active) moves the camera instead of using the tool.
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [panning, setPanning] = useState(false);
  const pan = useRef<{ x: number; y: number } | null>(null);
  const selected = tool === "select" ? shapes.find((s) => s.id === selectedId) : undefined;
  const locked = shapes.filter((s) => locks[s.id]);
  const status = [
    selected ? copy.selected(copy.shapeNames[selected.type]) : "",
    ...locked.map((s) => copy.lockedBy(locks[s.id]!.name, copy.shapeNames[s.type])),
  ]
    .filter(Boolean)
    .join(". ");

  // React registers wheel listeners as passive, which cannot stop the page from scrolling, so this one is native.
  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const lines = e.deltaMode === 1;
      if (e.ctrlKey || e.metaKey) {
        // Trackpad pinch arrives as ctrl+wheel with small deltas.
        cameraActions.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (lines ? 0.04 : 0.002)));
      } else {
        const k = lines ? 16 : 1;
        cameraActions.panBy(-e.deltaX * k, -e.deltaY * k);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [surface, cameraActions]);

  const onKeyUp = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === " ") setSpaceHeld(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === " " && e.target === surface.current && !e.defaultPrevented) {
      e.preventDefault(); // Space pans; it must not scroll the page
      setSpaceHeld(true);
      return;
    }
    // Typing in a note or any field must never delete or move a shape; keys already used by the toolbar are left alone.
    if (e.defaultPrevented || isEditable(e.target)) return;
    const action = shortcutFor(e);
    if (!action) return;
    // These keys have a job of their own anywhere else (Cmd+Z in the document editor, Cmd+C on selected text, Tab to
    // move focus, arrows on the tool buttons), so they act only when the board surface itself has focus.
    const surfaceOnly = !["tool", "delete", "escape"].includes(action.type);
    if (surfaceOnly && e.target !== surface.current) return;
    if (action.type === "undo" || action.type === "redo") {
      e.preventDefault();
      props.history[action.type]();
      return;
    }
    if (handlers.onAction(action)) {
      e.preventDefault();
      if (action.type === "escape" || action.type === "delete") surface.current?.focus();
    }
  };

  const endPan = () => {
    pan.current = null;
    setPanning(false);
  };

  /** Converts a pointer event to world coordinates using the SVG's rendered box and the camera. */
  const point = (e: React.PointerEvent<SVGSVGElement>) =>
    screenToWorld(camera, e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);

  return (
    <div className="board" data-test-id="board" onKeyDown={onKeyDown} onKeyUp={onKeyUp}>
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
      <ZoomControls
        zoom={camera.zoom}
        onZoomIn={() => cameraActions.zoomBy(ZOOM_STEP)}
        onZoomOut={() => cameraActions.zoomBy(1 / ZOOM_STEP)}
        onReset={cameraActions.reset}
      />
      <svg
        ref={surface}
        tabIndex={0}
        className="board-surface"
        data-test-id="board-surface"
        data-tool={tool}
        data-pan={panning ? "active" : spaceHeld ? "ready" : undefined}
        viewBox={viewBox(camera, size)}
        role="group"
        aria-label={copy.boardName}
        onBlur={() => setSpaceHeld(false)}
        onPointerDown={(e) => {
          if (e.isPrimary && (e.button === 1 || (e.button === 0 && spaceHeld))) {
            e.preventDefault(); // a middle press would otherwise start the browser's autoscroll
            e.currentTarget.setPointerCapture?.(e.pointerId);
            pan.current = { x: e.clientX, y: e.clientY };
            setPanning(true);
            return;
          }
          // Only the primary pointer's main button draws: a right click or a second finger must not start a drag.
          if (!e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const handle = (e.target as Element).closest?.("[data-handle]")?.getAttribute("data-handle");
          handlers.onPointerDown(point(e), (handle as HandleId | null) ?? undefined);
        }}
        onPointerMove={(e) => {
          if (!e.isPrimary) return;
          if (pan.current) {
            cameraActions.panBy(e.clientX - pan.current.x, e.clientY - pan.current.y);
            pan.current = { x: e.clientX, y: e.clientY };
            return;
          }
          handlers.onPointerMove(point(e));
        }}
        onPointerUp={(e) => {
          if (!e.isPrimary) return;
          if (pan.current) return endPan();
          handlers.onPointerUp(point(e));
        }}
        onPointerCancel={() => (pan.current ? endPan() : handlers.onPointerCancel())}
        onLostPointerCapture={() => (pan.current ? endPan() : handlers.onPointerCancel())}
        onPointerLeave={() => !pan.current && handlers.onPointerLeave()}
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
          const box = outlineBox(s, PEER_PAD / camera.zoom);
          return (
            <g key={sel.clientId} className="peer-selection" data-test-id="peer-selection" pointerEvents="none">
              <rect className="peer-selection-halo" {...box} vectorEffect="non-scaling-stroke" />
              <rect
                className="peer-selection-line"
                {...box}
                vectorEffect="non-scaling-stroke"
                stroke={displayColor(sel.color)}
              />
              <text
                transform={`translate(${box.x} ${box.y - LABEL_GAP / camera.zoom}) scale(${1 / camera.zoom})`}
                className="peer-selection-name"
              >
                {sel.name}
              </text>
            </g>
          );
        })}
        {locked.map((s) => {
          const box = outlineBox(s, LOCK_PAD / camera.zoom);
          return (
            <g key={s.id} className="lock-outline" data-test-id="lock-outline" pointerEvents="none">
              <rect {...box} vectorEffect="non-scaling-stroke" />
              <text
                transform={`translate(${box.x} ${box.y - LABEL_GAP / camera.zoom}) scale(${1 / camera.zoom})`}
                className="lock-name"
              >
                {locks[s.id]!.name}
              </text>
            </g>
          );
        })}
        {selected && <Handles shape={selected} zoom={camera.zoom} />}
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
            transform={`translate(${p.x} ${p.y}) scale(${1 / camera.zoom})`}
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
