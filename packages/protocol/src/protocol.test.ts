import { describe, expect, it } from "vitest";
import { chatMessageInputSchema, isCellId, tableClientMessageSchema } from "./index";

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
