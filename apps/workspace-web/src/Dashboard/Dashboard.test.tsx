import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Dashboard from "./Dashboard";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("Dashboard", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("creates 'Team Plan' on the server and lists it, then clears the field", async () => {
    fetchMock.mockResolvedValueOnce(json({ rooms: [] }));
    render(<Dashboard />);
    await screen.findByTestId("workspace-empty");
    fetchMock.mockResolvedValue(
      json({ id: "team-plan", name: "Team Plan", online: 0, updatedAt: new Date().toISOString() }, 201),
    );

    await userEvent.type(screen.getByLabelText("New workspace name"), "Team Plan");
    await userEvent.click(screen.getByTestId("workspace-create"));

    const row = await screen.findByTestId("workspace-row");
    expect(row).toHaveTextContent("Team Plan");
    expect(screen.getByRole("link", { name: /Team Plan/ })).toHaveAttribute("href", "/w/team-plan");
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body)).toEqual({ name: "Team Plan" });
    expect(screen.getByLabelText("New workspace name")).toHaveValue("");
  });

  it("shows the server's reason when creating is refused and keeps the typed name", async () => {
    fetchMock.mockResolvedValueOnce(json({ rooms: [] }));
    render(<Dashboard />);
    await screen.findByTestId("workspace-empty");
    fetchMock.mockResolvedValue(json({ error: "Too many workspaces." }, 507));

    await userEvent.type(screen.getByLabelText("New workspace name"), "Plan");
    await userEvent.click(screen.getByTestId("workspace-create"));

    expect(await screen.findByTestId("workspace-create-error")).toHaveTextContent("Too many workspaces.");
    expect(screen.getByLabelText("New workspace name")).toHaveValue("Plan");
  });

  it("shows a Retry button when the server is down and loads the list after it comes back", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<Dashboard />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot reach the sync server");

    fetchMock.mockResolvedValue(
      json({ rooms: [{ id: "a", name: "Alpha", online: 2, updatedAt: new Date().toISOString() }] }),
    );
    await userEvent.click(screen.getByTestId("workspace-retry"));

    await waitFor(() => expect(screen.getByTestId("workspace-row")).toHaveTextContent("2 people online"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("hydrates the server-rendered page without a mismatch", async () => {
    fetchMock.mockResolvedValue(json({ rooms: [] }));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const container = document.createElement("div");
    container.innerHTML = renderToString(<Dashboard />);
    document.body.appendChild(container);

    await act(async () => {
      hydrateRoot(container, <Dashboard />);
    });

    expect(error.mock.calls.flat().join(" ")).not.toMatch(/hydrat/i);
    error.mockRestore();
    container.remove();
  });
});
