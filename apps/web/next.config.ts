import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false,
  // The "N" badge would show in client demonstrations.
  devIndicators: false,
  turbopack: { root: path.resolve(__dirname, "../..") },
  allowedDevOrigins: ["localhost", "127.0.0.1"],
  // The browser talks only to this app; API calls are passed on from here.
  rewrites: async () => [{ source: "/api/:path*", destination: `${process.env.API_URL ?? "http://127.0.0.1:4000"}/api/:path*` }],
};
export default config;
