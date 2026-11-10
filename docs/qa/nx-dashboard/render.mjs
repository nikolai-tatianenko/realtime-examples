// Renders the terminal captures (HTML from tui-capture.py) to PNG.
// Usage: node docs/qa/nx-dashboard/render.mjs <capture-dir> <out-dir> <name...>
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const [from, to, ...names] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 2000, height: 1200 } });
for (const name of names) {
  await page.goto(pathToFileURL(join(from, `${name}.html`)).href);
  const pre = page.locator("pre");
  await pre.screenshot({ path: join(to, `${name}.png`) });
  console.log(join(to, `${name}.png`));
}
await browser.close();
