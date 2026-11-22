import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end suite for the workspace app. The global setup starts a doc-server and a production build of
 * workspace-web (see e2e/support/stack.ts); every test opens its own browser contexts, one per user.
 */
export default defineConfig({
  testDir: "e2e",
  // The load test (`pnpm e2e:perf`) is timing-sensitive, so it stays out of the default run and CI.
  testMatch: process.env.E2E_PERF ? /perf\.spec\.ts$/ : undefined,
  testIgnore: process.env.E2E_PERF ? undefined : /perf\.spec\.ts$/,
  outputDir: "test-results",
  globalSetup: "./e2e/support/global-setup.ts",
  // Retries would hide flakes; a flaky test is fixed at the root instead.
  retries: 0,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    testIdAttribute: "data-test-id",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
