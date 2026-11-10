import { HANDLE_IDS, isResizable, normalizeRect, type HandleId } from "./geometry";
import type { Shape } from "@realtime/protocol";

/** Side of a handle square, in screen pixels. */
const HANDLE_SIZE = 16;
/** Gap between the shape and its selection outline, in screen pixels. */
const PAD = 6;

/** Props for {@link Handles}. */
export interface HandlesProps {
  shape: Pick<Shape, "type" | "x" | "y" | "w" | "h">;
  /** The camera zoom: handles and padding are divided by it so they stay the same size on screen. */
  zoom?: number;
  /** False for a member of a multi-selection: the outline only, since a group cannot be resized. */
  resizable?: boolean;
}

/**
 * The selection outline of a shape and, for every type but a pen stroke (immutable) and free text (sized by its text), the eight resize
 * handles (a single selection only: a group gets outlines and no handles). A handle carries `data-handle`; the board reads it from the pointer-down target. Handles are a pointer
 * affordance only, so they are hidden from assistive technology; the keyboard moves, recolours and deletes instead.
 */
export function Handles({ shape, zoom = 1, resizable = true }: HandlesProps) {
  const pad = PAD / zoom;
  const size = HANDLE_SIZE / zoom;
  const r = normalizeRect({ x: shape.x, y: shape.y }, { x: shape.x + shape.w, y: shape.y + shape.h });
  const box = { x: r.x - pad, y: r.y - pad, w: r.w + 2 * pad, h: r.h + 2 * pad };
  const at = (id: HandleId) => ({
    x: id.includes("w") ? box.x : id.includes("e") ? box.x + box.w : box.x + box.w / 2,
    y: id.includes("n") ? box.y : id.includes("s") ? box.y + box.h : box.y + box.h / 2,
  });
  return (
    <g data-test-id="selection" aria-hidden="true">
      <rect className="selection-outline" x={box.x} y={box.y} width={box.w} height={box.h} />
      {resizable &&
        isResizable(shape.type) &&
        HANDLE_IDS.map((id) => {
          const p = at(id);
          return (
            <rect
              key={id}
              className="handle"
              data-handle={id}
              data-test-id={`handle-${id}`}
              x={p.x - size / 2}
              y={p.y - size / 2}
              width={size}
              height={size}
            />
          );
        })}
    </g>
  );
}
