import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TableView, type TableViewProps } from "./TableView";

const props = (over: Partial<TableViewProps> = {}): TableViewProps => ({
  cells: {},
  online: 2,
  status: "online",
  nickname: "ann",
  onNicknameChange: vi.fn(),
  onEdit: vi.fn(),
  ...over,
});

// Rendering and querying all 2 600 cells in jsdom takes about a second alone, but several seconds when other tasks share
// the CPU (`pnpm verify` runs every package's tests at once); the default 5 s timeout made it fail on load alone.
const FULL_GRID_TIMEOUT_MS = 30_000;

describe("TableView", () => {
  it(
    "renders the full 26 x 100 grid with presence",
    () => {
      render(<TableView {...props()} />);

      expect(screen.getAllByRole("textbox", { name: /^Cell / })).toHaveLength(2600);
      expect(screen.getByRole("status")).toHaveTextContent("2 online");
    },
    FULL_GRID_TIMEOUT_MS,
  );

  it("shows remote values and who wrote them", () => {
    render(<TableView {...props({ cells: { B2: { value: "42", author: "bob" } } })} />);

    const cell = screen.getByLabelText("Cell B2");
    expect(cell).toHaveValue("42");
    expect(cell).toHaveAttribute("title", "bob");
  });

  it("reports edits with the cell id", async () => {
    const onEdit = vi.fn();
    render(<TableView {...props({ onEdit })} />);

    await userEvent.type(screen.getByLabelText("Cell C3"), "x");

    expect(onEdit).toHaveBeenCalledWith("C3", "x");
  });

  it.each([
    ["connecting", "Connecting…"],
    ["offline", "Offline, retrying…"],
  ] as const)("describes the %s state", (status, text) => {
    render(<TableView {...props({ status })} />);
    expect(screen.getByRole("status")).toHaveTextContent(text);
  });
});
