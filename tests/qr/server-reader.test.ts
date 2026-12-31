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
import { detectBankFromUrl } from "@/lib/adapters/url-detector";
import { decodeQrFromImage } from "@/lib/server-ocr";

// The real reader, with its calls recorded.
vi.mock("zxing-wasm/reader", async (original) => {
  const real = await original<typeof import("zxing-wasm/reader")>();
  return { ...real, readBarcodes: vi.fn(real.readBarcodes) };
});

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

  it("finds the receipt's code among many others", async () => {
    const places = Array.from({ length: 12 }, (_, i) => ({ size: 240, left: 60 + (i % 3) * 330, top: 260 + Math.floor(i / 3) * 500 }));
    const codes = places.map((p, i) => ({ ...p, text: i === 11 ? LINK : `${APP_AD}/${i}` }));
    expect(await decodeQrFromImage(await screenshot(codes.slice(7)))).toEqual({ data: LINK });
    expect(await decodeQrFromImage(await screenshot(codes))).toEqual({ data: LINK });
  });

  describe("pictures drawn to keep the server busy", () => {
    // 1 pixel wide corners of a code, packed edge to edge: over 40 s of CPU at full size.
    const SIDE = 2400;
    const corners = (rows: number) => (x: number, y: number) => {
      const [i, j] = [x % 6, y % rows];
      return i === 0 || j === 0 || j === 6 || (i >= 2 && i <= 4 && j >= 2 && j <= 4);
    };
    const draw = (dark: number[], light: number[], inked: (x: number, y: number) => boolean) => {
      const px = Buffer.alloc(SIDE * SIDE * 3);
      for (let y = 0, o = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++, o += 3) px.set(inked(x, y) ? dark : light, o);
      return sharp(px, { raw: { width: SIDE, height: SIDE, channels: 3 } }).png().toBuffer();
    };
    const [black, white] = [[0, 0, 0], [255, 255, 255]];
    const readSizes = async (img: Buffer) => {
      const calls = vi.mocked((await import("zxing-wasm/reader")).readBarcodes).mock.calls;
      calls.length = 0;
      const answer = await decodeQrFromImage(img);
      return { answer, longSides: calls.map(([i]) => Math.max((i as ImageData).width, (i as ImageData).height)) };
    };

    it.each([
      ["black on white", black, white, corners(6)],
      ["two dark greys", black, [30, 30, 30], corners(6)],
      ["two light greys", [140, 140, 140], white, corners(6)],
      ["green on white, equal in the green channel", [0, 255, 0], white, corners(6)],
      ["every 7th row solid", black, white, corners(7)],
      ["40% of the picture, the rest blank", black, white, (x: number, y: number) => y < SIDE * 0.4 && corners(6)(x, y)],
    ])("%s: read at the small size", async (_name, dark, light, inked) => {
      expect(await readSizes(await draw(dark, light, inked))).toEqual({ answer: null, longSides: [1200] });
    });

    it("a screenshot and a grainy photo with a small code are still read at their own size", async () => {
      const code = [{ text: LINK, size: 110, left: 330, top: 1700 }];
      expect(await readSizes(await screenshot(code))).toEqual({ answer: { data: LINK }, longSides: [2340] });
      let seed = 1;
      const noise = Buffer.from(Array.from({ length: 1080 * 2340 }, () => 118 + ((seed = (seed * 48271) % 2147483647) % 20)));
      const grain = await sharp(noise, { raw: { width: 1080, height: 2340, channels: 1 } }).png().toBuffer();
      const photo = await sharp(await screenshot(code)).composite([{ input: grain, blend: "soft-light" }]).jpeg({ quality: 85 }).toBuffer();
      expect(await readSizes(photo)).toEqual({ answer: { data: LINK }, longSides: [2340] });
    });
  });

  it("keeps a hidden control character out of the reference", async () => {
    const img = await screenshot([{ text: `${LINK}\0`, size: 420, left: 330, top: 1700 }]);
    const text = (await decodeQrFromImage(img))!.data;
    expect(text).toBe(`${LINK}\0`);
    expect(detectBankFromUrl(text)).toEqual(detectBankFromUrl(LINK));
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
