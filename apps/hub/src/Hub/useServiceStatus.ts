"use client";

import { useEffect, useState } from "react";
import type { LinkedProject } from "../projects";

export type ServiceState = "checking" | "running" | "stopped";

const POLL_MS = 5000;
const TIMEOUT_MS = 2500;

/**
 * Probes each demo's URL from the browser. `no-cors` hides the response but still tells reachable from not:
 * a server that answers resolves the request, a stopped one rejects it. Re-checked every few seconds so the
 * page notices a demo being started or stopped without a reload.
 *
 * `projects` must be a stable reference (a module constant or memoised): a new array restarts the polling.
 */
export function useServiceStatus(projects: LinkedProject[]): Record<string, ServiceState> {
  const [states, setStates] = useState<Record<string, ServiceState>>({});

  useEffect(() => {
    let active = true;

    async function probe(project: LinkedProject): Promise<[string, ServiceState]> {
      if (!project.url) return [project.id, "stopped"];
      try {
        await fetch(project.url, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
        return [project.id, "running"];
      } catch {
        return [project.id, "stopped"];
      }
    }

    async function check() {
      const results = await Promise.all(projects.filter((p) => p.url).map(probe));
      if (active) setStates(Object.fromEntries(results));
    }

    void check();
    const timer = setInterval(() => void check(), POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [projects]);

  return states;
}
