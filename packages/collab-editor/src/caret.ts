import { docPeerSchema } from "@realtime/protocol";

const FALLBACK = { name: "Guest", color: "#808080" };

/**
 * Draws another person's cursor. The default renderer pastes the colour into a `style` attribute, and
 * awareness is written by other browsers, so a hostile peer could inject arbitrary CSS. Here the peer is
 * validated first (hex colour only) and styles are set one property at a time; the name is text, not HTML.
 */
export function renderCaret(user: Record<string, unknown>): HTMLElement {
  const parsed = docPeerSchema.safeParse(user);
  const { name, color } = parsed.success ? parsed.data : FALLBACK;

  const caret = document.createElement("span");
  caret.classList.add("collaboration-carets__caret");
  caret.style.setProperty("border-color", color);

  const label = document.createElement("div");
  label.classList.add("collaboration-carets__label");
  label.style.setProperty("background-color", color);
  label.textContent = name;

  caret.append(label);
  return caret;
}
