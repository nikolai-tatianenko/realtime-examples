import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    setupFiles: ["./src/setupTests.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/setupTests.ts"],
      reporter: ["text-summary", "json-summary", "lcov"],
      reportsDirectory: "coverage",
      // Measured 2026-11-10: lines 98.95, statements 97.18, functions 95.89, branches 92.02.
      thresholds: { lines: 96, statements: 95, functions: 93, branches: 90 },
    },
  },
});
