import type { NextConfig } from "next";

const config: NextConfig = {
  // The protocol package ships TypeScript source; Next compiles it with the app.
  transpilePackages: ["@realtime/protocol"],
};

export default config;
