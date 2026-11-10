import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/setupTests.ts"],
      reporter: ["text-summary", "json-summary", "lcov"],
      reportsDirectory: "coverage",
      // Measured 2026-11-10: lines 82.5, statements 76.59, functions 80, branches 50.
      thresholds: { lines: 80, statements: 74, functions: 78, branches: 48 },
    },
  },
});
