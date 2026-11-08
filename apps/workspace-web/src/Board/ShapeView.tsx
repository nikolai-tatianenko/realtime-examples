import type { Shape } from "@realtime/protocol";
import { memo } from "react";
import { displayColor } from "../palette";
import { normalizeRect } from "./geometry";

/** Props for {@link ShapeView}. */
export interface ShapeViewProps {
  /** A shape already validated by `readShapes` (or a local draft). */
  shape: Omit<Shape, "id" | "z"> & { id?: string };
  /** Data attribute value for tests. */
  testId: string;
  /** When set, the note shows this text field instead of plain text. */
  noteEditor?: React.ReactNode;
}

const STROKE_WIDTH = 4;

/** The arrow head: two short strokes back from the tip, in board units. */
function arrowHead(shape: Pick<Shape, "x" | "y" | "w" | "h">): string {
  const tipX = shape.x + shape.w;
  const tipY = shape.y + shape.h;
  const angle = Math.atan2(shape.h, shape.w);
  const size = Math.min(28, Math.hypot(shape.w, shape.h) / 2);
  const left = [tipX - size * Math.cos(angle - Math.PI / 6), tipY - size * Math.sin(angle - Math.PI / 6)];
  const right = [tipX - size * Math.cos(angle + Math.PI / 6), tipY - size * Math.sin(angle + Math.PI / 6)];
  return `${left[0]},${left[1]} ${tipX},${tipY} ${right[0]},${right[1]}`;
}

/**
 * One board shape as SVG. Pure: the same shape always draws the same, and it is memoised, so while someone drags one
 * shape the others (same object, same props) are not rendered again.
 */
export const ShapeView = memo(function ShapeView({ shape, testId, noteEditor }: ShapeViewProps) {
  const stroke = displayColor(shape.color);
  const common = { "data-test-id": testId, stroke, strokeWidth: STROKE_WIDTH, fill: "none" } as const;
  switch (shape.type) {
    case "pen": {
      const pts = shape.points ?? [];
      const list: string[] = [];
      for (let i = 0; i + 1 < pts.length; i += 2) list.push(`${pts[i]},${pts[i + 1]}`);
      return (
        <polyline
          {...common}
          transform={`translate(${shape.x} ${shape.y})`}
          points={list.join(" ")}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    }
    case "rect": {
      const r = normalizeRect({ x: shape.x, y: shape.y }, { x: shape.x + shape.w, y: shape.y + shape.h });
      return <rect {...common} x={r.x} y={r.y} width={r.w} height={r.h} rx={4} />;
    }
    case "ellipse": {
      const r = normalizeRect({ x: shape.x, y: shape.y }, { x: shape.x + shape.w, y: shape.y + shape.h });
      return <ellipse {...common} cx={r.x + r.w / 2} cy={r.y + r.h / 2} rx={r.w / 2} ry={r.h / 2} />;
    }
    case "arrow":
      return (
        <g {...common} strokeLinecap="round" strokeLinejoin="round">
          <line x1={shape.x} y1={shape.y} x2={shape.x + shape.w} y2={shape.y + shape.h} />
          <polyline points={arrowHead(shape)} />
        </g>
      );
    case "note": {
      const r = normalizeRect({ x: shape.x, y: shape.y }, { x: shape.x + shape.w, y: shape.y + shape.h });
      return (
        <g data-test-id={testId}>
          <rect
            className="note-paper"
            x={r.x}
            y={r.y}
            width={r.w}
            height={r.h}
            rx={6}
            stroke={stroke}
            strokeWidth={3}
          />
          <foreignObject x={r.x} y={r.y} width={r.w} height={r.h}>
            {noteEditor ?? <div className="note-text">{shape.text}</div>}
          </foreignObject>
        </g>
      );
    }
  }
});
