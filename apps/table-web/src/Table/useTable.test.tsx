import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTable } from "./useTable";

class FakeSocket {
  static instances: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 1;
  sent: string[] = [];
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (e: { data: string }) => void;
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  send = (data: string) => this.sent.push(data);
  close = vi.fn(() => this.onclose?.());
}

beforeEach(() => {
  FakeSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useTable", () => {
  it("goes online, applies the welcome snapshot and remote edits", () => {
    const { result } = renderHook(() => useTable("ws://x", "ann"));
    const socket = FakeSocket.instances[0]!;

    act(() => socket.onopen?.());
    act(() =>
      socket.onmessage?.({
        data: JSON.stringify({
          type: "welcome",
          sessionId: "s",
          cells: { A1: { value: "1", author: "bob" } },
          online: 2,
        }),
      }),
    );
    act(() => socket.onmessage?.({ data: JSON.stringify({ type: "cell", cell: "A2", value: "2", author: "bob" }) }));

    expect(result.current.status).toBe("online");
    expect(result.current.online).toBe(2);
    expect(Object.keys(result.current.cells)).toEqual(["A1", "A2"]);
  });

  it("applies a local edit immediately and sends it with the nickname", () => {
    const { result } = renderHook(() => useTable("ws://x", "ann"));
    const socket = FakeSocket.instances[0]!;

    act(() => result.current.edit("B2", "hi"));

    expect(result.current.cells.B2).toEqual({ value: "hi", author: "ann" });
    expect(JSON.parse(socket.sent[0]!)).toEqual({ type: "edit", cell: "B2", value: "hi", author: "ann" });
  });

  it("reconnects after a drop and stops on unmount", () => {
    const { result, unmount } = renderHook(() => useTable("ws://x", "ann"));
    act(() => FakeSocket.instances[0]!.onclose?.());
    expect(result.current.status).toBe("offline");

    act(() => vi.advanceTimersByTime(1000));
    expect(FakeSocket.instances).toHaveLength(2);

    unmount();
    act(() => vi.advanceTimersByTime(5000));
    expect(FakeSocket.instances).toHaveLength(2);
  });
});
