import { useCallback, useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";

/**
 * Open and close logic for a button that shows a small popover (the File menu, the colour palette). The popover closes
 * on Escape (focus goes back to the button), when focus leaves the whole control (Tab past the end), and on a press
 * anywhere outside it. Escape is marked as handled, so the board's own Escape (clear the selection) does not run too.
 */
export function useDisclosure() {
  const [open, setOpen] = useState(false);
  /** The element around the button and the popover. */
  const root = useRef<HTMLDivElement>(null);
  /** The button that opens the popover; focus returns to it on Escape. */
  const button = useRef<HTMLButtonElement>(null);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPress = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPress);
    return () => document.removeEventListener("pointerdown", onPress);
  }, [open]);

  /** Spread on the root element. */
  const rootProps = {
    ref: root,
    onBlur: (e: FocusEvent<HTMLDivElement>) => {
      if (open && !root.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
    },
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key !== "Escape" || !open) return;
      e.preventDefault();
      close(true);
    },
  };

  return { open, setOpen, close, button, rootProps };
}
