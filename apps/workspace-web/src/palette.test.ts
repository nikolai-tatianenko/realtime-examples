import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { copy } from "./copy";
import { displayColor, GUEST_COLORS, LEGACY_COLORS } from "./palette";

/** WCAG 2 relative luminance of `#rrggbb`. */
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** The board's `--surface` in the light theme and in the dark one, read from the stylesheet the app ships. */
function surfaces(): { light: string; dark: string } {
  const css = readFileSync(join(__dirname, "app", "globals.css"), "utf8");
  const values = [...css.matchAll(/--surface:\s*(#[0-9a-fA-F]{6})/g)].map((m) => m[1]!);
  const dark = css.slice(css.indexOf("prefers-color-scheme: dark")).match(/--surface:\s*(#[0-9a-fA-F]{6})/)?.[1];
  expect(values.length, "both themes define --surface").toBe(2);
  return { light: values[0]!, dark: dark! };
}

describe("colours drawn on the board", () => {
  const { light, dark } = surfaces();
  const all = [
    ...Object.keys(copy.colorNames).map((hex) => [`shape colour ${hex}`, hex] as const),
    ...GUEST_COLORS.map((hex) => [`guest colour ${hex}`, hex] as const),
    ...Object.entries(LEGACY_COLORS).map(([old, hex]) => [`replacement ${hex} for the old ${old}`, hex] as const),
  ];

  it("reads two different surfaces from the stylesheet", () => {
    expect(light).not.toBe(dark);
  });

  it.each(all)("%s reaches 3:1 against the light and the dark board (WCAG 1.4.11)", (_, hex) => {
    expect(contrast(hex, light), `on ${light}`).toBeGreaterThanOrEqual(3);
    expect(contrast(hex, dark), `on ${dark}`).toBeGreaterThanOrEqual(3);
  });
});

describe("displayColor", () => {
  it("draws a shape stored in an old palette colour in its replacement, whatever its case", () => {
    expect(displayColor("#1f2937")).toBe("#6380a7");
    expect(displayColor("#7C3AED")).toBe("#945ff0");
  });

  it("leaves any other colour as it was stored", () => {
    expect(displayColor("#945ff0")).toBe("#945ff0");
    expect(displayColor("#123456")).toBe("#123456");
  });
});
