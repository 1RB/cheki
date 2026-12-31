// @vitest-environment node
/**
 * The server's QR reader (src/lib/server-ocr.ts, /api/ocr). Every code here is
 * synthetic, drawn onto a made-up phone screenshot.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import sharp, { type Sharp } from "sharp";
import { prepareZXingModule, writeBarcode } from "zxing-wasm/writer";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";
import { decodeQrFromImage } from "@/lib/server-ocr";

// Drawing the screenshots is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const LINK = "https://cbepay1.cbe.com.et/aureceipt?TID=DTS41AB2C90&PH=251911004321";
const APP_AD = "https://example.com/get-the-app";

beforeAll(async () => {
  const wasm = readFileSync(join(process.cwd(), "node_modules/zxing-wasm/dist/writer/zxing_writer.wasm"));
  await prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer }, fireImmediately: true });
});

const lines = Array.from({ length: 18 }, (_, i) => `<text x="70" y="${300 + i * 66}" font-size="36" fill="#222">Reference SAMPLE ${i} ETB 1,250.00</text>`).join("");
const page = sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="2340"><rect width="100%" height="100%" fill="#fff"/>${lines}</svg>`)).png().toBuffer();

async function screenshot(codes: { text: string; size: number; left: number; top: number }[], look: (s: Sharp) => Sharp = (s) => s) {
  const input = await Promise.all(
    codes.map(async (c) => {
      const { image } = await writeBarcode(c.text, { format: "QRCode", scale: 8 });
      const qr = await sharp(Buffer.from(await image!.arrayBuffer())).flatten({ background: "#fff" }).resize(c.size, c.size).png().toBuffer();
      return { input: qr, left: c.left, top: c.top };
    }),
  );
  const drawn = await sharp(await page).composite(input).raw().toBuffer({ resolveWithObject: true });
  return look(sharp(drawn.data, { raw: drawn.info })).jpeg({ quality: 80 }).toBuffer();
}

describe("decodeQrFromImage", () => {
  it.each([
    ["a normal code", 420, undefined],
    ["a code too small to survive shrinking the picture", 100, undefined],
    ["a sideways photo", 420, (s: Sharp) => s.rotate(90)],
    ["a dark-mode screenshot", 420, (s: Sharp) => s.negate({ alpha: false })],
  ])("reads %s", async (_name, size, look) => {
    const img = await screenshot([{ text: LINK, size, left: 330, top: 1700 }], look);
    expect(await decodeQrFromImage(img)).toEqual({ data: LINK });
  });

  it("prefers the receipt's code over another code in the picture", async () => {
    const ad = { text: APP_AD, size: 300 };
    const receipt = { text: LINK, size: 300 };
    for (const [first, second] of [[ad, receipt], [receipt, ad]]) {
      const img = await screenshot([{ ...first, left: 100, top: 1600 }, { ...second, left: 640, top: 1950 }]);
      expect(await decodeQrFromImage(img)).toEqual({ data: LINK });
    }
  });

  it("answers null for a picture with no code and for a file that is not an image", async () => {
    expect(await decodeQrFromImage(await screenshot([]))).toBeNull();
    expect(await decodeQrFromImage(Buffer.from("not an image at all"))).toBeNull();
  });
});

describe("when the WebAssembly reader cannot start", () => {
  afterEach(() => {
    vi.doUnmock("node:fs/promises");
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("reads the code with jsQR", async () => {
    vi.resetModules();
    vi.doMock("node:fs/promises", () => ({ readFile: () => Promise.reject(new Error("missing")) }));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { decodeQrFromImage: read } = await import("@/lib/server-ocr");
    const img = await screenshot([{ text: LINK, size: 420, left: 330, top: 1700 }]);
    expect(await read(img)).toEqual({ data: LINK });
    expect(log).toHaveBeenCalledOnce();
  });
});

it("the .wasm file the reader opens is shipped with /api/ocr", () => {
  const files = nextConfig.outputFileTracingIncludes?.["/api/ocr"] ?? [];
  expect(files).toHaveLength(1);
  expect(existsSync(join(process.cwd(), files[0]))).toBe(true);
  expect(readFileSync("src/lib/server-ocr.ts", "utf8")).toContain(files[0].replace(/^\.\//, ""));
});
