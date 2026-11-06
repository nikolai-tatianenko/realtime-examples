import { act, render, renderHook } from "@testing-library/react";
import type { ReactElement } from "react";
import { Awareness } from "y-protocols/awareness";
import { beforeEach, describe, expect, it, vi } from "vitest";

const providers: Array<{
  awareness: Awareness;
  handlers: Record<string, (arg: unknown) => void>;
  destroy: () => void;
}> = [];

vi.mock("y-websocket", () => ({
  WebsocketProvider: class {
    awareness: Awareness;
    handlers: Record<string, (arg: unknown) => void> = {};
    destroy = vi.fn();
    constructor(
      public url: string,
      public room: string,
      doc: import("yjs").Doc,
    ) {
      this.awareness = new Awareness(doc);
      providers.push(this);
    }
    on(event: string, handler: (arg: unknown) => void) {
      this.handlers[event] = handler;
    }
  },
}));

import { useCollabDoc } from "./useCollabDoc";

beforeEach(() => (providers.length = 0));

describe("useCollabDoc", () => {
  it("creates a session for the room and tracks connection status", () => {
    const { result } = renderHook(() => useCollabDoc("ws://x", "lobby"));

    expect(result.current.session).not.toBeNull();
    expect(result.current.status).toBe("connecting");
    act(() => providers[0]!.handlers.status!({ status: "connected" }));
    expect(result.current.status).toBe("connected");
  });

  it("lists other people from awareness, never yourself", async () => {
    const { result } = renderHook(() => useCollabDoc("ws://x", "lobby"));
    const awareness = providers[0]!.awareness;

    await act(async () => awareness.setLocalStateField("user", { name: "me", color: "#000" }));
    expect(result.current.peers).toEqual([]);

    await act(async () => {
      awareness.states.set(999, { user: { name: "bob", color: "#ff0000" } });
      awareness.emit("change", [{ added: [999], updated: [], removed: [] }, "remote"]);
    });
    expect(result.current.peers).toEqual([{ name: "bob", color: "#ff0000" }]);
  });

  it("ignores peers whose awareness state is not a valid peer", async () => {
    const { result } = renderHook(() => useCollabDoc("ws://x", "lobby"));
    const awareness = providers[0]!.awareness;

    await act(async () => {
      awareness.states.set(901, { user: { name: "eve", color: "red; background:url(//evil.test)" } });
      awareness.states.set(902, { user: { name: "x".repeat(99), color: "#ff0000" } });
      awareness.states.set(903, { user: { name: "ok", color: "#00ff00" } });
      awareness.emit("change", [{ added: [901, 902, 903], updated: [], removed: [] }, "remote"]);
    });

    expect(result.current.peers).toEqual([{ name: "ok", color: "#00ff00" }]);
  });

  it("destroys the provider on unmount and when the room changes", () => {
    const { rerender, unmount } = renderHook(({ room }) => useCollabDoc("ws://x", room), {
      initialProps: { room: "a" },
    });
    rerender({ room: "b" });
    expect(providers[0]!.destroy).toHaveBeenCalled();
    expect(providers).toHaveLength(2);

    unmount();
    expect(providers[1]!.destroy).toHaveBeenCalled();
  });

  it("does not update state while another component is rendering (Tiptap sets awareness during render)", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    function Child({ awareness }: { awareness: Awareness }): ReactElement | null {
      awareness.setLocalStateField("user", { name: "me", color: "#000" }); // what CollaborationCaret does
      return null;
    }
    function Harness() {
      const { session } = useCollabDoc("ws://x", "lobby");
      return session ? <Child awareness={providers[0]!.awareness} /> : null;
    }
    render(<Harness />);

    expect(error.mock.calls.flat().join(" ")).not.toContain("Cannot update a component");
    error.mockRestore();
  });
});
