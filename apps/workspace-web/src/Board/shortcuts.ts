import type { Tool } from "@realtime/protocol";

/** The parts of a keyboard event the shortcut map needs. */
export interface KeyInput {
  key: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}

/** What a key press asks the board to do. */
export type ShortcutAction =
  | { type: "tool"; tool: Tool }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "delete" }
  | { type: "escape" }
  | { type: "duplicate" }
  | { type: "copy" }
  | { type: "paste" }
  /** Select every shape (up to the selection cap). */
  | { type: "selectAll" }
  /** A nudge in world units: 1, or 10 with Shift. */
  | { type: "nudge"; dx: number; dy: number }
  /** Select the next (`1`) or previous (`-1`) shape in z order. */
  | { type: "cycle"; step: 1 | -1 };

/** Tool keys. A key is added with its tool, never before. */
const TOOL_KEYS: Record<string, Tool> = {
  v: "select",
  r: "rect",
  o: "ellipse",
  d: "diamond",
  a: "arrow",
  l: "line",
  p: "pen",
  t: "text",
  n: "note",
};

/** The key that picks `tool`, as shown in its tooltip (an upper-case letter). */
export function toolShortcut(tool: Tool): string {
  return Object.keys(TOOL_KEYS)
    .find((key) => TOOL_KEYS[key] === tool)!
    .toUpperCase();
}

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * The board action for a key press, or `null` when the key means nothing to the board. Pure: it knows nothing about
 * focus. The caller decides where shortcuts apply (never while typing in a field).
 */
export function shortcutFor(e: KeyInput): ShortcutAction | null {
  const mod = e.metaKey || e.ctrlKey;
  const letter = e.key.length === 1 ? e.key.toLowerCase() : "";
  if (mod && !e.altKey) {
    if (letter === "z") return e.shiftKey ? { type: "redo" } : { type: "undo" };
    if (letter === "y" && !e.shiftKey) return { type: "redo" };
    if (letter === "d") return { type: "duplicate" };
    if (letter === "c") return { type: "copy" };
    if (letter === "v") return { type: "paste" };
    if (letter === "a") return { type: "selectAll" };
    return null;
  }
  if (mod || e.altKey) return null;
  if (e.key === "Delete" || e.key === "Backspace") return { type: "delete" };
  if (e.key === "Escape") return { type: "escape" };
  if (e.key === "Tab") return { type: "cycle", step: e.shiftKey ? -1 : 1 };
  const arrow = ARROWS[e.key];
  if (arrow) {
    const step = e.shiftKey ? 10 : 1;
    return { type: "nudge", dx: arrow[0] * step, dy: arrow[1] * step };
  }
  const tool = letter && !e.shiftKey ? TOOL_KEYS[letter] : undefined;
  return tool ? { type: "tool", tool } : null;
}

/**
 * Where Tab or Shift+Tab takes the selection. `handled: false` means the key must keep its normal job (move focus
 * out of the board), so the board is never a keyboard trap: past the last shape (or before the first) the selection is
 * kept, so the shape actions below the board still work, and focus leaves.
 * @param ids Shape ids, bottom to top.
 * @param current The selected id, or `null`.
 */
export function cycleSelection(
  ids: readonly string[],
  current: string | null,
  step: 1 | -1,
): { id: string | null; handled: boolean } {
  const at = current === null ? -1 : ids.indexOf(current);
  if (at === -1) return step === 1 && ids.length > 0 ? { id: ids[0]!, handled: true } : { id: null, handled: false };
  const next = at + step;
  return next < 0 || next >= ids.length ? { id: current, handled: false } : { id: ids[next]!, handled: true };
}
