import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    setupFiles: ["./src/setupTests.ts"],
    // Several tests render the whole 26 x 100 grid (2 600 inputs). That takes about a second alone and several under
    // coverage on a busy machine, so the 5 s default fails them for reasons that have nothing to do with the code.
    testTimeout: 30_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      // src/app holds the Next.js route shells (layout, page), built by Next and covered by the build, not by Vitest.
      exclude: ["src/**/*.test.{ts,tsx}", "src/setupTests.ts", "src/app/**"],
      reporter: ["text-summary", "json-summary", "lcov"],
      reportsDirectory: "coverage",
      // Measured 2026-11-10: lines 98.11, statements 98.27, functions 94.73, branches 93.33.
      thresholds: { lines: 96, statements: 96, functions: 92, branches: 91 },
    },
  },
});
