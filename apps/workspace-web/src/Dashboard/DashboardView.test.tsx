import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DashboardView, type DashboardViewProps } from "./DashboardView";

const NOW = Date.parse("2026-11-05T12:00:00.000Z");
const room = (id: string, over = {}) => ({
  id,
  name: `Room ${id}`,
  online: 0,
  updatedAt: "2026-11-05T11:55:00.000Z",
  ...over,
});

const view = (over: Partial<DashboardViewProps> = {}) =>
  render(
    <DashboardView
      rooms={[]}
      error={null}
      loaded
      now={NOW}
      name=""
      creating={false}
      createError={null}
      onNameChange={() => {}}
      onSuggest={() => {}}
      onCreate={() => {}}
      onRetry={() => {}}
      {...over}
    />,
  );

describe("DashboardView", () => {
  it("lists each workspace with its name, people online and when it changed, linked to its page", () => {
    view({
      rooms: [
        room("a", { online: 3 }),
        room("b", { online: 1, updatedAt: "2026-11-05T09:00:00.000Z" }),
        room("c", { online: 0, updatedAt: "2026-11-05T11:59:50.000Z" }),
      ],
    });

    const rows = screen.getAllByTestId("workspace-row");
    expect(within(rows[0]!).getByRole("link", { name: /Room a/ })).toHaveAttribute("href", "/w/a");
    expect(rows[0]).toHaveTextContent("3 people online");
    expect(rows[0]).toHaveTextContent("Changed 5 minutes ago");
    expect(rows[1]).toHaveTextContent("1 person online");
    expect(rows[1]).toHaveTextContent("Changed 3 hours ago");
    expect(rows[2]).toHaveTextContent("Nobody here");
    expect(rows[2]).toHaveTextContent("Changed just now");
  });

  it("invites creating the first workspace when there are none", () => {
    view();

    expect(screen.getByTestId("workspace-empty")).toHaveTextContent("No workspaces yet");
    expect(screen.getByTestId("workspace-empty")).toHaveTextContent("Create the first one");
    expect(screen.queryByTestId("workspace-row")).toBeNull();
  });

  it("does not claim the list is empty while it is still loading", () => {
    view({ loaded: false });

    expect(screen.queryByTestId("workspace-empty")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Loading workspaces");
  });

  it("calls onSuggest when Suggest another name is pressed", async () => {
    const onSuggest = vi.fn();
    view({ onSuggest });
    await userEvent.click(screen.getByTestId("workspace-suggest"));
    expect(onSuggest).toHaveBeenCalledTimes(1);
  });

  it("disables Create while the name is blank and enables it once there is text", () => {
    const { rerender } = view({ name: "   " });
    expect(screen.getByTestId("workspace-create")).toBeDisabled();

    rerender(
      <DashboardView
        rooms={[]}
        error={null}
        loaded
        now={NOW}
        name="Team Plan"
        creating={false}
        createError={null}
        onNameChange={() => {}}
        onSuggest={() => {}}
        onCreate={() => {}}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByTestId("workspace-create")).toBeEnabled();
  });

  it("reports typing and submitting", async () => {
    const onNameChange = vi.fn();
    const onCreate = vi.fn();
    view({ name: "Team Plan", onNameChange, onCreate });

    await userEvent.type(screen.getByLabelText("New workspace name"), "x");
    await userEvent.click(screen.getByTestId("workspace-create"));

    expect(onNameChange).toHaveBeenCalledWith("Team Planx");
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("shows the error in an alert with a Retry button, instead of a blank page", async () => {
    const onRetry = vi.fn();
    view({ error: "Cannot reach the sync server. Check that it is running, then try again.", onRetry });

    expect(screen.getByRole("alert")).toHaveTextContent("Cannot reach the sync server");
    expect(screen.queryByTestId("workspace-empty")).toBeNull();
    await userEvent.click(screen.getByTestId("workspace-retry"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("keeps showing the last known workspaces next to the error", () => {
    view({ rooms: [room("a")], error: "Cannot reach the sync server." });

    expect(screen.getAllByTestId("workspace-row")).toHaveLength(1);
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("shows why creating failed", () => {
    view({ name: "X", createError: "Too many workspaces." });

    expect(screen.getByTestId("workspace-create-error")).toHaveTextContent("Too many workspaces.");
  });
});
