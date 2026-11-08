import { describe, expect, it, vi } from "vitest";
import { cachedModifiedAt } from "./store";

describe("cachedModifiedAt", () => {
  it("reads each room from disk once, however often the list is asked for", () => {
    const read = vi.fn((room: string) => (room === "notes" ? new Date(1_000) : null));
    const cache = cachedModifiedAt(read);

    for (let i = 0; i < 5; i++) {
      expect(cache.get("notes")).toEqual(new Date(1_000));
      expect(cache.get("empty")).toBeNull();
    }
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("returns the time of the server's own last write without reading the disk", () => {
    const read = vi.fn(() => new Date(1_000));
    const cache = cachedModifiedAt(read);

    cache.touch("notes", new Date(5_000));

    expect(cache.get("notes")).toEqual(new Date(5_000));
    expect(read).not.toHaveBeenCalled();
  });
});
