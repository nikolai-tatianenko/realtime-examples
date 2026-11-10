import { describe, expect, it, vi } from "vitest";
import { createFrameBatch } from "./frameBatch";

/** A hand-driven animation frame clock. */
function frames() {
  let next = 1;
  const pending = new Map<number, () => void>();
  return {
    request: (cb: () => void) => {
      pending.set(next, cb);
      return next++;
    },
    cancel: (id: number) => void pending.delete(id),
    /** Runs the callbacks of one frame. */
    tick() {
      const due = [...pending.values()];
      pending.clear();
      for (const cb of due) cb();
    },
    get waiting() {
      return pending.size;
    },
  };
}

describe("createFrameBatch", () => {
  it("runs the first update at once, then at most one batch per frame, in order", () => {
    const clock = frames();
    const batch = createFrameBatch(clock.request, clock.cancel);
    const log: string[] = [];
    batch.run(() => log.push("a"));
    expect(log).toEqual(["a"]);
    batch.run(() => log.push("b"));
    batch.run(() => log.push("c"));
    expect(log).toEqual(["a"]);
    clock.tick();
    expect(log).toEqual(["a", "b", "c"]);
    batch.run(() => log.push("d"));
    expect(log).toEqual(["a", "b", "c"]); // the frame that ran b and c is still the current one
    clock.tick();
    expect(log).toEqual(["a", "b", "c", "d"]);
  });

  it("goes idle after a frame with nothing to do, so the next update runs at once again", () => {
    const clock = frames();
    const batch = createFrameBatch(clock.request, clock.cancel);
    const fn = vi.fn();
    batch.run(fn);
    clock.tick();
    expect(clock.waiting).toBe(0);
    batch.run(fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("wraps each batch, so the caller can render it before the frame is painted", () => {
    const clock = frames();
    const wrap = vi.fn((work: () => void) => work());
    const batch = createFrameBatch(clock.request, clock.cancel, wrap);
    const fn = vi.fn();
    batch.run(fn);
    batch.run(fn);
    batch.run(fn);
    clock.tick();
    expect(fn).toHaveBeenCalledTimes(3);
    expect(wrap).toHaveBeenCalledTimes(1);
  });

  it("flush runs what is waiting now, before an event that must see it (a release, a key, a button)", () => {
    const clock = frames();
    const batch = createFrameBatch(clock.request, clock.cancel);
    const log: number[] = [];
    batch.run(() => log.push(1));
    batch.run(() => log.push(2));
    batch.flush();
    expect(log).toEqual([1, 2]);
    clock.tick();
    expect(log).toEqual([1, 2]);
  });

  it("cancel drops what is waiting and the frame", () => {
    const clock = frames();
    const batch = createFrameBatch(clock.request, clock.cancel);
    const fn = vi.fn();
    batch.run(() => {});
    batch.run(fn);
    batch.cancel();
    expect(clock.waiting).toBe(0);
    clock.tick();
    expect(fn).not.toHaveBeenCalled();
  });
});
