import { describe, expect, it } from "vitest";
import { renderCaret } from "./caret";

describe("renderCaret", () => {
  it("draws the name as text with the peer's colour", () => {
    const caret = renderCaret({ name: "ann", color: "#112233" });

    expect(caret.querySelector(".collaboration-carets__label")?.textContent).toBe("ann");
    expect(caret.style.borderColor).toBe("rgb(17, 34, 51)");
  });

  it("never turns a hostile name into markup", () => {
    const caret = renderCaret({ name: "<img src=x onerror=alert(1)>", color: "#112233" });

    expect(caret.querySelector("img")).toBeNull();
    expect(caret.textContent).toBe("<img src=x onerror=alert(1)>");
  });

  it.each(["red", "#fff", "#112233; background:url(//evil.test/x)", 42])("falls back for the colour %j", (color) => {
    const caret = renderCaret({ name: "eve", color });

    expect(caret.style.cssText).not.toContain("evil");
    expect(caret.style.borderColor).toBe("rgb(128, 128, 128)");
    expect(caret.textContent).toBe("Guest");
  });
});
