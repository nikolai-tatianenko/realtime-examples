import type { NextConfig } from "next";

const config: NextConfig = {
  // `next dev` would otherwise write an AGENTS.md into the app on every run.
  agentRules: false,
  // `pnpm dev` serves every app from a named `*.localhost` host through portless; Next blocks dev resources
  // (HMR, chunks) requested from a host it does not know.
  allowedDevOrigins: ["*.localhost", "127.0.0.1"],
  // The protocol package ships TypeScript source; Next compiles it with the app.
  transpilePackages: ["@realtime/protocol"],
};

export default config;
