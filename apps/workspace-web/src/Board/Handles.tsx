import { HANDLE_IDS, normalizeRect, type HandleId } from "./geometry";
import type { Shape } from "@realtime/protocol";

/** Side of a handle square, in board units. */
const HANDLE_SIZE = 16;
/** Gap between the shape and its selection outline, in board units. */
const PAD = 6;

/** Props for {@link Handles}. */
export interface HandlesProps {
  shape: Pick<Shape, "type" | "x" | "y" | "w" | "h">;
}

/**
 * The selection outline of a shape and, for every type but a pen stroke (strokes are immutable), the eight resize
 * handles. A handle carries `data-handle`; the board reads it from the pointer-down target. Handles are a pointer
 * affordance only, so they are hidden from assistive technology; the keyboard moves, recolours and deletes instead.
 */
export function Handles({ shape }: HandlesProps) {
  const r = normalizeRect({ x: shape.x, y: shape.y }, { x: shape.x + shape.w, y: shape.y + shape.h });
  const box = { x: r.x - PAD, y: r.y - PAD, w: r.w + 2 * PAD, h: r.h + 2 * PAD };
  const at = (id: HandleId) => ({
    x: id.includes("w") ? box.x : id.includes("e") ? box.x + box.w : box.x + box.w / 2,
    y: id.includes("n") ? box.y : id.includes("s") ? box.y + box.h : box.y + box.h / 2,
  });
  return (
    <g data-test-id="selection" aria-hidden="true">
      <rect className="selection-outline" x={box.x} y={box.y} width={box.w} height={box.h} />
      {shape.type !== "pen" &&
        HANDLE_IDS.map((id) => {
          const p = at(id);
          return (
            <rect
              key={id}
              className="handle"
              data-handle={id}
              data-test-id={`handle-${id}`}
              x={p.x - HANDLE_SIZE / 2}
              y={p.y - HANDLE_SIZE / 2}
              width={HANDLE_SIZE}
              height={HANDLE_SIZE}
            />
          );
        })}
    </g>
  );
}
