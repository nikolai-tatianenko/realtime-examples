import { FILLABLE_TYPES, STROKED_TYPES, type Fill, type Shape, type StrokeWidth, type Tool } from "@realtime/protocol";
import { copy } from "../copy";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { ColorMenu } from "./ColorPicker";
import { createFrameBatch, type FrameBatch } from "./frameBatch";
import { screenToWorld, viewBox, type Camera, type SurfaceSize } from "./camera";
import { DEFAULT_STROKE_WIDTH, normalizeRect, type HandleId, type Rect } from "./geometry";
import { Handles } from "./Handles";
import { BringToFrontIcon, Tip, TrashIcon } from "./Icons";
import { shortcutFor } from "./shortcuts";
import { ShapeView, TEXT_STYLE } from "./ShapeView";
import { StylePicker } from "./StylePicker";
import { BoardDock, HistoryControls, Toolbar, ZoomControls } from "./Toolbar";
import type { CameraActions } from "./useCamera";
import { displayColor } from "../palette";
import type { BoardHandlers, DraftShape, PeerSelection, RemotePointer } from "./useBoard";
import type { Locks } from "./useSelection";
import { cullShapes, visibleRect } from "./viewport";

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
  /** Shapes other people have selected: a dotted outline in their colour around each, with their name once. */
  peerSelections: PeerSelection[];
  /** The note or free text whose text field is open, or `null`. */
  editingNoteId: string | null;
  /** The selected shape ids. Resize handles show only when exactly one is selected. */
  selectedIds: readonly string[];
  /** The marquee being dragged, in world units, or `null`. */
  marquee?: Rect | null;
  /** Who holds a shape of the drag just refused (the whole drag is refused), or `null`. */
  refusedBy?: string | null;
  /** Shapes other people are dragging, by shape id: they get an outline with the person's name. */
  locks: Locks;
  handlers: BoardHandlers;
  /** The local view: which part of the world the surface shows. Never shared. */
  camera: Camera;
  /** The surface size in screen pixels; with the camera it gives the SVG `viewBox`. */
  size: SurfaceSize;
  cameraActions: Omit<CameraActions, "centerOn">;
  /** The SVG element, shared with the code that measures it. Optional: the view keeps its own when absent. */
  surfaceRef?: RefObject<SVGSVGElement | null>;
  /** What the shape toolbar does to the selected shapes (all of them). */
  actions: {
    setColor(color: string): void;
    /** Written to the selected shapes that have a stroke. */
    setStrokeWidth(width: StrokeWidth): void;
    /** Written to the selected closed shapes. */
    setFill(fill: Fill): void;
    bringToFront(): void;
    deleteSelected(): void;
  };
  /** Undo and redo of the local user's own changes. */
  history: { canUndo: boolean; canRedo: boolean; undo(): void; redo(): void };
  onToolChange(tool: Tool): void;
  /**
   * The text of a note or free text changed. `base` is the text the field showed before this edit; the model works
   * the change out from it.
   */
  onNoteText(id: string, text: string, base: string): void;
  onNoteBlur(): void;
  /** Export and import controls (the File menu), floating at the top right of the board. */
  fileControls?: React.ReactNode;
}

const NOTE_MAX = 2000;

const TOOL_NAMES: Record<Tool, string> = {
  select: copy.toolSelect,
  pen: copy.toolPen,
  rect: copy.toolRect,
  ellipse: copy.toolEllipse,
  arrow: copy.toolArrow,
  note: copy.toolNote,
  line: copy.toolLine,
  diamond: copy.toolDiamond,
  text: copy.toolText,
};

/** Props for {@link TextField}. */
interface TextFieldProps {
  shape: Shape;
  onText(id: string, text: string, base: string): void;
  onBlur(): void;
}

/**
 * The in-place text field of a note or free text. One field for both, so both get the same stale-edit protection: each
 * change is sent with the text the field showed (`base`), and pointer events stay in the field instead of reaching the
 * board.
 */
function TextField({ shape, onText, onBlur }: TextFieldProps) {
  const free = shape.type === "text";
  return (
    <textarea
      className={free ? "board-text-input" : "note-input"}
      style={free ? { ...TEXT_STYLE, color: displayColor(shape.color) } : undefined}
      data-test-id={`note-text-${shape.id}`}
      aria-label={free ? copy.freeText : copy.noteText}
      maxLength={NOTE_MAX}
      autoFocus
      spellCheck={!free}
      wrap={free ? "off" : undefined}
      value={shape.text ?? ""}
      onChange={(e) => onText(shape.id, e.target.value, shape.text ?? "")}
      onBlur={onBlur}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
    />
  );
}

