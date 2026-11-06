import type { NextConfig } from "next";

const config: NextConfig = {
  // `next dev` would otherwise write an AGENTS.md into the app on every run.
  agentRules: false,
  // The protocol package ships TypeScript source; Next compiles it with the app.
  transpilePackages: ["@realtime/protocol"],
};

export default config;
