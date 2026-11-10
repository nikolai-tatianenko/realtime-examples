import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FileControls } from "./Toolbar";

const openMenu = () => fireEvent.click(screen.getByTestId("file-menu"));

describe("FileControls", () => {
  it("exports in each format from the File menu, and disables export on an empty board", () => {
    const onExport = vi.fn();
    const { rerender } = render(<FileControls hasShapes onExport={onExport} onImport={vi.fn()} status={null} />);
    for (const k of ["svg", "png", "json"]) {
      openMenu(); // choosing an item closes the menu
      fireEvent.click(screen.getByTestId(`export-${k}`));
    }
    expect(onExport.mock.calls.map((c) => c[0])).toEqual(["svg", "png", "json"]);
    rerender(<FileControls hasShapes={false} onExport={onExport} onImport={vi.fn()} status={null} />);
    openMenu();
    expect(screen.getByTestId("export-svg")).toBeDisabled();
    expect(screen.getByTestId("import-json")).toBeEnabled();
  });

  it("hands the chosen file to onImport and shows the status politely, with the menu closed", () => {
    const onImport = vi.fn();
    render(<FileControls hasShapes onExport={vi.fn()} onImport={onImport} status={{ kind: "error", text: "Bad" }} />);
    expect(screen.queryByTestId("export-svg")).toBeNull();
    const file = new File(["[]"], "b.json", { type: "application/json" });
    fireEvent.change(screen.getByTestId("import-file"), { target: { files: [file] } });
    expect(onImport).toHaveBeenCalledWith(file);
    expect(screen.getByRole("status")).toHaveTextContent("Bad");
  });

  it("opens and closes from its button, which says whether it is open", async () => {
    const user = userEvent.setup();
    render(<FileControls hasShapes onExport={vi.fn()} onImport={vi.fn()} status={null} />);
    const button = screen.getByRole("button", { name: "File" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("file-list")).not.toBeVisible();
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button).toHaveAttribute("aria-controls", screen.getByTestId("file-list").id);
    expect(screen.getByRole("button", { name: "Export SVG" })).toBeVisible();
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("closes on Escape and puts focus back on the File button, without the board seeing the key", async () => {
    const user = userEvent.setup();
    const outer = vi.fn();
    render(
      <div onKeyDown={(e) => outer(e.defaultPrevented)}>
        <FileControls hasShapes onExport={vi.fn()} onImport={vi.fn()} status={null} />
      </div>,
    );
    const button = screen.getByTestId("file-menu");
    button.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByTestId("export-svg")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("export-svg")).toBeNull();
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(outer).toHaveBeenLastCalledWith(true); // the board's Escape (clear the selection) skips handled keys
  });

  it("moves between items with the arrow keys (wrapping, skipping disabled ones) and with Tab", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<FileControls hasShapes onExport={vi.fn()} onImport={vi.fn()} status={null} />);
    screen.getByTestId("file-menu").focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByTestId("export-svg")).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getByTestId("export-json")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByTestId("import-json")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByTestId("export-svg")).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByTestId("import-json")).toHaveFocus();
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(screen.getByTestId("export-json")).toHaveFocus();

    await user.keyboard("{Escape}");
    rerender(<FileControls hasShapes={false} onExport={vi.fn()} onImport={vi.fn()} status={null} />);
    await user.keyboard("{ArrowUp}"); // from the button: opens on the last item
    expect(screen.getByTestId("import-json")).toHaveFocus();
    await user.keyboard("{ArrowDown}"); // the exports are disabled, so it stays on Import
    expect(screen.getByTestId("import-json")).toHaveFocus();
  });

  it("closes when focus leaves it with Tab, and on a press outside", async () => {
    const user = userEvent.setup();
    render(
      <>
        <FileControls hasShapes onExport={vi.fn()} onImport={vi.fn()} status={null} />
        <button type="button">After</button>
      </>,
    );
    await user.click(screen.getByTestId("file-menu"));
    screen.getByTestId("import-json").focus();
    await user.tab();
    expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
    expect(screen.queryByTestId("import-json")).toBeNull();

    await user.click(screen.getByTestId("file-menu"));
    expect(screen.getByTestId("import-json")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "After" }));
    expect(screen.queryByTestId("import-json")).toBeNull();
  });
});
