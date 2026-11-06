import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, getRoom } from "./api";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("getRoom", () => {
  it("returns the room the server reports", async () => {
    const room = { id: "plan", name: "Plan", online: 1, updatedAt: "2026-01-01T00:00:00.000Z" };
    fetchMock.mockResolvedValue(new Response(JSON.stringify(room)));
    await expect(getRoom("plan")).resolves.toEqual(room);
    expect(fetchMock.mock.calls[0]![0]).toBe("http://127.0.0.1:8090/rooms/plan");
  });

  it("returns null for a workspace the server does not know (404)", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "not found" }), { status: 404 }));
    await expect(getRoom("nope")).resolves.toBeNull();
  });

  it("treats a body that is not JSON as an error, not as a missing workspace", async () => {
    fetchMock.mockResolvedValue(new Response("<html>bad gateway</html>", { status: 200 }));
    await expect(getRoom("plan")).rejects.toBeInstanceOf(ApiError);
  });

  it("treats a JSON body of the wrong shape as an error", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: 7 })));
    await expect(getRoom("plan")).rejects.toBeInstanceOf(ApiError);
  });

  it("treats a server failure as an error", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 500 }));
    await expect(getRoom("plan")).rejects.toBeInstanceOf(ApiError);
  });
});
