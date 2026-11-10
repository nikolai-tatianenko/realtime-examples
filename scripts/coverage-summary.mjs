// Prints one coverage line per project after `pnpm coverage` (reads each project's coverage/coverage-summary.json).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { devApps, ROOT } from "./dev-apps.mjs";

const libs = ["packages/protocol", "packages/collab-editor", "packages/whiteboard"];
const dirs = [...devApps().map((app) => app.dir), ...libs];
const keys = ["lines", "statements", "functions", "branches"];
const rows = [];
for (const dir of dirs) {
  const file = join(ROOT, dir, "coverage", "coverage-summary.json");
  if (!existsSync(file)) continue;
  const total = JSON.parse(readFileSync(file, "utf8")).total;
  rows.push([dir, ...keys.map((key) => total[key].pct.toFixed(1))]);
}
if (!rows.length) {
  console.error("No coverage yet: run pnpm coverage first.");
  process.exit(1);
}
const header = ["project", ...keys];
const width = header.map((_, i) => Math.max(...[header, ...rows].map((row) => String(row[i]).length)));
for (const row of [header, ...rows])
  console.log(
    row
      .map((cell, i) => String(cell).padEnd(width[i]))
      .join("  ")
      .trimEnd(),
  );
