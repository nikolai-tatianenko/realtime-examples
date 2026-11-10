import type { NextConfig } from "next";

const config: NextConfig = {
  // `next dev` would otherwise write an AGENTS.md into the app on every run.
  agentRules: false,
  // `pnpm dev` serves every app from a named `*.localhost` host through portless; Next blocks dev resources
  // (HMR, chunks) requested from a host it does not know.
  allowedDevOrigins: ["*.localhost", "127.0.0.1"],
  // The e2e suite builds into its own folder, so its test build never replaces the normal one in `.next`.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // The shared contracts ship as TypeScript source.
  transpilePackages: ["@realtime/protocol"],
  // Next inlines only variables it knows at build time. Declaring the flag (empty when unset) turns the
  // `window.__workspace` check into `"" === "1"`, so the bundle of a normal build has no trace of it.
  env: { NEXT_PUBLIC_E2E: process.env.NEXT_PUBLIC_E2E ?? "" },
};

export default config;
