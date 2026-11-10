import { BOARD_LIMITS, parseShape, type Shape } from "@realtime/protocol";
import { displayColor } from "../palette";
import { arrowHead, DEFAULT_STROKE_WIDTH, normalizeRect, TEXT_METRICS, type Rect } from "./geometry";

/** Space kept around the content in an exported image, in world units. */
export const EXPORT_PADDING = 24;
/** PNGs are drawn at this multiple of the board size. */
export const PNG_SCALE = 2;
/** The longest side of an exported PNG in pixels; browsers refuse canvases much past this. */
export const PNG_MAX_SIDE = 8192;
/** The `format` field of an exported JSON file. */
export const JSON_FORMAT = "realtime-board";

const NOTE_PAPER = "#fff4b8";
const NOTE_INK = "#151a35";
const NOTE_FONT = 26;
const NOTE_LINE = 1.3 * NOTE_FONT;
const NOTE_PAD = 10;
const NOTE_CHAR = 0.55 * NOTE_FONT;
const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * Every code point outside the XML 1.0 `Char` production: C0 controls other than tab, newline and carriage return,
 * U+FFFE and U+FFFF, and lone surrogates (with the `u` flag a lone surrogate is a code point of its own). No escape
 * makes these legal in XML, so they are dropped.
 */
const NOT_XML_CHAR = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

/**
 * Makes text safe for SVG element content and double-quoted attributes: characters XML cannot hold are dropped, then
 * `&`, `<`, `>` and quotes become numeric references. The result is always well-formed and always URI-encodable.
 */
export function escapeXml(s: string): string {
  return s.replace(NOT_XML_CHAR, "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** A finite number as text; anything else (which a validated shape never has) becomes 0. */
const n = (v: number): string => (Number.isFinite(v) ? String(Math.round(v * 100) / 100) : "0");
const colour = (c: string, fallback: string): string => (HEX.test(c) ? c : fallback);

/** The box a shape's drawing covers, in world units. */
function shapeBox(s: Shape): Rect {
  if (s.type === "pen") {
    const p = s.points ?? [];
    let x0 = 0;
    let y0 = 0;
    let x1 = 0;
    let y1 = 0;
    for (let i = 0; i + 1 < p.length; i += 2) {
      x0 = Math.min(x0, p[i]!);
      x1 = Math.max(x1, p[i]!);
      y0 = Math.min(y0, p[i + 1]!);
      y1 = Math.max(y1, p[i + 1]!);
    }
    return { x: s.x + x0, y: s.y + y0, w: x1 - x0, h: y1 - y0 };
  }
  return normalizeRect({ x: s.x, y: s.y }, { x: s.x + s.w, y: s.y + s.h });
}

/** The box that holds every shape plus the export padding, or `null` for an empty board. */
export function contentBounds(shapes: readonly Shape[]): Rect | null {
  if (shapes.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const s of shapes) {
    const b = shapeBox(s);
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  const pad = EXPORT_PADDING;
  return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
}

/** PNG pixel size for a bounds box: 2x, scaled down when the longest side would pass the canvas cap. */
export function pngSize(b: Rect): { width: number; height: number; scale: number } {
  const scale = Math.min(PNG_SCALE, PNG_MAX_SIDE / Math.max(b.w, b.h, 1));
  return { width: Math.max(1, Math.round(b.w * scale)), height: Math.max(1, Math.round(b.h * scale)), scale };
}

/** Breaks one line into pieces of at most `max` code points, so a wrap never splits a surrogate pair (an emoji). */
function chunk(line: string, max: number): string[] {
  const chars = Array.from(line);
  if (chars.length <= max) return [line];
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += max) out.push(chars.slice(i, i + max).join(""));
  return out;
}

const PRESERVE = 'style="white-space:pre" xml:space="preserve"';

/** Lines of text as `<tspan>`s; every character goes through {@link escapeXml}. */
function tspans(lines: string[], x: number, y: number, lineHeight: number): string {
  return lines.map((l, i) => `<tspan x="${n(x)}" y="${n(y + i * lineHeight)}">${escapeXml(l)}</tspan>`).join("");
}

function shapeToSvg(s: Shape, index: number): string {
  const stroke = colour(displayColor(s.color), "#6380a7");
  const sw = s.strokeWidth ?? DEFAULT_STROKE_WIDTH;
  const attrs = `data-shape="${index}" stroke="${stroke}" stroke-width="${sw}" fill="none"`;
  const solid = s.fill === "solid" ? ` fill="${stroke}" fill-opacity="0.2"` : "";
  const closed = solid ? attrs.replace(' fill="none"', "") + solid : attrs;
  const r = normalizeRect({ x: s.x, y: s.y }, { x: s.x + s.w, y: s.y + s.h });
  switch (s.type) {
    case "pen": {
      const p = s.points ?? [];
      const list: string[] = [];
      for (let i = 0; i + 1 < p.length; i += 2) list.push(`${n(p[i]!)},${n(p[i + 1]!)}`);
      return `<polyline ${attrs} transform="translate(${n(s.x)} ${n(s.y)})" points="${list.join(" ")}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    case "rect":
      return `<rect ${closed} x="${n(r.x)}" y="${n(r.y)}" width="${n(r.w)}" height="${n(r.h)}" rx="4"/>`;
    case "ellipse":
      return `<ellipse ${closed} cx="${n(r.x + r.w / 2)}" cy="${n(r.y + r.h / 2)}" rx="${n(r.w / 2)}" ry="${n(r.h / 2)}"/>`;
    case "diamond": {
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      const pts = `${n(cx)},${n(r.y)} ${n(r.x + r.w)},${n(cy)} ${n(cx)},${n(r.y + r.h)} ${n(r.x)},${n(cy)}`;
      return `<polygon ${closed} points="${pts}" stroke-linejoin="round"/>`;
    }
    case "line":
      return `<line ${attrs} x1="${n(s.x)}" y1="${n(s.y)}" x2="${n(s.x + s.w)}" y2="${n(s.y + s.h)}" stroke-linecap="round"/>`;
    case "arrow": {
      const [a, b] = arrowHead(s);
      const head = `${n(a.x)},${n(a.y)} ${n(s.x + s.w)},${n(s.y + s.h)} ${n(b.x)},${n(b.y)}`;
      return `<g ${attrs} stroke-linecap="round" stroke-linejoin="round"><line x1="${n(s.x)}" y1="${n(s.y)}" x2="${n(s.x + s.w)}" y2="${n(s.y + s.h)}"/><polyline points="${head}"/></g>`;
    }
    case "text": {
      const { fontSize, lineHeight, pad } = TEXT_METRICS;
      const lines = (s.text ?? "").split("\n");
      return `<text data-shape="${index}" fill="${stroke}" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="${fontSize}" ${PRESERVE}>${tspans(lines, s.x + pad, s.y + pad + fontSize * 0.85, lineHeight)}</text>`;
    }
    case "note": {
      const perLine = Math.max(1, Math.floor((r.w - 2 * NOTE_PAD) / NOTE_CHAR));
      const fit = Math.max(1, Math.floor((r.h - 2 * NOTE_PAD) / NOTE_LINE));
      const lines = (s.text ?? "")
        .split("\n")
        .flatMap((l) => chunk(l, perLine))
        .slice(0, fit);
      return (
        `<g data-shape="${index}"><rect x="${n(r.x)}" y="${n(r.y)}" width="${n(r.w)}" height="${n(r.h)}" rx="6" fill="${NOTE_PAPER}" stroke="${stroke}" stroke-width="3"/>` +
        `<text fill="${NOTE_INK}" font-family="system-ui, sans-serif" font-size="${NOTE_FONT}" ${PRESERVE}>${tspans(lines, r.x + NOTE_PAD, r.y + NOTE_PAD + NOTE_FONT * 0.85, NOTE_LINE)}</text></g>`
      );
    }
  }
}

/**
 * The shapes as a standalone SVG on a `surface` background, fitted to the content. Shape text is escaped, only numbers
 * and `#rrggbb` colours are written into attributes, and there is no `foreignObject`, so no board content can become
 * markup. Returns `null` for an empty board.
 */
export function shapesToSvg(shapes: readonly Shape[], surface: string): string | null {
  const b = contentBounds(shapes);
  if (!b) return null;
  const ordered = [...shapes].sort((a, c) => a.z - c.z || (a.id < c.id ? -1 : 1));
  const body = ordered.map(shapeToSvg).join("");
  const box = `${n(b.x)} ${n(b.y)} ${n(b.w)} ${n(b.h)}`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(b.w)}" height="${n(b.h)}" viewBox="${box}">` +
    `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" fill="${colour(surface, "#ffffff")}"/>${body}</svg>`
  );
}

/** Draws an SVG string to a PNG at 2x. Browser only: it needs `Image` and a canvas. */
export async function svgToPng(svg: string, bounds: Rect): Promise<Blob> {
  const { width, height } = pngSize(bounds);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(image, 0, 0, width, height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("png failed"))), "image/png"),
  );
}

