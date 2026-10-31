import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ChatView } from "./ChatView";

const message = {
  id: "1",
  username: "ann",
  message: "<img src=x onerror=alert(1)>",
  sentAt: "2026-01-01T00:00:00.000Z",
};

describe("ChatView", () => {
  it("renders message text as text, not HTML", () => {
    const { container } = render(<ChatView messages={[message]} status="online" onSend={vi.fn()} />);

    expect(screen.getByText(/<img src=x/)).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  it("sends the trimmed-looking message and clears the input", async () => {
    const onSend = vi.fn();
    render(<ChatView messages={[]} status="online" onSend={onSend} />);

    await userEvent.type(screen.getByLabelText("Message"), "hello{Enter}");

    expect(onSend).toHaveBeenCalledWith({ username: "Username", message: "hello" });
    expect(screen.getByLabelText("Message")).toHaveValue("");
  });

  it("cannot send while offline or with an empty message", async () => {
    const { rerender } = render(<ChatView messages={[]} status="offline" onSend={vi.fn()} />);
    await userEvent.type(screen.getByLabelText("Message"), "hello");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    rerender(<ChatView messages={[]} status="online" onSend={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    await userEvent.clear(screen.getByLabelText("Message"));
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });
});
