import { BOARD_LIMITS, type Shape } from "@realtime/protocol";
import { useCallback, useState } from "react";
import { copy } from "../copy";
import { boardToJson, contentBounds, downloadBlob, parseBoardJson, shapesToSvg, svgToPng } from "./exportBoard";
import type { ExportKind, FileStatus } from "./Toolbar";

/** The board surface colour of the current theme, read when asked (never during render). */
function surfaceColor(): string {
  return getComputedStyle(document.documentElement).getPropertyValue("--surface").trim() || "#ffffff";
}

/**
 * Export and import of the board as a file. `shapes` are the validated shapes on the board; `importShapes` adds shapes
 * under new ids in one undo step and returns how many fit, or `"doc-full"` when the shared document cannot take them.
 * Reports the outcome as a `status` for the controls.
 */
export function useFileTransfer(
  shapes: readonly Shape[],
  importShapes: (shapes: readonly Shape[]) => number | "doc-full",
) {
  const [status, setStatus] = useState<FileStatus>(null);

  const exportAs = useCallback(
    async (kind: ExportKind) => {
      try {
        if (kind === "json") {
          downloadBlob("board.json", new Blob([boardToJson(shapes)], { type: "application/json" }));
        } else {
          const svg = shapesToSvg(shapes, surfaceColor());
          const bounds = contentBounds(shapes);
          if (!svg || !bounds) return setStatus({ kind: "error", text: copy.exportEmpty });
          downloadBlob(
            kind === "svg" ? "board.svg" : "board.png",
            kind === "svg" ? new Blob([svg], { type: "image/svg+xml" }) : await svgToPng(svg, bounds),
          );
        }
        setStatus(null);
      } catch {
        setStatus({ kind: "error", text: copy.exportFailed });
      }
    },
    [shapes],
  );

  const importFile = useCallback(
    async (file: { size: number; text(): Promise<string> }) => {
      if (file.size > BOARD_LIMITS.maxDocBytes) {
        return setStatus({ kind: "error", text: copy.importErrors["too-large"] });
      }
      let text: string;
      try {
        text = await file.text();
      } catch {
        return setStatus({ kind: "error", text: copy.importErrors["invalid-json"] });
      }
      const result = parseBoardJson(text);
      if (!result.ok) return setStatus({ kind: "error", text: copy.importErrors[result.reason] });
      const added = importShapes(result.shapes);
      if (added === "doc-full") return setStatus({ kind: "error", text: copy.importErrors["doc-full"] });
      setStatus({ kind: "ok", text: copy.imported(added, result.skipped, result.shapes.length - added) });
    },
    [importShapes],
  );

  return { status, exportAs, importFile };
}
