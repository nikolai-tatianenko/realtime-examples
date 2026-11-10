import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BoardDock, HistoryControls, Toolbar, ZoomControls } from "./Toolbar";

const TOOLS = [
  ["select", "Select", "V"],
  ["pen", "Pen", "P"],
  ["rect", "Rectangle", "R"],
  ["ellipse", "Ellipse", "O"],
  ["diamond", "Diamond", "D"],
  ["arrow", "Arrow", "A"],
  ["line", "Line", "L"],
  ["text", "Text", "T"],
  ["note", "Note", "N"],
] as const;

/** The tooltip inside a button: hidden from assistive technology, shown by CSS on hover and keyboard focus. */
const tipOf = (button: HTMLElement) => button.querySelector(".tip") as HTMLElement;

describe("Toolbar (floating dock)", () => {
  it("renders every tool as an icon button with its name, and its name and key in the tooltip", () => {
    render(<Toolbar tool="select" onToolChange={vi.fn()} />);
    for (const [tool, name, key] of TOOLS) {
      const button = screen.getByRole("radio", { name });
      expect(button).toHaveAttribute("data-test-id", `tool-${tool}`);
      expect(button).toHaveAttribute("aria-keyshortcuts", key);
      expect(button.querySelector("svg.icon")).toHaveAttribute("aria-hidden", "true");
      const tip = tipOf(button);
      expect(tip).toHaveAttribute("aria-hidden", "true");
      expect(tip).toHaveTextContent(name);
      expect(within(tip).getByText(key).tagName).toBe("KBD");
    }
  });

  it("marks only the active tool as checked and in the tab order", () => {
    const { rerender } = render(<Toolbar tool="rect" onToolChange={vi.fn()} />);
    const checked = screen.getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true");
    expect(checked.map((r) => r.getAttribute("data-test-id"))).toEqual(["tool-rect"]);
    expect(screen.getByTestId("tool-rect")).toHaveAttribute("tabindex", "0");
    expect(screen.getByTestId("tool-pen")).toHaveAttribute("tabindex", "-1");
    rerender(<Toolbar tool="note" onToolChange={vi.fn()} />);
    expect(screen.getByTestId("tool-note")).toBeChecked();
    expect(screen.getByTestId("tool-rect")).not.toBeChecked();
  });

  it("names undo, redo and the view controls, with their keys in the tooltip where they have one", async () => {
    const undo = vi.fn();
    render(
      <BoardDock
        tools={<Toolbar tool="select" onToolChange={vi.fn()} />}
        history={<HistoryControls canUndo canRedo={false} undo={undo} redo={vi.fn()} />}
      />,
    );
    const dock = screen.getByTestId("board-dock");
    expect(within(dock).getByRole("radiogroup", { name: "Tools" })).toBeInTheDocument();
    expect(within(dock).getByRole("group", { name: "History" })).toBeInTheDocument();
    const undoButton = screen.getByRole("button", { name: "Undo" });
    expect(tipOf(undoButton)).toHaveTextContent("Undo");
    expect(tipOf(undoButton).querySelector("kbd")).toHaveTextContent("Z");
    expect(screen.getByRole("button", { name: "Redo" })).toBeDisabled();
    await userEvent.click(undoButton);
    expect(undo).toHaveBeenCalledTimes(1);

    render(<ZoomControls zoom={0.5} onZoomIn={vi.fn()} onZoomOut={vi.fn()} onReset={vi.fn()} />);
    for (const name of ["Zoom in", "Zoom out", "Reset view"]) {
      expect(tipOf(screen.getByRole("button", { name }))).toHaveTextContent(name);
    }
    expect(screen.getByTestId("zoom-level")).toHaveTextContent("50%");
  });
});
