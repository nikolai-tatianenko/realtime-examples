import { BOARD_LIMITS, FILLS, type Fill, type StrokeWidth } from "@realtime/protocol";
import { copy } from "../copy";
import { FillIcon, StrokeIcon, Tip } from "./Icons";

/** Props for {@link StylePicker}. */
export interface StylePickerProps {
  /** The stroke width shown as pressed, or `null` when no selected shape has a stroke (the group is hidden). */
  strokeWidth: StrokeWidth | null;
  /** The fill shown as pressed, or `null` when no selected shape can be filled (the group is hidden). */
  fill: Fill | null;
  /** Called with the chosen width; the board writes it to every selected shape that has a stroke. */
  onStrokeWidth(width: StrokeWidth): void;
  /** Called with the chosen fill; the board writes it to every selected closed shape. */
  onFill(fill: Fill): void;
}

/** Stroke width and fill as two groups of icon toggle buttons, each named by its `aria-label` and tooltip. */
export function StylePicker({ strokeWidth, fill, onStrokeWidth, onFill }: StylePickerProps) {
  return (
    <>
      {strokeWidth !== null && (
        <div
          role="group"
          aria-label={copy.strokeWidthLabel}
          className="style-picker"
          data-test-id="stroke-width-picker"
        >
          {BOARD_LIMITS.strokeWidths.map((width) => (
            <button
              key={width}
              type="button"
              className="icon-button"
              aria-pressed={width === strokeWidth}
              aria-label={copy.strokeWidthNames[width]}
              data-test-id={`stroke-width-${width}`}
              onClick={() => onStrokeWidth(width)}
            >
              <StrokeIcon width={width} />
              <Tip label={copy.strokeWidthNames[width]} />
            </button>
          ))}
        </div>
      )}
      {fill !== null && (
        <div role="group" aria-label={copy.fillLabel} className="style-picker" data-test-id="fill-picker">
          {FILLS.map((f) => (
            <button
              key={f}
              type="button"
              className="icon-button"
              aria-pressed={f === fill}
              aria-label={copy.fillNames[f]}
              data-test-id={`fill-${f}`}
              onClick={() => onFill(f)}
            >
              <FillIcon solid={f === "solid"} />
              <Tip label={copy.fillNames[f]} />
            </button>
          ))}
        </div>
      )}
    </>
  );
}
