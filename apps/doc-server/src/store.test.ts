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

  it("keeps entries only for rooms it tracks, so saves of ad hoc rooms cannot grow it", () => {
    const read = vi.fn(() => null);
    const cache = cachedModifiedAt(read, (room) => room === "notes");

    for (let i = 0; i < 1_000; i++) cache.touch(`ad-hoc-${i}`, new Date(5_000));
    cache.touch("notes", new Date(6_000));

    expect(cache.get("ad-hoc-0")).toBeNull(); // not remembered: read from disk when asked, and not kept either
    expect(cache.get("notes")).toEqual(new Date(6_000));
    expect(cache.size).toBe(1);
  });
});
