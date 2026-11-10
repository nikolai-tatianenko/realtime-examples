"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * The origin the page is viewed from, or `null` while rendering on the server. The demo links depend on it (named
 * portless URLs or fixed ports), and reading it this way lets React hydrate the server HTML and then switch, without a
 * mismatch.
 */
export function useOrigin(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => null,
  );
}
