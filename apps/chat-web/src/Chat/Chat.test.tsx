import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./useChat", () => ({
  useChat: () => ({
    status: "online",
    send: vi.fn(),
    messages: [{ id: "1", username: "ann", message: "yo", sentAt: "2026-01-01T00:00:00.000Z" }],
  }),
}));

import Chat from "./Chat";

describe("Chat", () => {
  it("wires the hook state into the view", () => {
    render(<Chat url="http://x" />);
    expect(screen.getByText(/yo/)).toBeInTheDocument();
  });
});
