import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    setupFiles: ["./src/setupTests.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      // src/app holds the Next.js route shells (layout, pages), built by Next and covered by the build, not by Vitest.
      exclude: ["src/**/*.test.{ts,tsx}", "src/setupTests.ts", "src/app/**"],
      reporter: ["text-summary", "json-summary", "lcov"],
      reportsDirectory: "coverage",
      // Measured 2026-11-11, route shells excluded: lines 100, statements 99.11, functions 100, branches 89.06.
      thresholds: { lines: 95, statements: 95, functions: 96, branches: 87 },
    },
  },
});
