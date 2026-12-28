import type { NextConfig } from "next";

const config: NextConfig = {
  // headless Chromium for PDF rendering must not be bundled
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  // the compressed Chromium build is read from disk at runtime, so file tracing can't see it
  outputFileTracingIncludes: {
    "/api/**/*": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
};
export default config;
