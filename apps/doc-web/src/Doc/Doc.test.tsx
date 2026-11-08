import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { docPeerSchema } from "@realtime/protocol";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const hook = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@realtime/collab-editor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@realtime/collab-editor")>()),
  useCollabDoc: () => hook.value,
}));

import Doc from "./Doc";

let doc: Y.Doc;
let awareness: Awareness;

beforeEach(() => {
  doc = new Y.Doc();
  awareness = new Awareness(doc);
  hook.value = {
    session: { doc, provider: { awareness, on: vi.fn(), off: vi.fn() } },
    status: "connected",
    peers: [{ name: "bob", color: "#ff0000" }],
  };
});

describe("Doc", () => {
  it("shows a connecting view until the session exists", () => {
    hook.value = { session: null, status: "connecting", peers: [] };
    render(<Doc url="ws://x" room="lobby" />);

    expect(screen.getByRole("status")).toHaveTextContent("Connecting…");
  });

  it("binds the editor to the shared document: typing lands in Yjs", async () => {
    render(<Doc url="ws://x" room="lobby" />);

    const editor = await screen.findByLabelText("Document");
    await userEvent.click(editor);
    await userEvent.keyboard("hello");

    await waitFor(() => expect(doc.getXmlFragment("default").toString()).toContain("hello"));
    expect(screen.getByRole("list", { name: "People in this document" })).toHaveTextContent("bob");
  });

  it("publishes the local user to awareness and updates it when the name changes", async () => {
    render(<Doc url="ws://x" room="lobby" />);
    await screen.findByLabelText("Document");

    await waitFor(() => expect(awareness.getLocalState()?.user?.name).toMatch(/^Guest \d+$/));

    const name = screen.getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "ann");

    await waitFor(() => expect(awareness.getLocalState()?.user?.name).toBe("ann"));
  });

  it("never publishes an empty name: clearing the field keeps the last valid one until a new one is typed", async () => {
    render(<Doc url="ws://x" room="lobby" />);
    await screen.findByLabelText("Document");
    const name = screen.getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "ann");
    await waitFor(() => expect(awareness.getLocalState()?.user?.name).toBe("ann"));

    await userEvent.clear(name);
    await userEvent.type(name, "   ");

    expect(name).toHaveValue("   "); // the field shows what was typed
    await new Promise((r) => setTimeout(r, 50));
    const user = awareness.getLocalState()?.user;
    expect(docPeerSchema.safeParse(user).success).toBe(true); // the server would close the socket otherwise
    expect(user?.name).toBe("ann");

    await userEvent.clear(name);
    await userEvent.type(name, "bo");
    await waitFor(() => expect(awareness.getLocalState()?.user?.name).toBe("bo"));
  });
});
