import { act, render, screen } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Lab from "./Lab";

const frames = () => screen.getAllByTitle(/window [A-D]$/) as HTMLIFrameElement[];

describe("Lab", () => {
  it("opens the first demo in two windows that share one room", () => {
    render(<Lab />);

    expect(frames()).toHaveLength(2);
    const rooms = frames().map((f) => new URL(f.src).searchParams.get("room"));
    expect(rooms[0]).toMatch(/^lab-/);
    expect(rooms[0]).toBe(rooms[1]);
  });

  it("adds a third window and keeps it within the limits", async () => {
    render(<Lab />);

    await userEvent.click(screen.getByTestId("lab-add-window"));
    expect(frames()).toHaveLength(3);
    await userEvent.click(screen.getByTestId("lab-add-window"));
    expect(frames()).toHaveLength(4);
    expect(screen.getByTestId("lab-add-window")).toBeDisabled();
  });

  it("starts a different room when asked, so earlier runs never leak in", async () => {
    render(<Lab />);
    const before = new URL(frames()[0]!.src).searchParams.get("room");

    await userEvent.click(screen.getByTestId("lab-new-room"));

    expect(new URL(frames()[0]!.src).searchParams.get("room")).not.toBe(before);
  });

  it("switches demos, showing that demo's scenarios and dropping the room option when it has none", async () => {
    render(<Lab />);

    await userEvent.click(screen.getByTestId("lab-tab-chat"));

    expect(frames()[0]!.title).toMatch(/^Chat/);
    expect(frames()[0]!.src).toBe("http://localhost:5173/");
    expect(screen.getAllByTestId("lab-scenario")[0]).toHaveTextContent("Send a message");
    expect(screen.queryByTestId("lab-new-room")).toBeNull();
  });

  it("reloads all windows from scratch", async () => {
    render(<Lab />);
    const before = frames()[0];

    await userEvent.click(screen.getByTestId("lab-reload"));

    expect(frames()[0]).not.toBe(before); // a new element, so the page inside starts over
  });

  it("hydrates the server-rendered page without a mismatch (the room must not be invented during render)", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const container = document.createElement("div");
    container.innerHTML = renderToString(<Lab />);
    document.body.appendChild(container);

    await act(async () => {
      hydrateRoot(container, <Lab />);
    });

    expect(error.mock.calls.flat().join(" ")).not.toMatch(/hydrat/i);
    error.mockRestore();
    container.remove();
  });
});
