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
      // Measured 2026-11-11 (with the whiteboard features): lines 97.65, statements 96.22, functions 95.57, branches 91.81.
      thresholds: { lines: 96, statements: 95, functions: 93, branches: 90 },
    },
  },
});
