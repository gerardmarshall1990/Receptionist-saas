import { PDFDocument } from "pdf-lib";

export async function mergePdfs(bufs: Buffer[]): Promise<Buffer> {
  const out = await PDFDocument.create();
  for (const b of bufs) {
    const doc = await PDFDocument.load(b);
    for (const p of await out.copyPages(doc, doc.getPageIndices())) out.addPage(p);
  }
  return Buffer.from(await out.save());
}
