import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/setupTests.ts"],
      reporter: ["text-summary", "json-summary", "lcov"],
      reportsDirectory: "coverage",
      // Measured 2026-11-10: lines 98.05, statements 96.32, functions 96, branches 89.36.
      thresholds: { lines: 96, statements: 94, functions: 94, branches: 87 },
    },
  },
});
