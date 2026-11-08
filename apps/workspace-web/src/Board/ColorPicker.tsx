import { copy } from "../copy";
import { displayColor } from "../palette";

/** The fixed palette; the board schema only accepts `#rrggbb`, and these are the colors a shape can be changed to. */
export const PALETTE = Object.keys(copy.colorNames) as Array<keyof typeof copy.colorNames>;

/** Props for {@link ColorPicker}. */
export interface ColorPickerProps {
  /** The shape's current color; its swatch shows as pressed (a legacy colour presses its replacement). */
  value: string;
  /** Called with the chosen `#rrggbb` color. */
  onChange(color: string): void;
}

/** A row of color swatches as toggle buttons. Each has a text name, so color is never the only cue. */
export function ColorPicker({ value, onChange }: ColorPickerProps) {
  return (
    <div role="group" aria-label={copy.colorLabel} className="color-picker" data-test-id="color-picker">
      {PALETTE.map((color) => (
        <button
          key={color}
          type="button"
          className="swatch"
          style={{ background: color }}
          aria-label={copy.colorNames[color]}
          aria-pressed={displayColor(value).toLowerCase() === color}
          data-test-id={`color-${color.slice(1)}`}
          onClick={() => onChange(color)}
        />
      ))}
    </div>
  );
}
