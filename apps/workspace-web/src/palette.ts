/**
 * Colours a new guest is given at random; their shapes are drawn in it until they pick another. Like the shape palette
 * in `copy.colorNames`, every value is a mid tone that keeps at least 3:1 against both the light and the dark board
 * (WCAG 1.4.11), so one stored `#rrggbb` works in either theme and nothing has to be chosen during render.
 */
export const GUEST_COLORS = ["#bd6805", "#4277ee", "#058f64", "#df3d85", "#945ff0", "#e14545"] as const;

/**
 * The earlier palette and guest colours, which were too dark or too light for one of the two themes, mapped to their
 * replacements. Shapes keep the colour they were stored with; only the colour they are drawn in changes.
 */
export const LEGACY_COLORS: Readonly<Record<string, string>> = {
  "#1f2937": "#6380a7",
  "#dc2626": "#e14545",
  "#ea580c": "#d8510b",
  "#ca8a04": "#a87303",
  "#16a34a": "#149142",
  "#2563eb": "#4277ee",
  "#7c3aed": "#945ff0",
  "#db2777": "#df3d85",
  "#d97706": "#bd6805",
  "#059669": "#058f64",
};

/** The colour a stored shape colour is drawn in: a legacy palette colour becomes its replacement, others stay. */
export function displayColor(hex: string): string {
  return LEGACY_COLORS[hex.toLowerCase()] ?? hex;
}