/** The value a style group shows as pressed: the first selected shape it applies to, or `null` when none does. */
function styleOf(selection: readonly Shape[]): { strokeWidth: StrokeWidth | null; fill: Fill | null } {
  const stroked = selection.find((s) => STROKED_TYPES.includes(s.type));
  const fillable = selection.find((s) => FILLABLE_TYPES.includes(s.type));
  return {
    strokeWidth: stroked ? (stroked.strokeWidth ?? DEFAULT_STROKE_WIDTH) : null,
    fill: fillable ? (fillable.fill ?? "none") : null,
  };
}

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
 * The SVG board with its floating controls: the tool dock, File menu, zoom and the actions for the selected shape. Holds no shared state, only the pan gesture in
 * progress. Every pointer position handed to the handlers is in world coordinates.
 */
export function BoardView(props: BoardViewProps) {
  const { shapes, tool, color, draftStroke, draftShape, pointers, editingNoteId, handlers, selectedIds, locks } = props;
  const { camera, size, cameraActions } = props;
  const ownSurface = useRef<SVGSVGElement>(null);
  const surface = props.surfaceRef ?? ownSurface;
  // Pan: Space held (ready) or a middle-button drag (active) moves the camera instead of using the tool.
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [panning, setPanning] = useState(false);
  const pan = useRef<{ x: number; y: number } | null>(null);
  // Wheel steps and pointer moves arrive faster than the screen redraws: the first runs at once, the rest are applied
  // together once per animation frame. Events that must see them (press, release, keys, buttons) flush first.
  const frame = useRef<FrameBatch | null>(null);
  frame.current ??= createFrameBatch(undefined, undefined, flushSync);
  const batch = frame.current;
  useEffect(() => () => batch.cancel(), [batch]);
  /** The handlers of the latest render, for moves that run a frame after their event. */
  const latestHandlers = useRef(handlers);
  latestHandlers.current = handlers;
  const chosen = new Set(tool === "select" ? selectedIds : []);
  const selection = shapes.filter((s) => chosen.has(s.id));
  /** The one selected shape: only a single selection has resize handles. */
  const selected = selection.length === 1 ? selection[0] : undefined;
  const locked = shapes.filter((s) => locks[s.id]);
  // Only shapes in or near the view are drawn; the one being typed into (its field must keep focus) and the selection
  // always are. Hit-testing, the count and export still use every shape.
  const drawn = useMemo(
    () =>
      cullShapes(
        shapes,
        visibleRect(camera, size),
        new Set(editingNoteId ? [...selectedIds, editingNoteId] : selectedIds),
      ),
    [shapes, camera, size, editingNoteId, selectedIds],
  );
  const status = [
    selected
      ? copy.selected(copy.shapeNames[selected.type])
      : selection.length > 1
        ? copy.selectedMany(selection.length)
        : "",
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
        const { clientX, clientY } = e;
        const factor = Math.exp(-e.deltaY * (lines ? 0.04 : 0.002));
        batch.run(() => cameraActions.zoomAt(clientX, clientY, factor));
      } else {
        const k = lines ? 16 : 1;
        const dx = -e.deltaX * k;
        const dy = -e.deltaY * k;
        batch.run(() => cameraActions.panBy(dx, dy));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [surface, cameraActions, batch]);

  const onKeyUp = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === " ") setSpaceHeld(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    batch.flush();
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
    batch.flush();
    pan.current = null;
    setPanning(false);
  };

  /** Converts a pointer event to world coordinates using the SVG's rendered box and the camera. */
  const point = (e: React.PointerEvent<SVGSVGElement>) =>
    screenToWorld(camera, e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);

  return (
    <div className="board" data-test-id="board" onKeyDown={onKeyDown} onKeyUp={onKeyUp}>
      {/* Every control floats over the board surface, so nothing moves the board when it appears. In the DOM (and the
          Tab order) the tools, history, file and view controls come before the surface, and the shape actions after it. */}
      <div className="board-stage" data-test-id="board-stage">
        <BoardDock
          tools={<Toolbar tool={tool} onToolChange={props.onToolChange} />}
          history={<HistoryControls {...props.history} />}
        />
        {props.fileControls}
        <ZoomControls
          zoom={camera.zoom}
          onZoomIn={() => {
            batch.flush();
            cameraActions.zoomBy(ZOOM_STEP);
          }}
          onZoomOut={() => {
            batch.flush();
            cameraActions.zoomBy(1 / ZOOM_STEP);
          }}
          onReset={() => {
            batch.flush();
            cameraActions.reset();
          }}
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
            batch.flush();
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
            const at = point(e);
            const h = (handle as HandleId | null) ?? undefined;
            if (e.shiftKey) handlers.onPointerDown(at, h, { shiftKey: true });
            else handlers.onPointerDown(at, h);
          }}
          onPointerMove={(e) => {
            if (!e.isPrimary) return;
            if (pan.current) {
              const dx = e.clientX - pan.current.x;
              const dy = e.clientY - pan.current.y;
              pan.current = { x: e.clientX, y: e.clientY };
              batch.run(() => cameraActions.panBy(dx, dy));
              return;
            }
            // Worked out now (the camera of this event), applied with the handlers of the latest render.
            const at = point(e);
            batch.run(() => latestHandlers.current.onPointerMove(at));
          }}
          onPointerUp={(e) => {
            if (!e.isPrimary) return;
            if (pan.current) return endPan();
            batch.flush();
            handlers.onPointerUp(point(e));
          }}
          onPointerCancel={() => (pan.current ? endPan() : (batch.flush(), handlers.onPointerCancel()))}
          onLostPointerCapture={() => (pan.current ? endPan() : (batch.flush(), handlers.onPointerCancel()))}
          onPointerLeave={() => {
            batch.flush();
            if (!pan.current) handlers.onPointerLeave();
          }}
        >
          <title>{copy.boardName}</title>
          {drawn.map((shape) => (
            <ShapeView
              key={shape.id}
              shape={shape}
              testId={`shape-${shape.id}`}
              textEditor={
                (shape.type === "note" || shape.type === "text") && shape.id === editingNoteId ? (
                  <TextField shape={shape} onText={props.onNoteText} onBlur={props.onNoteBlur} />
                ) : undefined
              }
            />
          ))}
          {props.peerSelections.map((sel) => {
            // Gone shapes, and shapes someone is dragging (the lock outline says so already), get no outline.
            const ids = new Set(sel.shapeIds);
            const visible = shapes.filter((shape) => ids.has(shape.id) && !locks[shape.id]);
            if (visible.length === 0) return null;
            const boxes = visible.map((s) => ({ id: s.id, ...outlineBox(s, PEER_PAD / camera.zoom) }));
            // The name once per person, above the outline that is highest on the board.
            const label = boxes.reduce((top, b) => (b.y < top.y ? b : top));
            return (
              <g
                key={sel.clientId}
                className="peer-selection"
                data-test-id="peer-selection"
                data-count={visible.length}
                pointerEvents="none"
              >
                {boxes.map(({ id, ...box }) => (
                  <g key={id} data-test-id={`peer-selection-${id}`}>
                    <rect className="peer-selection-halo" {...box} vectorEffect="non-scaling-stroke" />
                    <rect
                      className="peer-selection-line"
                      {...box}
                      vectorEffect="non-scaling-stroke"
                      stroke={displayColor(sel.color)}
                    />
                  </g>
                ))}
                <text
                  transform={`translate(${label.x} ${label.y - LABEL_GAP / camera.zoom}) scale(${1 / camera.zoom})`}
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
          {selection.length > 1 &&
            selection.map((s) => <Handles key={s.id} shape={s} zoom={camera.zoom} resizable={false} />)}
          {props.marquee && (
            <rect
              className="marquee"
              data-test-id="marquee"
              x={props.marquee.x}
              y={props.marquee.y}
              width={props.marquee.w}
              height={props.marquee.h}
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          )}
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
        {/* After the surface in the DOM, so the shape actions are one Tab away from the board. */}
        {selection.length > 0 && (
          <div
            role="toolbar"
            aria-label={copy.shapeActionsLabel}
            className="board-float board-shape-actions"
            data-test-id="shape-toolbar"
          >
            <ColorMenu value={selection[0]!.color} onChange={props.actions.setColor} />
            <StylePicker
              {...styleOf(selection)}
              onStrokeWidth={props.actions.setStrokeWidth}
              onFill={props.actions.setFill}
            />
            <button
              type="button"
              className="icon-button"
              data-test-id="bring-to-front"
              aria-label={copy.bringToFront}
              onClick={props.actions.bringToFront}
            >
              <BringToFrontIcon />
              <Tip label={copy.bringToFront} />
            </button>
            <button
              type="button"
              className="icon-button"
              data-test-id="delete-shape"
              aria-label={copy.deleteShape}
              aria-keyshortcuts="Delete Backspace"
              onClick={() => {
                props.actions.deleteSelected();
                surface.current?.focus();
              }}
            >
              <TrashIcon />
              <Tip label={copy.deleteShape} keys="Del" />
            </button>
          </div>
        )}
      </div>
      <p className="visually-hidden" role="status" data-test-id="selection-status">
        {status}
      </p>
      {props.refusedBy && (
        <p className="board-hint" role="status" data-test-id="drag-refused">
          {copy.dragRefused(props.refusedBy)}
        </p>
      )}
      <p className="board-count" role="status" data-test-id="board-count">
        {copy.shapeCount(shapes.length)}
      </p>
    </div>
  );
}
