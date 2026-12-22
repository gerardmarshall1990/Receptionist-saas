import "server-only";
import type { Browser } from "playwright-core";

/**
 * HTML -> PDF with headless Chromium.
 * Vercel: @sparticuz/chromium. Locally: CHROMIUM_PATH, or Playwright's bundled browser.
 */
let browserP: Promise<Browser> | null = null;

async function browser(): Promise<Browser> {
  if (browserP) {
    const b = await browserP.catch(() => null);
    if (b?.isConnected()) return b;
  }
  browserP = (async () => {
    const { chromium } = await import("playwright-core");
    if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
      const sparticuz = (await import("@sparticuz/chromium")).default;
      return chromium.launch({ args: sparticuz.args, executablePath: await sparticuz.executablePath(), headless: true });
    }
    return chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, args: ["--no-sandbox"] });
  })();
  return browserP;
}

export async function htmlToPdf(html: string, format: "A4" | "A5" = "A4"): Promise<Buffer> {
  const b = await browser();
  const page = await b.newPage();
  try {
    await page.setContent(html, { waitUntil: "load", timeout: 45000 });
    await page.evaluate(async () => { await document.fonts.ready; });
    const pdf = await page.pdf({ format, printBackground: true, preferCSSPageSize: true });
    return Buffer.from(pdf);
  } finally {
    await page.close();
  }
}
