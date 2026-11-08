import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { docPeerSchema } from "@realtime/protocol";
import { Awareness } from "y-protocols/awareness";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface FakeProvider {
  url: string;
  room: string;
  awareness: Awareness;
  handlers: Record<string, Array<(arg: unknown) => void>>;
  disconnect: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  emit(event: string, arg: unknown): void;
}
const providers: FakeProvider[] = [];

vi.mock("y-websocket", () => ({
  WebsocketProvider: class {
    awareness: Awareness;
    handlers: Record<string, Array<(arg: unknown) => void>> = {};
    disconnect = vi.fn();
    destroy = vi.fn();
    constructor(
      public url: string,
      public room: string,
      doc: import("yjs").Doc,
    ) {
      this.awareness = new Awareness(doc);
      providers.push(this as unknown as FakeProvider);
    }
    on(event: string, handler: (arg: unknown) => void) {
      (this.handlers[event] ??= []).push(handler);
    }
    off(event: string, handler: (arg: unknown) => void) {
      this.handlers[event] = (this.handlers[event] ?? []).filter((h) => h !== handler);
    }
    emit(event: string, arg: unknown) {
      (this.handlers[event] ?? []).forEach((h) => h(arg));
    }
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import Workspace, { LiveWorkspace } from "./Workspace";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const room = { id: "team-plan", name: "Team Plan", online: 0, updatedAt: "2026-01-01T00:00:00.000Z" };
const fetchMock = vi.fn();

beforeEach(() => {
  providers.length = 0;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function openKnown() {
  fetchMock.mockResolvedValue(json(room));
  render(<Workspace id="team-plan" />);
  await screen.findByTestId("workspace-editor");
}

describe("Workspace", () => {
  it.each(["..%2Fetc", "UPPER", "a".repeat(200)])(
    "shows 'does not exist' for the bad id %s and never opens a connection",
    async (id) => {
      render(<Workspace id={id} />);

      expect(await screen.findByRole("heading", { name: "This workspace does not exist" })).toBeInTheDocument();
      expect(screen.queryByTestId("workspace-create-missing")).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(providers).toHaveLength(0);
    },
  );

  it("shows 'does not exist' with a Create it button when the server answers 404, and opens no connection", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "not found" }, 404));
    render(<Workspace id="ghost-town" />);

    expect(await screen.findByRole("heading", { name: "This workspace does not exist" })).toBeInTheDocument();
    expect(providers).toHaveLength(0);

    fetchMock.mockResolvedValueOnce(json({ ...room, id: "ghost-town", name: "ghost town" }, 201));
    fetchMock.mockResolvedValue(json({ ...room, id: "ghost-town", name: "ghost town" }));
    await userEvent.click(screen.getByTestId("workspace-create-missing"));

    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ name: "ghost town" });
    expect(await screen.findByTestId("workspace-editor")).toBeInTheDocument();
  });

  it("offers a retry when the server cannot be reached, instead of claiming the workspace is missing", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<Workspace id="team-plan" />);
    expect(await screen.findByTestId("workspace-lookup-error")).toHaveTextContent("Cannot reach the sync server");

    fetchMock.mockResolvedValue(json(room));
    await userEvent.click(screen.getByTestId("workspace-lookup-retry"));
    expect(await screen.findByTestId("workspace-editor")).toBeInTheDocument();
  });

  it("renders the name, the editor and the board slot for a known workspace", async () => {
    await openKnown();

    expect(screen.getByTestId("workspace-name")).toHaveTextContent("Team Plan");
    expect(screen.getByTestId("board-area")).toBeInTheDocument();
    expect(providers).toHaveLength(1);
    expect(providers[0]).toMatchObject({ room: "team-plan", url: "ws://127.0.0.1:8090" });
    expect((screen.getByTestId("workspace-username") as HTMLInputElement).value).toMatch(/^Guest \d+$/);
  });

  it("never publishes an empty name: clearing the field keeps the last valid one until a new one is typed", async () => {
    await openKnown();
    const awareness = providers[0]!.awareness;
    const field = screen.getByTestId("workspace-username");
    await userEvent.clear(field);
    await userEvent.type(field, "Ann");
    await waitFor(() => expect(awareness.getLocalState()?.user?.name).toBe("Ann"));

    await userEvent.clear(field);
    await userEvent.type(field, "  ");

    expect(field).toHaveValue("  "); // the field shows what was typed
    await new Promise((r) => setTimeout(r, 50));
    const user = awareness.getLocalState()?.user;
    expect(docPeerSchema.safeParse(user).success).toBe(true); // the server would close the socket otherwise
    expect(user?.name).toBe("Ann");

    await userEvent.clear(field);
    await userEvent.type(field, "Bo");
    await waitFor(() => expect(awareness.getLocalState()?.user?.name).toBe("Bo"));
  });

  it("explains that changes are kept while offline, and clears it on reconnect", async () => {
    await openKnown();

    act(() => providers[0]!.emit("status", { status: "disconnected" }));
    expect(screen.getByTestId("workspace-status")).toHaveTextContent("Offline. Your changes are kept and will sync.");

    act(() => providers[0]!.emit("status", { status: "connected" }));
    expect(screen.getByTestId("workspace-status")).toHaveTextContent("Connected");
  });

  it("lists other people from awareness, never yourself", async () => {
    await openKnown();
    const awareness = providers[0]!.awareness;
    await act(async () => {
      awareness.setLocalStateField("user", { name: "me", color: "#000000" });
      awareness.states.set(4242, { user: { name: "Ada", color: "#2563eb" } });
      awareness.emit("change", [{ added: [4242], updated: [], removed: [] }, "remote"]);
    });

    const peers = screen.getByTestId("workspace-peers");
    expect(peers).toHaveTextContent("Ada");
    expect(peers).not.toHaveTextContent("me");
  });

  it("stops reconnecting and says the workspace is full when the server closes with 1009", async () => {
    await openKnown();
    expect(screen.getByTestId("workspace-editor")).toHaveAttribute("contenteditable", "true");

    act(() => providers[0]!.emit("connection-close", { code: 1009 }));

    expect(providers[0]!.disconnect).toHaveBeenCalledOnce();
    expect(screen.getByTestId("workspace-status")).toHaveTextContent("This workspace is full");
    await waitFor(() => expect(screen.getByTestId("workspace-editor")).toHaveAttribute("contenteditable", "false"));
  });

  it("keeps reconnecting after an ordinary close", async () => {
    await openKnown();
    act(() => providers[0]!.emit("connection-close", { code: 1006 }));
    expect(providers[0]!.disconnect).not.toHaveBeenCalled();
  });

  it("exposes the document to tests only when NEXT_PUBLIC_E2E is 1", async () => {
    await openKnown();
    expect((window as unknown as { __workspace?: unknown }).__workspace).toBeUndefined();
    document.body.innerHTML = "";

    vi.stubEnv("NEXT_PUBLIC_E2E", "1");
    await openKnown();
    const exposed = (window as unknown as { __workspace?: Record<string, unknown> }).__workspace;
    expect(exposed).toBeDefined();
    expect(Object.keys(exposed!).sort()).toEqual(["board", "doc", "provider"]);
  });

  it("hydrates the loading shell without a mismatch", async () => {
    fetchMock.mockResolvedValue(json(room));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const container = document.createElement("div");
    container.innerHTML = renderToString(<Workspace id="team-plan" />);
    document.body.appendChild(container);

    await act(async () => {
      hydrateRoot(container, <Workspace id="team-plan" />);
    });
    await screen.findByTestId("workspace-editor");

    expect(error.mock.calls.flat().join(" ")).not.toMatch(/hydrat/i);
    error.mockRestore();
    container.remove();
  });

  it("hydrates the live workspace without a mismatch: the guest name and colour are not chosen during render", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const container = document.createElement("div");
    container.innerHTML = renderToString(<LiveWorkspace id="team-plan" name="Team Plan" />);
    document.body.appendChild(container);
    // What the server sent: no guest yet, so the name field is empty and disabled.
    expect(container.querySelector("input")).toHaveValue("");
    expect(container.querySelector("input")).toBeDisabled();

    await act(async () => {
      hydrateRoot(container, <LiveWorkspace id="team-plan" name="Team Plan" />);
    });

    expect(error.mock.calls.flat().join(" ")).not.toMatch(/hydrat/i);
    // The guest appears only after mount.
    await waitFor(() => expect(container.querySelector("input")!.value).toMatch(/^Guest \d+$/));
    error.mockRestore();
    container.remove();
  });
});
