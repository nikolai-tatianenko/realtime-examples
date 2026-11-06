import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copy } from "../copy";
import { useWorkspaces } from "./useWorkspaces";

const room = (id: string, over = {}) => ({
  id,
  name: `Room ${id}`,
  online: 0,
  updatedAt: "2026-11-05T10:00:00.000Z",
  ...over,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("useWorkspaces", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("loads the rooms from the server", async () => {
    fetchMock.mockResolvedValue(json({ rooms: [room("a")] }));
    const { result } = renderHook(() => useWorkspaces());

    expect(result.current.loaded).toBe(false);
    await waitFor(() => expect(result.current.rooms).toEqual([room("a")]));
    expect(result.current.loaded).toBe(true);
    expect(result.current.error).toBeNull();
    expect(fetchMock.mock.calls[0]![0]).toBe("http://127.0.0.1:8090/rooms");
  });

  it("refreshes every 3 seconds so presence stays live", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(json({ rooms: [room("a", { online: 1 })] }));
    fetchMock.mockResolvedValue(json({ rooms: [room("a", { online: 2 })] }));
    const { result } = renderHook(() => useWorkspaces());
    await act(async () => {});
    expect(result.current.rooms[0]!.online).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2900);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(result.current.rooms[0]!.online).toBe(2);
  });

  it("explains in plain English when the server is down, and recovers on retry", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const { result } = renderHook(() => useWorkspaces());
    await waitFor(() => expect(result.current.error).toBe(copy.serverDown));
    expect(result.current.loaded).toBe(true);

    fetchMock.mockResolvedValue(json({ rooms: [room("a")] }));
    act(() => result.current.retry());

    await waitFor(() => expect(result.current.rooms).toHaveLength(1));
    expect(result.current.error).toBeNull();
  });

  it("treats an error status from the server as the server being unavailable", async () => {
    fetchMock.mockResolvedValue(json({ error: "boom" }, 500));
    const { result } = renderHook(() => useWorkspaces());

    await waitFor(() => expect(result.current.error).toBe(copy.serverDown));
  });

  it("creates a room, lists it at once, and passes the name to the server", async () => {
    fetchMock.mockResolvedValueOnce(json({ rooms: [] }));
    const { result } = renderHook(() => useWorkspaces());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    fetchMock.mockResolvedValue(json(room("team-plan", { name: "Team Plan" }), 201));

    await act(async () => {
      await result.current.create("Team Plan");
    });

    expect(result.current.rooms.map((r) => r.id)).toEqual(["team-plan"]);
    const [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe("http://127.0.0.1:8090/rooms");
    expect(init).toMatchObject({ method: "POST", body: JSON.stringify({ name: "Team Plan" }) });
  });

  it("rejects with the server's own message when it refuses to create", async () => {
    fetchMock.mockResolvedValueOnce(json({ rooms: [] }));
    const { result } = renderHook(() => useWorkspaces());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    fetchMock.mockResolvedValue(json({ error: "Too many workspaces." }, 507));

    await expect(result.current.create("X")).rejects.toThrow("Too many workspaces.");
    expect(result.current.rooms).toEqual([]);
  });
});