/** The shapes as a JSON file body (bottom to top, no ids: an import always assigns new ones). */
export function boardToJson(shapes: readonly Shape[]): string {
  const ordered = [...shapes].sort((a, c) => a.z - c.z || (a.id < c.id ? -1 : 1));
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const list = ordered.map(({ id, ...rest }) => rest);
  return JSON.stringify({ format: JSON_FORMAT, version: 1, shapes: list }, null, 2);
}

/** Why an import was refused. */
export type ImportError = "invalid-json" | "not-a-board" | "too-large" | "too-many" | "no-valid-shapes";

export type ImportResult = { ok: true; shapes: Shape[]; skipped: number } | { ok: false; reason: ImportError };

/**
 * Reads an exported file. Every shape goes through `parseShape`, so a hostile file cannot add an invalid one (it is
 * skipped and counted); a file over the size cap or with more than `maxShapes` entries is refused before any shape is
 * looked at. The ids returned are placeholders: the board assigns new ones.
 */
export function parseBoardJson(text: string): ImportResult {
  if (text.length > BOARD_LIMITS.maxDocBytes) return { ok: false, reason: "too-large" };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: "invalid-json" };
  }
  const list = Array.isArray(data) ? data : (data as { shapes?: unknown } | null)?.shapes;
  if (!Array.isArray(list)) return { ok: false, reason: "not-a-board" };
  if (list.length > BOARD_LIMITS.maxShapes) return { ok: false, reason: "too-many" };
  const shapes: Shape[] = [];
  list.forEach((raw, i) => {
    const shape = parseShape(`import-${i}`, raw);
    if (shape) shapes.push(shape);
  });
  if (shapes.length === 0) return { ok: false, reason: "no-valid-shapes" };
  shapes.sort((a, c) => a.z - c.z);
  return { ok: true, shapes, skipped: list.length - shapes.length };
}

/** Saves a blob as a file download. Browser only; the object URL is released right after the click. */
export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
