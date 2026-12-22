import type { NextConfig } from "next";

const config: NextConfig = {
  // headless Chromium for PDF rendering must not be bundled
  serverExternalPackages: ["@sparticuz/chromium", "playwright-core"],
  outputFileTracingIncludes: { "/api/**": ["./node_modules/@sparticuz/chromium/bin/**"] },
};
export default config;
