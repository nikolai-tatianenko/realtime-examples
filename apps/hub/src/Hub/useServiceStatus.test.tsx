import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LinkedProject } from "../projects";
import { useServiceStatus } from "./useServiceStatus";

const project = (id: string, url?: string): LinkedProject => ({
  id,
  title: id,
  summary: "",
  proves: "",
  pattern: "crdt",
  tech: [],
  source: [],
  status: url ? "ready" : "planned",
  url,
});

// Stable references: the hook restarts its polling whenever the array it is given changes.
const planned = [project("later")];
const single = [project("a", "http://localhost:1/")];

const flush = () => act(async () => void (await Promise.resolve()));

// Only the polling interval is faked: faking every timer fights with React's act().
beforeEach(() => vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useServiceStatus", () => {
  it("marks a demo running when its server answers and stopped when it does not", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        url.includes("up") ? Promise.resolve(new Response()) : Promise.reject(new TypeError("refused")),
      ),
    );
    const projects = [project("a", "http://localhost:1/up"), project("b", "http://localhost:2/down")];

    const { result } = renderHook(() => useServiceStatus(projects));
    await flush();

    expect(result.current).toEqual({ a: "running", b: "stopped" });
  });

  it("does not probe a project that has no URL", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response()));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useServiceStatus(planned));
    await flush();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current).toEqual({});
  });

  it("notices when a demo is started or stopped, without a reload", async () => {
    let up = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => (up ? Promise.resolve(new Response()) : Promise.reject(new TypeError("refused")))),
    );
    const projects = [project("a", "http://localhost:1/")];

    const { result } = renderHook(() => useServiceStatus(projects));
    await flush();
    expect(result.current.a).toBe("stopped");

    up = true;
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    await flush();
    expect(result.current.a).toBe("running");
  });

  it("stops polling when the page goes away", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response()));
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = renderHook(() => useServiceStatus(single));
    await flush();
    unmount();
    const calls = fetchMock.mock.calls.length;
    vi.advanceTimersByTime(20000);
    await flush();

    expect(fetchMock.mock.calls.length).toBe(calls);
  });
});
