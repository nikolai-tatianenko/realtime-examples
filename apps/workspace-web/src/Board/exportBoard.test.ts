import { BOARD_LIMITS, type Shape } from "@realtime/protocol";
import { describe, expect, it } from "vitest";
import { boardToJson, contentBounds, EXPORT_PADDING, parseBoardJson, pngSize, shapesToSvg } from "./exportBoard";

const base = { x: 0, y: 0, w: 100, h: 50, color: "#4277ee", z: 1 };
const shapes: Shape[] = [
  { id: "r", type: "rect", ...base, fill: "solid", strokeWidth: 2 },
  { id: "e", type: "ellipse", ...base, x: 200 },
  { id: "d", type: "diamond", ...base, x: 400 },
  { id: "a", type: "arrow", ...base, x: 600 },
  { id: "l", type: "line", ...base, x: 800 },
  { id: "p", type: "pen", ...base, points: [0, 0, 10, 10, 20, 0] },
  { id: "n", type: "note", ...base, x: 1000, w: 200, h: 120, text: "hello" },
  { id: "t", type: "text", ...base, x: 1300, text: "free" },
];

describe("shapesToSvg", () => {
  it("draws every visible shape on the given surface colour", () => {
    const svg = shapesToSvg(shapes, "#181c38")!;
    expect(svg).toContain("<svg");
    expect(svg).toContain('fill="#181c38"');
    for (const tag of ["<rect", "<ellipse", "<polygon", "<line", "<polyline", "hello", "free"]) {
      expect(svg).toContain(tag);
    }
    expect(svg.match(/data-shape="/g)).toHaveLength(shapes.length);
  });

  it("returns null for an empty board", () => {
    expect(shapesToSvg([], "#fff")).toBeNull();
  });

  it("cannot get a script or an event attribute out of note or text content", () => {
    const evil = `</text><script>alert(1)</script><img src=x onerror="alert(2)"> & "q" 'q'`;
    const svg = shapesToSvg(
      [
        { id: "n", type: "note", ...base, w: 600, h: 300, text: evil },
        { id: "t", type: "text", ...base, text: evil },
      ],
      "#ffffff",
    )!;
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    expect(doc.querySelectorAll("script, img, foreignObject")).toHaveLength(0);
    for (const el of Array.from(doc.querySelectorAll("*"))) {
      for (const attr of Array.from(el.attributes)) expect(attr.name.toLowerCase().startsWith("on")).toBe(false);
    }
    expect(svg).not.toContain("<script");
    expect(svg).toContain("&#60;script&#62;");
    // The text survives as plain text: parsed back, the free text shape holds exactly what was typed.
    expect(doc.querySelector('text[data-shape="1"]')?.textContent).toBe(evil);
  });

  it("stays well-formed XML when note or text content holds control characters or lone surrogates", () => {
    const hostile = "a\u0001b\u0000c\u001fd￾e\uD800f\uDC00g\th";
    const svg = shapesToSvg(
      [
        { id: "n", type: "note", ...base, w: 600, h: 300, text: hostile },
        { id: "t", type: "text", ...base, text: hostile },
      ],
      "#ffffff",
    )!;
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    expect(doc.querySelector('text[data-shape="1"]')?.textContent).toBe("abcdefg\th");
    expect(() => encodeURIComponent(svg)).not.toThrow(); // what the PNG export does with it
  });

  it("never splits an emoji when a note line wraps", () => {
    // A 200-wide note holds 12 characters a line; the 12th code unit is the first half of the emoji.
    const text = "a".repeat(11) + "😀".repeat(30);
    const svg = shapesToSvg([{ id: "n", type: "note", ...base, w: 200, h: 600, text }], "#ffffff")!;
    expect(() => encodeURIComponent(svg)).not.toThrow();
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    const lines = Array.from(doc.querySelectorAll("tspan"), (t) => t.textContent);
    expect(lines.join("")).toBe(text);
    for (const line of lines) expect(Array.from(line!).length).toBeLessThanOrEqual(12);
  });

  it("falls back to a safe colour for a value that is not #rrggbb", () => {
    const svg = shapesToSvg([{ id: "r", type: "rect", ...base, color: '"/><script>' }], "#ffffff")!;
    expect(svg).not.toContain("<script");
  });

  it("is deterministic", () => {
    expect(shapesToSvg(shapes, "#fff")).toBe(shapesToSvg(shapes, "#fff"));
  });
});

describe("bounds and PNG size", () => {
  it("fits the content with 24 px padding, whichever way a shape was drawn", () => {
    const b = contentBounds([
      { id: "a", type: "line", ...base, x: 100, y: 100, w: -50, h: 20 },
      { id: "b", type: "rect", ...base, x: 200, y: 0, w: 10, h: 10 },
    ])!;
    expect(EXPORT_PADDING).toBe(24);
    expect(b.x).toBeLessThanOrEqual(50 - 24);
    expect(b.y).toBeLessThanOrEqual(0 - 24);
    expect(b.x + b.w).toBeGreaterThanOrEqual(210 + 24);
    expect(b.y + b.h).toBeGreaterThanOrEqual(120 + 24);
    expect(contentBounds([])).toBeNull();
  });

  it("renders at 2x and never past the canvas cap", () => {
    expect(pngSize({ x: 0, y: 0, w: 300, h: 200 })).toEqual({ width: 600, height: 400, scale: 2 });
    const huge = pngSize({ x: 0, y: 0, w: 200_000, h: 100 });
    expect(huge.width).toBeLessThanOrEqual(8192);
    expect(huge.height).toBeGreaterThanOrEqual(1);
  });
});

describe("JSON export and import", () => {
  it("round-trips through parseShape with fresh ids not required", () => {
    const result = parseBoardJson(boardToJson(shapes));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.shapes).toHaveLength(shapes.length);
    expect(result.skipped).toBe(0);
    expect(result.shapes.find((s) => s.type === "pen")?.points).toEqual([0, 0, 10, 10, 20, 0]);
  });

  it("skips invalid shapes and clamps hostile ones, never trusting the file", () => {
    const file = JSON.stringify({
      format: "realtime-board",
      version: 1,
      shapes: [
        { type: "rect", x: 0, y: 0, w: 10, h: 10, color: "red", z: 1 },
        { type: "script", x: 0, y: 0, w: 10, h: 10, color: "#000000", z: 1 },
        { type: "rect", x: 1e12, y: 0, w: 10, h: 10, color: "#000000", z: 1, id: "x", onclick: "alert(1)" },
        "nope",
        null,
      ],
    });
    const result = parseBoardJson(file);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.shapes).toHaveLength(1);
    expect(result.skipped).toBe(4);
    expect(result.shapes[0]!.x).toBe(BOARD_LIMITS.maxCoord);
    expect(result.shapes[0]).not.toHaveProperty("onclick");
  });

  it("rejects text that is not JSON, the wrong shape, or has nothing valid", () => {
    expect(parseBoardJson("{nope").ok).toBe(false);
    expect(parseBoardJson("42").ok).toBe(false);
    expect(parseBoardJson(JSON.stringify({ shapes: "x" })).ok).toBe(false);
    expect(parseBoardJson(JSON.stringify({ shapes: [] })).ok).toBe(false);
    expect(parseBoardJson(JSON.stringify({ shapes: [{ type: "bad" }] })).ok).toBe(false);
  });

  it("rejects a file with more than maxShapes shapes, and one that is too big", () => {
    const many = Array.from({ length: BOARD_LIMITS.maxShapes + 1 }, () => ({
      type: "rect",
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      color: "#000000",
      z: 1,
    }));
    const tooMany = parseBoardJson(JSON.stringify({ shapes: many }));
    expect(tooMany.ok).toBe(false);
    expect(parseBoardJson("x".repeat(BOARD_LIMITS.maxDocBytes + 1)).ok).toBe(false);
  });

  it("accepts a bare array of shapes", () => {
    const result = parseBoardJson(JSON.stringify([{ type: "rect", x: 0, y: 0, w: 5, h: 5, color: "#000000", z: 1 }]));
    expect(result.ok).toBe(true);
  });
});
