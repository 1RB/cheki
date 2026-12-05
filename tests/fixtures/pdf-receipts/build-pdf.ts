/**
 * Builds a tiny one-page PDF from positioned text, for parser tests that go
 * through real PDF text extraction (unpdf). Every value is synthetic.
 *
 * Each item is drawn with Helvetica at (x, y) in points; y grows upwards
 * from the bottom of an A4 page, as in PDF itself.
 */
export interface PdfTextItem {
  x: number;
  y: number;
  text: string;
}

function esc(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export function buildPdf(items: PdfTextItem[]): Buffer {
  const content = items.map((i) => `BT /F1 10 Tf ${i.x} ${i.y} Td (${esc(i.text)}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/**
 * Lay out "Label:" / value rows the way the Hijra / Rammis receipt does:
 * labels at x=60, values at x=250, one row every 16 points.
 */
export function receiptPdf(header: string[], company: [string, string, string, string][], rows: [string, string][], footer: string[] = []): Buffer {
  const items: PdfTextItem[] = [];
  let y = 800;
  for (const h of header) {
    items.push({ x: 60, y, text: h });
    y -= 16;
  }
  y -= 40;
  for (const [l1, v1, l2, v2] of company) {
    items.push({ x: 60, y, text: l1 }, { x: 150, y, text: v1 }, { x: 320, y, text: l2 }, { x: 400, y, text: v2 });
    y -= 16;
  }
  y -= 40;
  items.push({ x: 60, y, text: "Payment Details" });
  y -= 16;
  for (const [label, value] of rows) {
    items.push({ x: 60, y, text: label });
    if (value) items.push({ x: 250, y, text: value });
    y -= 16;
  }
  y -= 40;
  for (const f of footer) {
    items.push({ x: 60, y, text: f });
    y -= 16;
  }
  return buildPdf(items);
}
