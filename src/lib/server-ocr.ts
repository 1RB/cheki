import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { detectBankFromUrl, isUrl } from "./adapters/url-detector";
import { readQrPayload } from "./qr/chain";

/**
 * Decode a QR code from an image buffer.
 *
 * Many Ethiopian receipts (Awash, CBE, etc.) embed a QR code that contains
 * the share URL or a reference number. Decoding it is faster and more accurate
 * than OCR and avoids ambiguous characters (0 vs O).
 */
/**
 * Largest image (in pixels) sharp will decode. sharp's default is about 268 MP,
 * so a small "pixel bomb" PNG could need around 1 GB of RAM to decode. 40 MP
 * covers any phone camera.
 */
export const MAX_INPUT_PIXELS = 40_000_000;

/** JPEG, PNG or WebP by magic bytes. Other formats never reach libvips. */
export function isSupportedImage(buffer: Buffer): boolean {
  if (buffer.length < 12) return false;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true; // JPEG
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true; // PNG
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return true; // WebP
  return false;
}

type ReadBarcodes = (typeof import("zxing-wasm/reader"))["readBarcodes"];
let zxing: Promise<ReadBarcodes | null> | undefined;

/**
 * ZXing's reader (C++ compiled to WebAssembly), started once per instance.
 * The .wasm file is read from disk: left alone, the package downloads it from
 * a public CDN. next.config.ts puts the file in this route's bundle. Null
 * when it cannot start, and jsQR reads the image instead.
 */
function loadZxing(): Promise<ReadBarcodes | null> {
  zxing ??= (async () => {
    const [{ prepareZXingModule, readBarcodes }, file] = await Promise.all([
      import("zxing-wasm/reader"),
      readFile(join(process.cwd(), "node_modules/zxing-wasm/dist/reader/zxing_reader.wasm")),
    ]);
    await prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(file).buffer }, fireImmediately: true });
    return readBarcodes;
  })().catch((e: unknown) => {
    console.error("zxing-wasm did not start, reading QR codes with jsQR:", e instanceof Error ? e.message : "unknown error");
    return null;
  });
  return zxing;
}

/**
 * The longer side the image is read at. A phone screenshot (up to 2400 px) is
 * read as it is: shrinking it is what made small codes unreadable.
 */
const MIN_EDGE = 1200;
const MAX_EDGE = 2400;

/**
 * True for a picture with more fine detail than one of MIN_EDGE could hold.
 * ZXing's time grows with the number of things that look like the corner of a
 * code, and thousands drawn 1 pixel fine took over 40 s of CPU at full size.
 * Such a picture is read at the small size instead, like one full of static.
 *
 * Counts light-to-dark swings along every row, by the rules ZXing sees them:
 * its own grey value, and a contrast of at least 24.
 */
const MIN_SWING = 24;
const MAX_SWINGS = (MIN_EDGE * MIN_EDGE) / 2;
function isTooFine(pixels: Uint8ClampedArray, width: number, height: number): boolean {
  let swings = 0;
  for (let y = 0, i = 0; y < height && swings <= MAX_SWINGS; y++) {
    let peak = -1; // the lightest (or darkest) grey since the last swing
    let rising = true;
    for (let x = 0; x < width; x++, i += 4) {
      const grey = (306 * pixels[i] + 601 * pixels[i + 1] + 117 * pixels[i + 2]) >> 10;
      if (peak < 0 || (rising ? grey > peak : grey < peak)) peak = grey;
      else if (Math.abs(grey - peak) >= MIN_SWING) {
        swings++;
        rising = !rising;
        peak = grey;
      }
    }
  }
  return swings > MAX_SWINGS;
}

/** True when the text is a receipt link or a reference cheki can read. */
function isReceiptQr(text: string): boolean {
  return Boolean((isUrl(text) && detectBankFromUrl(text)) || parseQrReference(text));
}

/**
 * The QR code in an image, or null. When there are several (a receipt next to
 * an app download code, say), one that is a receipt wins.
 *
 * ZXing rather than jsQR because this is where most of the site's CPU time
 * went. On a full-size screenshot it takes a fraction of the time jsQR took on
 * a shrunken one, and it reads the small codes jsQR missed.
 */
