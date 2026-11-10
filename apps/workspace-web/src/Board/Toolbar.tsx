import type { Tool } from "@realtime/protocol";
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { copy } from "../copy";
import {
  ChevronIcon,
  FileIcon,
  RedoIcon,
  ResetViewIcon,
  Tip,
  TOOL_ICONS,
  UndoIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "./Icons";
import { toolShortcut } from "./shortcuts";
import { useDisclosure } from "./useDisclosure";

const TOOLS: Array<{ tool: Tool; label: string }> = [
  { tool: "select", label: copy.toolSelect },
  { tool: "pen", label: copy.toolPen },
  { tool: "rect", label: copy.toolRect },
  { tool: "ellipse", label: copy.toolEllipse },
  { tool: "diamond", label: copy.toolDiamond },
  { tool: "arrow", label: copy.toolArrow },
  { tool: "line", label: copy.toolLine },
  { tool: "text", label: copy.toolText },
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
 * The tools as a radiogroup of icon buttons. Only the active tool is in the tab order; the arrow keys move between
 * tools (wrapping) and choose the one they land on. Each tool's tooltip shows its name and key.
 */
export function Toolbar({ tool, onToolChange }: ToolbarProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (from: number, step: number) => {
    const next = (from + step + TOOLS.length) % TOOLS.length;
    onToolChange(TOOLS[next]!.tool);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={copy.toolsLabel} className="dock-group" data-test-id="board-toolbar">
      {TOOLS.map(({ tool: t, label }, i) => (
        <button
          key={t}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={t === tool}
          aria-label={label}
          aria-keyshortcuts={toolShortcut(t)}
          tabIndex={t === tool ? 0 : -1}
          className="icon-button"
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
          {TOOL_ICONS[t]}
          <Tip label={label} keys={toolShortcut(t)} />
        </button>
      ))}
    </div>
  );
}

/** Props for {@link HistoryControls}. */
export interface HistoryControlsProps {
  /** Whether there is a change of this user's own to undo. */
  canUndo: boolean;
  /** Whether there is an undone change to redo. */
  canRedo: boolean;
  undo(): void;
  redo(): void;
}

/** Undo and Redo as icon buttons, each disabled when there is nothing to do. */
export function HistoryControls({ canUndo, canRedo, undo, redo }: HistoryControlsProps) {
  return (
    <div role="group" aria-label={copy.historyLabel} className="dock-group" data-test-id="history-toolbar">
      <button
        type="button"
        className="icon-button"
        data-test-id="undo"
        aria-label={copy.undo}
        aria-keyshortcuts="Control+Z Meta+Z"
        disabled={!canUndo}
        onClick={undo}
      >
        <UndoIcon />
        <Tip label={copy.undo} keys={copy.undoKeys} />
      </button>
      <button
        type="button"
        className="icon-button"
        data-test-id="redo"
        aria-label={copy.redo}
        aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
        disabled={!canRedo}
        onClick={redo}
      >
        <RedoIcon />
        <Tip label={copy.redo} keys={copy.redoKeys} />
      </button>
    </div>
  );
}

/** Props for {@link ZoomControls}. */
export interface ZoomControlsProps {
  /** The camera zoom (1 is 100%). */
  zoom: number;
  onZoomIn(): void;
  onZoomOut(): void;
  /** Shows the whole initial board again. */
  onReset(): void;
}

/** The zoom percentage with zoom out, zoom in and "Reset view" icon buttons. */
export function ZoomControls({ zoom, onZoomIn, onZoomOut, onReset }: ZoomControlsProps) {
  const percent = Math.round(zoom * 100);
  return (
    <div role="group" aria-label={copy.viewLabel} className="board-float board-zoom" data-test-id="zoom-toolbar">
      <button
        type="button"
        className="icon-button"
        data-test-id="zoom-out"
        aria-label={copy.zoomOut}
        onClick={onZoomOut}
      >
        <ZoomOutIcon />
        <Tip label={copy.zoomOut} />
      </button>
      <span className="zoom-level" role="status" aria-label={copy.zoomLevel(percent)} data-test-id="zoom-level">
        {percent}%
      </span>
      <button type="button" className="icon-button" data-test-id="zoom-in" aria-label={copy.zoomIn} onClick={onZoomIn}>
        <ZoomInIcon />
        <Tip label={copy.zoomIn} />
      </button>
      <button
        type="button"
        className="icon-button"
        data-test-id="reset-view"
        aria-label={copy.resetView}
        onClick={onReset}
      >
        <ResetViewIcon />
        <Tip label={copy.resetView} />
      </button>
    </div>
  );
}

/** What the export and import controls report back, shown under the File button. */
export type FileStatus = { kind: "ok"; text: string } | { kind: "error"; text: string } | null;

export type ExportKind = "svg" | "png" | "json";

/** Props for {@link FileControls}. */
export interface FileControlsProps {
  /** Whether the board has any shape; with none there is nothing to export. */
  hasShapes: boolean;
  /** Called with the chosen format. */
  onExport(kind: ExportKind): void;
  /** Called with the chosen file; the caller reads and validates it. */
  onImport(file: File): void;
  /** The last result, or `null`. */
  status: FileStatus;
}

const EXPORT_LABELS: Record<ExportKind, string> = {
  svg: copy.exportSvg,
  png: copy.exportPng,
  json: copy.exportJson,
};

/**
 * A "File" button that opens a small list: Export SVG, PNG or JSON, and Import JSON. The list is a disclosure, not an
 * ARIA menu: Tab and the arrow keys both move between its items, Escape closes it and puts focus back on the button,
 * and it closes when focus or a press goes anywhere else. The file input and the status line (a polite live region)
 * stay in the page while the list is closed.
 */
export function FileControls({ hasShapes, onExport, onImport, status }: FileControlsProps) {
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const { open, setOpen, close, button, rootProps } = useDisclosure();
  /** Where focus goes when the list opens: the first or the last enabled item, or nowhere (a click opens it). */
  const focusOnOpen = useRef<"first" | "last" | null>(null);

  const items = () => Array.from(list.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);

  useEffect(() => {
    if (!open || !focusOnOpen.current) return;
    const all = items();
    (focusOnOpen.current === "first" ? all[0] : all[all.length - 1])?.focus();
    focusOnOpen.current = null;
  }, [open]);

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLButtonElement | undefined;
    if (e.key === "ArrowDown") next = all[(at + 1) % all.length];
    else if (e.key === "ArrowUp") next = all[(at - 1 + all.length) % all.length];
    else if (e.key === "Home") next = all[0];
    else if (e.key === "End") next = all[all.length - 1];
    else return;
    e.preventDefault();
    next?.focus();
  };

  const choose = (run: () => void) => {
    close(true);
    run();
  };

  return (
    <div
      {...rootProps}
      role="group"
      aria-label={copy.fileLabel}
      className="board-float board-file"
      data-test-id="file-toolbar"
    >
      <button
        ref={button}
        type="button"
        className="menu-button"
        data-test-id="file-menu"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((was) => !was)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            focusOnOpen.current = e.key === "ArrowDown" ? "first" : "last";
            if (open) {
              const all = items();
              (e.key === "ArrowDown" ? all[0] : all[all.length - 1])?.focus();
            } else setOpen(true);
          }
        }}
      >
        <FileIcon />
        <span>{copy.fileMenu}</span>
        <ChevronIcon />
      </button>
      <div ref={list} id={listId} className="file-list" data-test-id="file-list" hidden={!open} onKeyDown={onListKey}>
        {open && (
          <>
            {(["svg", "png", "json"] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                className="file-item"
                data-test-id={`export-${kind}`}
                disabled={!hasShapes}
                onClick={() => choose(() => onExport(kind))}
              >
                {EXPORT_LABELS[kind]}
              </button>
            ))}
            <button
              type="button"
              className="file-item"
              data-test-id="import-json"
              onClick={() => choose(() => input.current?.click())}
            >
              {copy.importJson}
            </button>
          </>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        hidden
        aria-label={copy.importInputLabel}
        data-test-id="import-file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // the same file can be chosen again
          if (file) onImport(file);
        }}
      />
      <span role="status" className="file-status" data-test-id="file-status" data-kind={status?.kind}>
        {status?.text}
      </span>
    </div>
  );
}

/** Props for {@link BoardDock}. */
export interface BoardDockProps {
  /** The tool group. */
  tools: ReactNode;
  /** The undo and redo group, after a divider. */
  history: ReactNode;
}

/** The floating pill at the bottom centre of the board: tools, a divider, then undo and redo. */
export function BoardDock({ tools, history }: BoardDockProps) {
  return (
    <div className="board-float board-dock" data-test-id="board-dock">
      {tools}
      <span className="dock-divider" aria-hidden="true" />
      {history}
    </div>
  );
}
