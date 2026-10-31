import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const handlers: Record<string, (arg?: unknown) => void> = {};
const socket = {
  on: vi.fn((event: string, handler: (arg?: unknown) => void) => void (handlers[event] = handler)),
  emit: vi.fn(),
  disconnect: vi.fn(),
};
vi.mock("socket.io-client", () => ({ io: vi.fn(() => socket) }));

import { useChat } from "./useChat";

const msg = (id: string) => ({ id, username: "ann", message: id, sentAt: "2026-01-01T00:00:00.000Z" });

beforeEach(() => vi.clearAllMocks());

describe("useChat", () => {
  it("tracks connection status", () => {
    const { result } = renderHook(() => useChat("http://x"));
    expect(result.current.status).toBe("connecting");

    act(() => handlers.connect!());
    expect(result.current.status).toBe("online");
    act(() => handlers.disconnect!());
    expect(result.current.status).toBe("offline");
    act(() => handlers.connect!());
    act(() => handlers.connect_error!());
    expect(result.current.status).toBe("offline");
  });

  it("replaces on loadHistory, appends on message", () => {
    const { result } = renderHook(() => useChat("http://x"));

    act(() => handlers.loadHistory!([msg("1")]));
    act(() => handlers.message!(msg("2")));
    expect(result.current.messages.map((m) => m.id)).toEqual(["1", "2"]);

    act(() => handlers.loadHistory!([msg("3")]));
    expect(result.current.messages.map((m) => m.id)).toEqual(["3"]);
  });

  it("emits messages and disconnects on unmount", () => {
    const { result, unmount } = renderHook(() => useChat("http://x"));

    act(() => result.current.send({ username: "ann", message: "hi" }));
    expect(socket.emit).toHaveBeenCalledWith("message", { username: "ann", message: "hi" });

    unmount();
    expect(socket.disconnect).toHaveBeenCalled();
  });
});
