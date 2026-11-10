import type { Shape } from "@realtime/protocol";
import { memo } from "react";
import { displayColor } from "../palette";
import { arrowHead, DEFAULT_STROKE_WIDTH, normalizeRect, TEXT_METRICS } from "./geometry";

/** Props for {@link ShapeView}. */
export interface ShapeViewProps {
  /** A shape already validated by `readShapes` (or a local draft). */
  shape: Omit<Shape, "id" | "z"> & { id?: string };
  /** Data attribute value for tests. */
  testId: string;
  /** When set, a note or free text shows this text field instead of plain text. */
  textEditor?: React.ReactNode;
}

/** Opacity of a solid fill: the shape's own colour, faint enough to read what is under and on it. */
export const FILL_OPACITY = 0.2;

/** The arrow head: two short strokes back from the tip, in world units. */
function arrowHeadPoints(shape: Pick<Shape, "x" | "y" | "w" | "h">): string {
  const [left, right] = arrowHead(shape);
  return `${left.x},${left.y} ${shape.x + shape.w},${shape.y + shape.h} ${right.x},${right.y}`;
}

/** Free text style from the same numbers its box is worked out from, so the text always fits its box. */
export const TEXT_STYLE = {
  fontSize: TEXT_METRICS.fontSize,
  lineHeight: `${TEXT_METRICS.lineHeight}px`,
  padding: TEXT_METRICS.pad,
} as const;

/**
 * One board shape as SVG. Pure: the same shape always draws the same, and it is memoised, so while someone drags one
 * shape the others (same object, same props) are not rendered again.
 */
export const ShapeView = memo(function ShapeView({ shape, testId, textEditor }: ShapeViewProps) {
  const stroke = displayColor(shape.color);
  const strokeWidth = shape.strokeWidth ?? DEFAULT_STROKE_WIDTH;
  const common = { "data-test-id": testId, stroke, strokeWidth, fill: "none" } as const;
  // A closed shape with a solid fill: its own colour, faint. Without a fill (or before fills existed) it is hollow.
  const closed =
    shape.fill === "solid" ? { ...common, fill: stroke, fillOpacity: FILL_OPACITY, "data-fill": "solid" } : common;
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
      return <rect {...closed} x={r.x} y={r.y} width={r.w} height={r.h} rx={4} />;
    }
    case "ellipse": {
      const r = normalizeRect({ x: shape.x, y: shape.y }, { x: shape.x + shape.w, y: shape.y + shape.h });
      return <ellipse {...closed} cx={r.x + r.w / 2} cy={r.y + r.h / 2} rx={r.w / 2} ry={r.h / 2} />;
    }
    case "diamond": {
      const r = normalizeRect({ x: shape.x, y: shape.y }, { x: shape.x + shape.w, y: shape.y + shape.h });
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      const points = `${cx},${r.y} ${r.x + r.w},${cy} ${cx},${r.y + r.h} ${r.x},${cy}`;
      return <polygon {...closed} points={points} strokeLinejoin="round" />;
    }
    case "line":
      return (
        <line
          {...common}
          x1={shape.x}
          y1={shape.y}
          x2={shape.x + shape.w}
          y2={shape.y + shape.h}
          strokeLinecap="round"
        />
      );
    case "text":
      return (
        <g data-test-id={testId}>
          <foreignObject x={shape.x} y={shape.y} width={shape.w} height={shape.h}>
            {textEditor ?? (
              <div className="board-text" style={{ ...TEXT_STYLE, color: stroke }}>
                {shape.text}
              </div>
            )}
          </foreignObject>
        </g>
      );
    case "arrow":
      return (
        <g {...common} strokeLinecap="round" strokeLinejoin="round">
          <line x1={shape.x} y1={shape.y} x2={shape.x + shape.w} y2={shape.y + shape.h} />
          <polyline points={arrowHeadPoints(shape)} />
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
            {textEditor ?? <div className="note-text">{shape.text}</div>}
          </foreignObject>
        </g>
      );
    }
  }
});
