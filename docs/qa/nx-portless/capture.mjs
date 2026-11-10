// Captures the hub (demo gallery) at two viewports, after the live status checks settle.
// Usage: node docs/qa/nx-portless/capture.mjs <hub-url> <out-dir>
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const [url = "http://localhost:3200/", outDir = "docs/qa/nx-portless/after"] = process.argv.slice(2);
const VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "phone-390", width: 390, height: 844 },
];

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
try {
  for (const vp of VIEWPORTS) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    await page.goto(url, { waitUntil: "networkidle" });
    // The tally says "Checking..." until every demo has been probed once.
    await page
      .waitForFunction(
        () => !/Checking/.test(document.querySelector("[data-test-id=tally]")?.textContent ?? ""),
        null,
        { timeout: 20_000 },
      )
      .catch(() => {});
    await page.waitForTimeout(500);
    const file = join(outDir, `hub-${vp.name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    console.log(
      `${file}  (${await page
        .locator("[data-test-id=tally]")
        .textContent()
        .catch(() => "no tally")})`,
    );
    if (vp === VIEWPORTS[0]) {
      const links = await page
        .locator("a[data-test-id^=open-]")
        .evaluateAll((as) => as.map((a) => a.getAttribute("href")));
      console.log(`  demo links: ${links.join(" ")}`);
    }
    await page.close();
  }
} finally {
  await browser.close();
}
