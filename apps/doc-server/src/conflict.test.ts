import { describe, expect, it } from "vitest";
import * as Y from "yjs";

/**
 * The reason this app exists next to `table-server`: the same concurrent edits, two merge strategies.
 * Both start from "Hello world" and edit while disconnected from each other.
 */

/** Exactly what table-server does for one cell: the last write to arrive replaces the value. */
function lastWriteWins(initial: string, edits: string[]): string {
  return edits.reduce((_, value) => value, initial);
}

function replicas(initial: string) {
  const a = new Y.Doc();
  a.getText("t").insert(0, initial);
  const b = new Y.Doc();
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  return { a, b, ta: a.getText("t"), tb: b.getText("t") };
}

const sync = (x: Y.Doc, y: Y.Doc) => {
  Y.applyUpdate(y, Y.encodeStateAsUpdate(x, Y.encodeStateVector(y)));
  Y.applyUpdate(x, Y.encodeStateAsUpdate(y, Y.encodeStateVector(x)));
};

describe("concurrent edits to one text", () => {
  it("last-write-wins silently loses one author's change", () => {
    // ann fixes the greeting, bob fixes the noun. Each sends the whole new value.
    const result = lastWriteWins("Hello world", ["Howdy world", "Hello planet"]);

    expect(result).toBe("Hello planet"); // ann's "Howdy" is gone, and nobody was told
  });

  it("a CRDT keeps both changes and every replica converges", () => {
    const { a, b, ta, tb } = replicas("Hello world");

    ta.delete(0, 5); // ann: Hello -> Howdy, while offline
    ta.insert(0, "Howdy");
    tb.delete(6, 5); // bob: world -> planet, while offline
    tb.insert(6, "planet");
    sync(a, b);

    expect(ta.toString()).toBe("Howdy planet");
    expect(tb.toString()).toBe(ta.toString());
  });

  it("converges regardless of the order updates arrive in", () => {
    const { a, b, ta, tb } = replicas("abc");
    ta.insert(3, "X");
    tb.insert(3, "Y"); // both insert at the same position

    const updateA = Y.encodeStateAsUpdate(a);
    const updateB = Y.encodeStateAsUpdate(b);
    const c = new Y.Doc();
    const d = new Y.Doc();
    Y.applyUpdate(c, updateA);
    Y.applyUpdate(c, updateB);
    Y.applyUpdate(d, updateB);
    Y.applyUpdate(d, updateA);

    expect(c.getText("t").toString()).toBe(d.getText("t").toString());
    expect(c.getText("t").toString()).toMatch(/^abc(XY|YX)$/);
  });

  it("applying the same update twice changes nothing (idempotent)", () => {
    const { a, ta } = replicas("abc");
    ta.insert(3, "!");
    const update = Y.encodeStateAsUpdate(a);
    const b = new Y.Doc();

    Y.applyUpdate(b, update);
    Y.applyUpdate(b, update);

    expect(b.getText("t").toString()).toBe("abc!");
  });
});
