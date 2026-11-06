import type { Tool } from "@realtime/protocol";
import { useRef } from "react";
import { copy } from "../copy";

const TOOLS: Array<{ tool: Tool; label: string }> = [
  { tool: "select", label: copy.toolSelect },
  { tool: "pen", label: copy.toolPen },
  { tool: "rect", label: copy.toolRect },
  { tool: "ellipse", label: copy.toolEllipse },
  { tool: "arrow", label: copy.toolArrow },
  { tool: "note", label: copy.toolNote },
];

/** Props for {@link Toolbar}. */
export interface ToolbarProps {
  /** The active tool. */
  tool: Tool;
  /** Called when a tool is chosen by click or arrow key. */
  onToolChange(tool: Tool): void;
}

/**
 * The tools as a radiogroup. Only the active tool is in the tab order; the arrow keys move between tools (wrapping)
 * and choose the one they land on.
 */
export function Toolbar({ tool, onToolChange }: ToolbarProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (from: number, step: number) => {
    const next = (from + step + TOOLS.length) % TOOLS.length;
    onToolChange(TOOLS[next]!.tool);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={copy.toolsLabel} className="toolbar" data-test-id="board-toolbar">
      {TOOLS.map(({ tool: t, label }, i) => (
        <button
          key={t}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={t === tool}
          tabIndex={t === tool ? 0 : -1}
          className="tool"
          data-test-id={`tool-${t}`}
          onClick={() => onToolChange(t)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowDown") {
              e.preventDefault();
              move(i, 1);
            } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
              e.preventDefault();
              move(i, -1);
            }
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