export async function decodeQrFromImage(buffer: Buffer): Promise<{ data: string } | null> {
  if (!isSupportedImage(buffer)) return null;
  const source = sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS });
  const { width = 0, height = 0 } = await source.metadata();
  const readBarcodes = await loadZxing();
  // jsQR's time grows with the pixels, so as the fallback it gets the small copy.
  const edge = readBarcodes ? Math.min(Math.max(width, height, MIN_EDGE), MAX_EDGE) : MIN_EDGE;
  const pixelsAt = async (size: number) => {
    const { data, info } = await source
      .clone()
      .resize(size, size, { fit: "inside" })
      .toColorspace("srgb")
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return { pixels: new Uint8ClampedArray(data), info };
  };
  let { pixels, info } = await pixelsAt(edge);
  if (edge > MIN_EDGE && isTooFine(pixels, info.width, info.height)) ({ pixels, info } = await pixelsAt(MIN_EDGE));

  if (readBarcodes) {
    const image = { data: pixels, width: info.width, height: info.height, colorSpace: "srgb" } as ImageData;
    // Every code, so that no number of adverts can crowd out the receipt's.
    // "Plain" keeps the text as it is: the default spells out a control character
    // ("<NUL>"), which would end up in the reference.
    const found = await readBarcodes(image, { formats: ["QRCode"], maxNumberOfSymbols: 255, textMode: "Plain" });
    const texts = found.filter((r) => r.isValid && r.text).map((r) => r.text);
    const text = texts.find(isReceiptQr) ?? texts[0];
    return text ? { data: text } : null;
  }

  const { default: jsQR } = await import("jsqr");
  const code = jsQR(pixels, info.width, info.height, { inversionAttempts: "attemptBoth" });
  return code?.data ? { data: code.data } : null;
}

/**
 * Try to interpret a QR code payload as a receipt reference.
 *
 * Some receipts encode the reference directly in the QR (CBE), others encode
 * a structured binary blob (Telebirr) or an obfuscated one (Dashen). We
 * extract the highest-confidence value we can without AI.
 */
export function parseQrReference(qrData: string): { bank: string; reference: string } | null {
  if (!qrData) return null;

  // The shared chain first (src/lib/qr/chain.ts): a payload that is one of
  // the QR formats cheki reads is that format, in the order the verifier and
  // the input detector read it too. A BOA payload is ciphertext only the BOA
  // branch can decrypt, so it is left to the verifier (null here).
  const qr = readQrPayload(qrData);
  if (qr.format && qr.format !== "boa") {
    return { bank: qr.format, reference: qr.reference };
  }

  // CBE receipts sometimes encode the transaction ID directly.
  const cbeMatch = qrData.match(/\bFT[A-Z0-9]{10}\b/i);
  if (cbeMatch) {
    return { bank: "cbe", reference: cbeMatch[0].toUpperCase() };
  }

  // A Telebirr payload the strict chain does not accept (its CRC does not
  // check out) still has its invoice number readable as a printable ASCII
  // run inside the decoded payload.
  const telebirr = extractTelebirrInvoiceFromQr(qrData);
  if (telebirr) {
    return { bank: "telebirr", reference: telebirr };
  }

  return null;
}

function extractTelebirrInvoiceFromQr(qrData: string): string | null {
  try {
    const hex = Buffer.from(qrData, "base64").toString("utf-8");
    if (!/^[0-9a-fA-F]+$/.test(hex)) return null;
    const bytes = Buffer.from(hex, "hex");
    const text = bytes.toString("latin1");
    const match = text.match(/[A-Z0-9]{8,12}/);
    return match ? match[0].toUpperCase() : null;
  } catch {
    return null;
  }
}

/**
 * Preprocess a receipt image for OCR.
 *
 * Receipts are often screenshots taken in uneven lighting, with curved stamps
 * and small fonts. We: upscale, grayscale, auto-contrast, sharpen, and output
 * a high-quality JPEG. This gives Tesseract the cleanest possible input while
 * keeping QR codes readable.
 */
export async function preprocessImage(buffer: Buffer): Promise<Buffer> {
  return sharp(buffer)
    .resize(1600, 1600, { fit: "inside", withoutEnlargement: false })
    .grayscale()
    .normalize()
    .sharpen({ sigma: 1.5, m1: 0.5, m2: 0.5 })
    .jpeg({ quality: 92, mozjpeg: true })
    .toBuffer();
}
