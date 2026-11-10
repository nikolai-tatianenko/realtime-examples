import type { Tool } from "@realtime/protocol";
import type { ReactNode } from "react";

/** Props for {@link Icon}. */
interface IconProps {
  /** The shapes of the icon, drawn on a 20 x 20 grid with the current text colour. */
  children: ReactNode;
}

/** A 20 x 20 line icon in the current text colour. Decorative: the button around it carries the name. */
function Icon({ children }: IconProps) {
  return (
    <svg
      className="icon"
      viewBox="0 0 20 20"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/** One icon per tool, drawn to match what the tool makes. */
export const TOOL_ICONS: Record<Tool, ReactNode> = {
  select: (
    <Icon>
      <path d="M5 3.5 15.5 9.6l-4.6 1.2-2.3 4.4z" fill="currentColor" />
    </Icon>
  ),
  pen: (
    <Icon>
      <path d="M3.5 16.5c2.5-.3 3.6-2.6 4.6-5.2.9-2.4 2.3-5.4 5.3-6.6 1.4-.6 3 .5 2.6 2-.6 2.4-3.6 3.4-5.6 5.8-1.1 1.3-.4 3 1.6 3h4.5" />
    </Icon>
  ),
  rect: (
    <Icon>
      <rect x="3" y="5" width="14" height="10" rx="1.5" />
    </Icon>
  ),
  ellipse: (
    <Icon>
      <ellipse cx="10" cy="10" rx="7" ry="5.5" />
    </Icon>
  ),
  diamond: (
    <Icon>
      <path d="M10 2.5 17.5 10 10 17.5 2.5 10z" />
    </Icon>
  ),
  arrow: (
    <Icon>
      <path d="M4 16 16 4M9 4h7v7" />
    </Icon>
  ),
  line: (
    <Icon>
      <path d="M4 16 16 4" />
    </Icon>
  ),
  text: (
    <Icon>
      <path d="M4.5 5V3.5h11V5M10 3.5v13M7.5 16.5h5" />
    </Icon>
  ),
  note: (
    <Icon>
      <path d="M3.5 3.5h13v8.5l-4.5 4.5H3.5zM12 16.5V12h4.5" />
    </Icon>
  ),
};

export const UndoIcon = () => (
  <Icon>
    <path d="M7.5 4.5 4 8l3.5 3.5M4 8h8a4 4 0 0 1 0 8H9" />
  </Icon>
);

export const RedoIcon = () => (
  <Icon>
    <path d="M12.5 4.5 16 8l-3.5 3.5M16 8H8a4 4 0 0 0 0 8h3" />
  </Icon>
);

export const ZoomOutIcon = () => (
  <Icon>
    <path d="M5 10h10" />
  </Icon>
);

export const ZoomInIcon = () => (
  <Icon>
    <path d="M5 10h10M10 5v10" />
  </Icon>
);

/** Four corners: show the whole board again. */
export const ResetViewIcon = () => (
  <Icon>
    <path d="M3.5 7.5v-4h4M12.5 3.5h4v4M16.5 12.5v4h-4M7.5 16.5h-4v-4" />
  </Icon>
);

export const FileIcon = () => (
  <Icon>
    <path d="M5 2.5h6.5L15 6v11.5H5zM11.5 2.5V6H15M7.5 10.5h5M7.5 13.5h5" />
  </Icon>
);

/** A small "open" chevron after a menu button's text. */
export const ChevronIcon = () => (
  <Icon>
    <path d="m6.5 8 3.5 3.5L13.5 8" />
  </Icon>
);

/** A stroke-width choice: a line as thick as the width it picks. */
export const StrokeIcon = ({ width }: { width: number }) => (
  <Icon>
    <path d="M3.5 10h13" strokeWidth={width + 0.75} />
  </Icon>
);

/** A fill choice: an empty square for no fill, a filled one for a solid fill. */
export const FillIcon = ({ solid }: { solid: boolean }) => (
  <Icon>
    <rect
      x="4"
      y="4"
      width="12"
      height="12"
      rx="2"
      fill={solid ? "currentColor" : "none"}
      fillOpacity={solid ? 0.45 : 0}
    />
  </Icon>
);

/** Two stacked squares, the front one solid. */
export const BringToFrontIcon = () => (
  <Icon>
    <rect x="3" y="3" width="9" height="9" rx="1.5" strokeDasharray="2 2" />
    <rect x="8" y="8" width="9" height="9" rx="1.5" fill="currentColor" fillOpacity="0.45" />
  </Icon>
);

export const TrashIcon = () => (
  <Icon>
    <path d="M3.5 5.5h13M8 5.5V3.5h4v2M5.5 5.5l.8 11h7.4l.8-11M8.5 8.5v5.5M11.5 8.5v5.5" />
  </Icon>
);

/** Props for {@link Tip}. */
interface TipProps {
  /** The control's name, as its `aria-label` says it. */
  label: string;
  /** The keys that do the same, when there are any. */
  keys?: string;
}

/**
 * The tooltip of an icon button: its name and shortcut, shown by CSS while the button is hovered or has keyboard
 * focus. Hidden from assistive technology, which reads the button's `aria-label` and `aria-keyshortcuts` instead.
 */
export function Tip({ label, keys }: TipProps) {
  return (
    <span className="tip" aria-hidden="true">
      {label}
      {keys && <kbd>{keys}</kbd>}
    </span>
  );
}
