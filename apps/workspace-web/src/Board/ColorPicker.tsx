import { useId } from "react";
import { copy } from "../copy";
import { displayColor } from "../palette";
import { Tip } from "./Icons";
import { useDisclosure } from "./useDisclosure";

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

/**
 * A button showing the shape's colour that opens the palette below it, so the shape actions stay one short line. The
 * palette stays open while colours are tried; Escape (focus back on the button), Tab past it or a press elsewhere
 * closes it.
 */
export function ColorMenu({ value, onChange }: ColorPickerProps) {
  const { open, setOpen, button, rootProps } = useDisclosure();
  const id = useId();
  return (
    <div {...rootProps} className="color-menu">
      <button
        ref={button}
        type="button"
        className="icon-button"
        data-test-id="color-menu"
        aria-label={copy.colorLabel}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((was) => !was)}
      >
        <span className="color-dot" style={{ background: displayColor(value) }} aria-hidden="true" />
        <Tip label={copy.colorLabel} />
      </button>
      <div id={id} className="color-popover" data-test-id="color-popover" hidden={!open}>
        {open && <ColorPicker value={value} onChange={onChange} />}
      </div>
    </div>
  );
}
