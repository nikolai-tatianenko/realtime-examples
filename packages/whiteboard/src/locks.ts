import type { AwarenessState } from "@realtime/protocol";

/** Who holds the soft drag lock on a shape. */
export interface LockHolder {
  clientId: number;
  name: string;
}

/**
 * The other client currently dragging `shapeId`, or `null` when the shape is free.
 *
 * The lock is advisory only and lives in awareness: the UI uses it to stop a user from *starting* a drag on a shape
 * someone else is dragging, and the CRDT still decides the final position either way. A drag stamp further than
 * `ttlMs` from the local clock in either direction is ignored, so a holder that stopped sending (or a stamp forged far
 * in the future) stops counting, and a holder whose awareness entry was removed (disconnect or awareness timeout) is
 * simply not in `states`. Two consequences: with clock skew above `ttlMs` between peers, a real holder's lock outline
 * disappears (the shape still converges, the lock just is not shown); and this does not defend against a client that
 * keeps re-stamping `at` on every awareness update, which can keep its lock alive for as long as it stays connected.
 *
 * @param states awareness states by client id, as `awareness.getStates()` returns them after validation
 * @param shapeId the shape the local user wants to drag
 * @param selfClientId the local client id; your own drag never locks you out
 * @param now the local clock, in ms
 * @param ttlMs how long a drag stamp stays valid without a refresh
 */
export function lockedBy(
  states: Map<number, AwarenessState>,
  shapeId: string,
  selfClientId: number,
  now: number,
  ttlMs = 5000,
): LockHolder | null {
  for (const [clientId, state] of states) {
    if (clientId === selfClientId) continue;
    const dragging = state.dragging;
    if (!dragging || dragging.id !== shapeId) continue;
    if (Math.abs(now - dragging.at) > ttlMs) continue;
    return { clientId, name: state.user?.name ?? "Someone" };
  }
  return null;
}
