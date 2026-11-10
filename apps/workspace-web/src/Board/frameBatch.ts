/** Updates that arrive faster than the screen redraws (wheel, pointer moves), applied at most once per frame. */
export interface FrameBatch {
  /** Runs `fn` now when no frame is pending, otherwise queues it for the next animation frame. */
  run(fn: () => void): void;
  /** Runs everything queued now. Call it before an event that must see those updates (a release, a key, a button). */
  flush(): void;
  /** Drops everything queued and the pending frame (unmount). */
  cancel(): void;
}

const fallbackRequest = (cb: () => void) => setTimeout(cb, 16) as unknown as number;
const fallbackCancel = (id: number) => clearTimeout(id);

/**
 * A leading-edge, once-per-frame batch. The first update runs at once, so a single wheel step or pointer move has no
 * delay; updates that arrive before the next animation frame are queued and run together in that frame, in order,
 * inside `wrap` (the board passes React's `flushSync`, so the batch is rendered before the frame is painted). Nothing
 * is dropped or merged: every queued update runs, so a gesture sees exactly the positions it would have seen without
 * the batch.
 */
export function createFrameBatch(
  request: (cb: () => void) => number = typeof requestAnimationFrame === "function"
    ? requestAnimationFrame
    : fallbackRequest,
  cancelFrame: (id: number) => void = typeof cancelAnimationFrame === "function"
    ? cancelAnimationFrame
    : fallbackCancel,
  wrap: (work: () => void) => void = (work) => work(),
): FrameBatch {
  let queue: Array<() => void> = [];
  let frame: number | null = null;
  const drain = () => {
    const due = queue;
    queue = [];
    for (const fn of due) fn();
  };
  const tick = () => {
    frame = null;
    if (queue.length === 0) return; // idle: the next update runs at once again
    frame = request(tick);
    wrap(drain);
  };
  return {
    run(fn) {
      if (frame !== null) {
        queue.push(fn);
        return;
      }
      frame = request(tick);
      fn();
    },
    flush: drain,
    cancel() {
      if (frame !== null) cancelFrame(frame);
      frame = null;
      queue = [];
    },
  };
}
