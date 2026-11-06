import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { LabDemo } from "../lab";
import { LabView, type LabViewProps } from "./LabView";

const demos: LabDemo[] = [
  {
    id: "one",
    title: "First demo",
    url: "http://localhost:1/",
    hasRooms: true,
    scenarios: [
      { title: "Scenario one", steps: "Do a thing.", expect: "See a thing." },
      { title: "Scenario two", steps: "Do another.", expect: "See another." },
    ],
  },
  { id: "two", title: "Second demo", url: "http://localhost:2/", hasRooms: false, scenarios: [] },
];

const props = (over: Partial<LabViewProps> = {}): LabViewProps => ({
  demos,
  selectedId: "one",
  windows: 2,
  minWindows: 1,
  maxWindows: 4,
  urlFor: (i) => `http://localhost:1/?w=${i}`,
  generation: 0,
  onSelect: vi.fn(),
  onWindowsChange: vi.fn(),
  onReload: vi.fn(),
  ...over,
});

describe("LabView", () => {
  it("shows the chosen demo in the requested number of windows, each with its own address and title", () => {
    render(<LabView {...props({ windows: 3 })} />);

    const frames = screen.getAllByTitle(/First demo, window/);
    expect(frames).toHaveLength(3);
    expect(frames[2]).toHaveAttribute("src", "http://localhost:1/?w=2");
    expect(screen.getByTestId("lab-count")).toHaveTextContent("3 windows");
  });

  it("lists the scenarios as an ordered sequence with what to expect", () => {
    render(<LabView {...props()} />);

    const items = screen.getAllByTestId("lab-scenario");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Scenario one");
    expect(items[0]).toHaveTextContent("See a thing.");
    expect(items[0]?.closest("ol")).not.toBeNull();
  });

  it("marks the selected tab and reports a change of demo", async () => {
    const onSelect = vi.fn();
    render(<LabView {...props({ onSelect })} />);

    expect(screen.getByRole("tab", { name: "First demo" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("tab", { name: "Second demo" }));

    expect(onSelect).toHaveBeenCalledWith("two");
  });

  it("adds and removes windows within the limits", async () => {
    const onWindowsChange = vi.fn();
    const { rerender } = render(<LabView {...props({ onWindowsChange })} />);

    await userEvent.click(screen.getByTestId("lab-add-window"));
    await userEvent.click(screen.getByTestId("lab-remove-window"));
    expect(onWindowsChange).toHaveBeenNthCalledWith(1, 3);
    expect(onWindowsChange).toHaveBeenNthCalledWith(2, 1);

    rerender(<LabView {...props({ windows: 4 })} />);
    expect(screen.getByTestId("lab-add-window")).toBeDisabled();
    rerender(<LabView {...props({ windows: 1 })} />);
    expect(screen.getByTestId("lab-remove-window")).toBeDisabled();
  });

  it("offers New room only when the demo has rooms", () => {
    const { rerender } = render(<LabView {...props({ onNewRoom: vi.fn() })} />);
    expect(screen.getByTestId("lab-new-room")).toBeInTheDocument();

    rerender(<LabView {...props({ onNewRoom: undefined })} />);
    expect(screen.queryByTestId("lab-new-room")).toBeNull();
  });

  it("links back to the gallery", () => {
    render(<LabView {...props()} />);
    expect(screen.getByRole("link", { name: "All examples" })).toHaveAttribute("href", "/");
  });
});
