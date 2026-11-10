import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/setupTests.ts"],
      reporter: ["text-summary", "json-summary", "lcov"],
      reportsDirectory: "coverage",
      // Measured 2026-11-10: lines 82.35, statements 82.22, functions 75, branches 56.
      thresholds: { lines: 80, statements: 80, functions: 73, branches: 54 },
    },
  },
});
