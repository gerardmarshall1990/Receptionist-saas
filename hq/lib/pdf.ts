import "server-only";
import type { Browser } from "puppeteer-core";

/**
 * HTML -> PDF with headless Chromium through puppeteer-core.
 * Vercel / Lambda: the serverless build from @sparticuz/chromium (unpacked to /tmp on first use).
 * Locally: CHROMIUM_PATH, or set USE_SPARTICUZ=1 to test the serverless build.
 * The browser is reused across requests while the function instance stays warm.
 */
let browserP: Promise<Browser> | null = null;

async function launch(): Promise<Browser> {
  const puppeteer = (await import("puppeteer-core")).default;
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.USE_SPARTICUZ) {
    const chromium = (await import("@sparticuz/chromium")).default;
    return puppeteer.launch({
      args: chromium.args,
      executablePath: await chromium.executablePath(),
      headless: true,
      defaultViewport: { width: 794, height: 1123 },
    });
  }
  const executablePath = process.env.CHROMIUM_PATH;
  if (!executablePath) throw new Error("Set CHROMIUM_PATH to a Chrome/Chromium binary to render PDFs locally");
  return puppeteer.launch({ executablePath, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
}

async function browser(): Promise<Browser> {
  if (browserP) {
    const b = await browserP.catch(() => null);
    if (b?.connected) return b;
  }
  browserP = launch();
  browserP.catch(() => { browserP = null; });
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
    await page.close().catch(() => {});
  }
}
