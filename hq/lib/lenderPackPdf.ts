/**
 * Lender pack PDF assembly (pdf-lib): an image agreement becomes an A4 page, a PDF agreement is appended page by page,
 * and every agreement page gets a small footer stamp (pack name, page n / N). Unit-tested.
 */
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { sniffType } from "./lenderPack";

/** The agreement as PDF pages: a PDF as is, an image placed on A4 portrait (landscape images rotate the page). */
export async function agreementAsPdf(bytes: Uint8Array): Promise<PDFDocument> {
  const type = sniffType(bytes);
  if (!type) throw new Error("The uploaded agreement isn't a PDF, JPG or PNG");
  if (type === "application/pdf") return PDFDocument.load(bytes, { ignoreEncryption: true });
  const doc = await PDFDocument.create();
  const img = type === "image/png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  const A4: [number, number] = img.width > img.height ? [841.89, 595.28] : [595.28, 841.89];
  const page = doc.addPage(A4);
  const m = 28;
  const scale = Math.min((A4[0] - 2 * m) / img.width, (A4[1] - 2 * m - 16) / img.height);
  const w = img.width * scale, h = img.height * scale;
  page.drawImage(img, { x: (A4[0] - w) / 2, y: (A4[1] - h) / 2 + 8, width: w, height: h });
  return doc;
}
export async function countAgreementPages(bytes: Uint8Array | null): Promise<number> {
  return bytes ? (await agreementAsPdf(bytes)).getPageCount() : 0;
}

/** Pack pages (rendered HTML) + agreement pages, each agreement page stamped "<label> · page n / N". */
export async function assemblePack(packPdf: Uint8Array, agreement: Uint8Array | null, label: string): Promise<Uint8Array> {
  const out = await PDFDocument.load(packPdf);
  const first = out.getPageCount();
  if (agreement) {
    const src = await agreementAsPdf(agreement);
    const pages = await out.copyPages(src, src.getPageIndices());
    const font = await out.embedFont(StandardFonts.Helvetica);
    const total = first + pages.length;
    pages.forEach((p, i) => {
      out.addPage(p);
      const text = ascii(`${label} - signed agreement - page ${first + i + 1} / ${total}`);
      const { width } = p.getSize();
      const size = 7.5, tw = font.widthOfTextAtSize(text, size);
      p.drawRectangle({ x: width - tw - 22, y: 6, width: tw + 12, height: 13, color: rgb(1, 1, 1), opacity: 0.85 });
      p.drawText(text, { x: width - tw - 16, y: 10, size, font, color: rgb(0.29, 0.35, 0.32) });
    });
  }
  out.setTitle(label);
  out.setProducer("Plus One HQ");
  return out.save();
}
/** Standard PDF fonts only encode Latin-1; keep the stamp to plain characters. */
const ascii = (s: string) => s.normalize("NFKD").replace(/[^\x20-\x7E]/g, "");

