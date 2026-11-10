import { act, renderHook } from "@testing-library/react";
import type { Shape } from "@realtime/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as exportBoard from "./exportBoard";
import { useFileTransfer } from "./useFileTransfer";

const shape: Shape = { id: "a", type: "rect", x: 0, y: 0, w: 10, h: 10, color: "#4277ee", z: 1 };
const file = (text: string) => ({ size: text.length, text: async () => text });

beforeEach(() => vi.restoreAllMocks());

describe("useFileTransfer", () => {
  it("imports a valid file through the board and reports what was added and skipped", async () => {
    const importShapes = vi.fn((s: readonly Shape[]) => s.length);
    const { result } = renderHook(() => useFileTransfer([], importShapes));
    const body = JSON.stringify({ shapes: [{ ...shape, id: undefined }, { type: "bad" }] });
    await act(() => result.current.importFile(file(body)));
    expect(importShapes).toHaveBeenCalledTimes(1);
    expect(importShapes.mock.calls[0]![0]).toHaveLength(1);
    expect(result.current.status).toEqual({ kind: "ok", text: "Imported 1 shape, skipped 1 invalid" });
  });

  it("writes nothing for an invalid file and says why", async () => {
    const importShapes = vi.fn(() => 0);
    const { result } = renderHook(() => useFileTransfer([], importShapes));
    await act(() => result.current.importFile(file("{nope")));
    expect(importShapes).not.toHaveBeenCalled();
    expect(result.current.status).toMatchObject({ kind: "error", text: "That file is not valid JSON" });
  });

  it("refuses an oversized file without reading it", async () => {
    const importShapes = vi.fn(() => 0);
    const text = vi.fn(async () => "[]");
    const { result } = renderHook(() => useFileTransfer([], importShapes));
    await act(() => result.current.importFile({ size: 9 * 1024 * 1024, text }));
    expect(text).not.toHaveBeenCalled();
    expect(result.current.status).toMatchObject({ kind: "error", text: "That file is too large to import" });
  });

  it("tells how many shapes did not fit", async () => {
    const importShapes = vi.fn(() => 0);
    const { result } = renderHook(() => useFileTransfer([], importShapes));
    await act(() => result.current.importFile(file(JSON.stringify([{ ...shape, id: undefined }]))));
    expect(result.current.status?.text).toBe("Imported 0 shapes, 1 did not fit on the board");
  });

  it("says so when the board refuses the import as too large for the shared document", async () => {
    const importShapes = vi.fn((): number | "doc-full" => "doc-full");
    const { result } = renderHook(() => useFileTransfer([], importShapes));
    await act(() => result.current.importFile(file(JSON.stringify([{ ...shape, id: undefined }]))));
    expect(importShapes).toHaveBeenCalledTimes(1);
    expect(result.current.status).toEqual({
      kind: "error",
      text: "That file would make this board larger than the server can hold. Nothing was imported",
    });
  });

  it("downloads JSON and SVG of the board, and reports an empty SVG export", async () => {
    const download = vi.spyOn(exportBoard, "downloadBlob").mockImplementation(() => {});
    const { result } = renderHook(() => useFileTransfer([shape], vi.fn()));
    await act(() => result.current.exportAs("json"));
    await act(() => result.current.exportAs("svg"));
    expect(download.mock.calls.map((c) => c[0])).toEqual(["board.json", "board.svg"]);
    const empty = renderHook(() => useFileTransfer([], vi.fn()));
    await act(() => empty.result.current.exportAs("svg"));
    expect(empty.result.current.status).toMatchObject({ kind: "error" });
    expect(download).toHaveBeenCalledTimes(2);
  });
});
