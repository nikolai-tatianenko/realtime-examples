import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DocView, type DocViewProps } from "./DocView";

const props = (over: Partial<DocViewProps> = {}): DocViewProps => ({
  editor: null,
  status: "connected",
  peers: [],
  room: "lobby",
  nickname: "ann",
  onNicknameChange: vi.fn(),
  ...over,
});

describe("DocView", () => {
  it("shows the room, the status and the other people in it", () => {
    render(<DocView {...props({ peers: [{ name: "bob", color: "#ff0000" }] })} />);

    expect(screen.getByRole("heading")).toHaveTextContent("lobby");
    expect(screen.getByRole("status")).toHaveTextContent("Connected");
    expect(screen.getByRole("list", { name: "People in this document" })).toHaveTextContent("bob");
  });

  it("tells the user that offline edits are kept", () => {
    render(<DocView {...props({ status: "disconnected" })} />);
    expect(screen.getByRole("status")).toHaveTextContent(/changes are kept/);
  });

  it("reports name changes", async () => {
    const onNicknameChange = vi.fn();
    render(<DocView {...props({ onNicknameChange })} />);

    await userEvent.type(screen.getByLabelText("Name"), "x");

    expect(onNicknameChange).toHaveBeenCalledWith("annx");
  });
});
