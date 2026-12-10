export interface PdfImagePage {
  jpegBytes: Uint8Array;
  width: number;
  height: number;
}

export interface PdfDocumentMeta {
  signature?: string;
  operation?: string;
  creator?: string;
}

function escapePdfString(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * Pure deterministic PDF 1.4 multi-page writer embedding JPEG streams via /DCTDecode
 * and a standard /Info dictionary carrying the hard-coded LabCut platform signature.
 */
export function buildMultiPagePdf(
  pages: PdfImagePage[],
  meta: PdfDocumentMeta = {}
): Uint8Array<ArrayBuffer> {
  if (pages.length === 0) {
    throw new Error('É necessário ao menos uma imagem para gerar o PDF.');
  }

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let byteLength = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    byteLength += bytes.length;
  };

  const pushStr = (str: string) => {
    pushBytes(encoder.encode(str));
  };

  // PDF 1.4 header + binary comment marker
  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  const pageObjIds: number[] = [];
  for (let i = 0; i < pages.length; i++) {
    pageObjIds.push(3 + i * 3);
  }

  // Object 1: Catalog
  offsets[1] = byteLength;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Object 2: Pages
  offsets[2] = byteLength;
  pushStr(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`
  );

  const MAX_PT = 595.28; // Standard A4 width in PDF points (72 dpi)

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const safeW = Math.max(1, Math.round(page.width));
    const safeH = Math.max(1, Math.round(page.height));
    const scale = MAX_PT / Math.max(safeW, safeH);
    const ptW = Number((safeW * scale).toFixed(2));
    const ptH = Number((safeH * scale).toFixed(2));

    const pageObjId = 3 + i * 3;
    const imgObjId = 4 + i * 3;
    const contentObjId = 5 + i * 3;
    const imgName = `Im${i + 1}`;

    offsets[pageObjId] = byteLength;
    pushStr(
      `${pageObjId} 0 obj\n` +
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] ` +
        `/Resources << /XObject << /${imgName} ${imgObjId} 0 R >> >> ` +
        `/Contents ${contentObjId} 0 R >>\nendobj\n`
    );

    offsets[imgObjId] = byteLength;
    pushStr(
      `${imgObjId} 0 obj\n` +
        `<< /Type /XObject /Subtype /Image /Width ${safeW} /Height ${safeH} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode ` +
        `/Length ${page.jpegBytes.length} >>\nstream\n`
    );
    pushBytes(page.jpegBytes);
    pushStr('\nendstream\nendobj\n');

    const contentStream = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/${imgName} Do\nQ\n`;
    const contentBytes = encoder.encode(contentStream);
    offsets[contentObjId] = byteLength;
    pushStr(
      `${contentObjId} 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`
    );
    pushBytes(contentBytes);
    pushStr('endstream\nendobj\n');
  }

  // Final Object: Standard PDF Document /Info metadata with hard-coded LabCut signature
  const infoObjId = 3 + pages.length * 3;
  const sig = escapePdfString(meta.signature || 'labcut');
  const op = escapePdfString(meta.operation || 'nobg');
  const creator = escapePdfString(meta.creator || 'LabCut');
  offsets[infoObjId] = byteLength;
  pushStr(
    `${infoObjId} 0 obj\n` +
      `<< /Creator (${creator}) /Producer (${creator} - signature: ${sig}) ` +
      `/Subject (Exportado via ${creator} | signature=${sig} | op=${op}) ` +
      `/Keywords (${sig}, ${op}) >>\nendobj\n`
  );

  const totalObjects = infoObjId;
  const xrefOffset = byteLength;

  pushStr(`xref\n0 ${totalObjects + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let id = 1; id <= totalObjects; id++) {
    const off = String(offsets[id] ?? 0).padStart(10, '0');
    pushStr(`${off} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R /Info ${infoObjId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const out = new Uint8Array(new ArrayBuffer(byteLength));
  let cursor = 0;
  for (const c of chunks) {
    out.set(c, cursor);
    cursor += c.length;
  }
  return out;
}
