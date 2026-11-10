// Builds contact-sheet.png: the hub before and after, side by side, one row per viewport.
// Usage: node docs/qa/nx-portless/contact-sheet.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const dir = dirname(fileURLToPath(import.meta.url));
const img = (path) => `data:image/png;base64,${readFileSync(join(dir, path)).toString("base64")}`;
const ROWS = [
  { label: "Hub, desktop 1440x900, light, en, all demos running", file: "hub-desktop-1440.png", width: 640 },
  { label: "Hub, phone 390x844, light, en, all demos running", file: "hub-phone-390.png", width: 300 },
];
const cell = (title, src, width) =>
  `<figure><figcaption>${title}</figcaption><img src="${src}" style="width:${width}px"></figure>`;
const html = `<!doctype html><meta charset="utf-8"><style>
  body { margin: 24px; font: 14px system-ui, sans-serif; background: #fff; color: #151a35; }
  h1 { font-size: 20px; margin: 0 0 4px; } p { margin: 0 0 20px; color: #565d7c; }
  .row { margin-bottom: 28px; } .row h2 { font-size: 15px; margin: 0 0 8px; }
  .pair { display: flex; gap: 24px; align-items: flex-start; }
  figure { margin: 0; } figcaption { font-weight: 600; margin-bottom: 6px; }
  img { border: 1px solid #d6d9e8; display: block; }
</style>
<h1>realtime-examples: Nx + portless, hub before and after</h1>
<p>Before: feat/modern-stack (Turbo, fixed ports, flat list). After: feat/nx-portless (Nx, portless names, grouped by
realtime pattern, tech chips, source links). After was served on a test proxy port 1356; the default is 1355.</p>
${ROWS.map(
  (r) =>
    `<div class="row"><h2>${r.label}</h2><div class="pair">${cell("Before (localhost:3200)", img(`before/${r.file}`), r.width)}${cell("After (hub.localhost)", img(`after/${r.file}`), r.width)}</div></div>`,
).join("")}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
await page.setContent(html, { waitUntil: "load" });
await page.screenshot({ path: join(dir, "contact-sheet.png"), fullPage: true });
await browser.close();
console.log(join(dir, "contact-sheet.png"));
