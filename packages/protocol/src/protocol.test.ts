import { describe, expect, it } from "vitest";
import {
  awarenessStateSchema,
  chatMessageInputSchema,
  docPeerSchema,
  isCellId,
  roomFromPath,
  tableClientMessageSchema,
} from "./index";

describe("chat input", () => {
  it("trims and accepts a valid message", () => {
    expect(chatMessageInputSchema.parse({ username: " ann ", message: " hi " })).toEqual({
      username: "ann",
      message: "hi",
    });
  });

  it.each([
    [{ username: "", message: "hi" }],
    [{ username: "ann", message: "   " }],
    [{ username: "ann", message: "x".repeat(501) }],
    [{ username: "ann" }],
    ["not an object"],
  ])("rejects %j", (input) => {
    expect(chatMessageInputSchema.safeParse(input).success).toBe(false);
  });
});

describe("table protocol", () => {
  it.each(["A1", "Z100", "M50"])("accepts cell %s", (id) => expect(isCellId(id)).toBe(true));
  it.each(["A0", "A101", "a1", "AA1", "A", "1A", "__proto__"])("rejects cell %s", (id) =>
    expect(isCellId(id)).toBe(false),
  );

  it("parses an edit and rejects an unknown cell", () => {
    expect(tableClientMessageSchema.safeParse({ type: "edit", cell: "B2", value: "x", author: "ann" }).success).toBe(
      true,
    );
    expect(tableClientMessageSchema.safeParse({ type: "edit", cell: "B999", value: "x", author: "ann" }).success).toBe(
      false,
    );
  });
});

describe("doc rooms", () => {
  it.each([
    ["/lobby", "lobby"],
    ["/team-1?token=x", "team-1"],
  ])("extracts the room from %s", (path, room) => expect(roomFromPath(path)).toBe(room));

  it.each(["/", "", "/../etc/passwd", "/Upper", "/a/b", "/" + "x".repeat(65)])("rejects %j", (path) =>
    expect(roomFromPath(path)).toBeNull(),
  );
  it("rejects an undefined path", () => expect(roomFromPath(undefined)).toBeNull());
});

describe("doc awareness", () => {
  it("accepts a hex colour and a normal name", () => {
    expect(docPeerSchema.safeParse({ name: "ann", color: "#a1B2c3" }).success).toBe(true);
  });

  it.each([
    [{ name: "ann", color: "red" }],
    [{ name: "ann", color: "#fff" }],
    [{ name: "ann", color: "#ffffff; background: url(//evil.test/x)" }],
    [{ name: "", color: "#ffffff" }],
    [{ name: "x".repeat(33), color: "#ffffff" }],
  ])("rejects peer %j", (peer) => expect(docPeerSchema.safeParse(peer).success).toBe(false));

  it("allows user + cursor and nothing else", () => {
    const user = { name: "ann", color: "#ffffff" };
    expect(awarenessStateSchema.safeParse({ user, cursor: { anchor: {}, head: {} } }).success).toBe(true);
    expect(awarenessStateSchema.safeParse({ user, cursor: null }).success).toBe(true);
    expect(awarenessStateSchema.safeParse({ user, admin: true }).success).toBe(false);
  });
});
