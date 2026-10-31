import { describe, expect, it } from "vitest";
import { initialTableState, tableReducer } from "./tableState";

describe("tableReducer", () => {
  it("replaces the whole table on welcome (also after a reconnect)", () => {
    const stale = tableReducer(initialTableState, { type: "local-edit", cell: "A1", value: "old", author: "me" });

    const next = tableReducer(stale, {
      type: "server",
      message: { type: "welcome", sessionId: "s", cells: { B2: { value: "x", author: "ann" } }, online: 3 },
    });

    expect(next).toEqual({ cells: { B2: { value: "x", author: "ann" } }, online: 3 });
  });

  it("applies remote and local edits without touching other cells", () => {
    let state = tableReducer(initialTableState, {
      type: "server",
      message: { type: "cell", cell: "A1", value: "1", author: "ann" },
    });
    state = tableReducer(state, { type: "local-edit", cell: "A2", value: "2", author: "me" });

    expect(state.cells).toEqual({ A1: { value: "1", author: "ann" }, A2: { value: "2", author: "me" } });
  });

  it("updates presence only", () => {
    const state = tableReducer(initialTableState, { type: "server", message: { type: "presence", online: 5 } });
    expect(state).toEqual({ cells: {}, online: 5 });
  });
});
