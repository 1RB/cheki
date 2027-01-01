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
import { readQrTexts } from "@/lib/qr/reader-thread";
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

  it("finds the receipt's code among many others", async () => {
    const places = Array.from({ length: 12 }, (_, i) => ({ size: 240, left: 60 + (i % 3) * 330, top: 260 + Math.floor(i / 3) * 500 }));
    const codes = places.map((p, i) => ({ ...p, text: i === 11 ? LINK : `${APP_AD}/${i}` }));
    expect(await decodeQrFromImage(await screenshot(codes.slice(7)))).toEqual({ data: LINK });
    expect(await decodeQrFromImage(await screenshot(codes))).toEqual({ data: LINK });
  });

  it("reads several pictures at once, each with its own answer", async () => {
    const texts = [LINK, `${APP_AD}/1`, `${APP_AD}/2`];
    const imgs = await Promise.all(texts.map((text) => screenshot([{ text, size: 420, left: 330, top: 1700 }])));
    expect(await Promise.all(imgs.map(decodeQrFromImage))).toEqual(texts.map((data) => ({ data })));
  });

  const picture = async () => {
    const img = sharp(await screenshot([{ text: LINK, size: 420, left: 330, top: 1700 }])).ensureAlpha();
    const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
    return { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
  };

  it("gives up on a read that takes too long, and reads the next picture", async () => {
    const [first, second] = [await picture(), await picture()];
    // No time at all stands in for a picture that needs a minute.
    const [stopped, next] = await Promise.all([readQrTexts(first, 0), readQrTexts(second)]);
    expect(stopped).toEqual([]);
    expect(next).toEqual([LINK]);
  });

  it("leaves out a picture that waited too long behind others", async () => {
    const late = await picture();
    const clock = vi.spyOn(Date, "now").mockReturnValueOnce(Date.now() - 11_000);
    const texts = await readQrTexts(late);
    clock.mockRestore();
    expect(texts).toEqual([]);
    expect(await readQrTexts(await picture())).toEqual([LINK]);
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

describe("without the ZXing thread", () => {
  afterEach(() => {
    vi.doUnmock("node:worker_threads");
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it.each([
    ["its files are missing", () => void vi.spyOn(process, "cwd").mockReturnValue("/nowhere")],
    [
      "the system refuses a thread",
      () =>
        void vi.doMock("node:worker_threads", () => ({
          Worker: class {
            constructor() {
              throw new Error("EAGAIN");
            }
          },
        })),
    ],
  ])("reads every photo with jsQR, and tries the thread once: %s", async (_name, breakIt) => {
    const img = await screenshot([{ text: LINK, size: 420, left: 330, top: 1700 }]);
    vi.resetModules();
    breakIt();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { decodeQrFromImage: read } = await import("@/lib/server-ocr");
    expect(await read(img)).toEqual({ data: LINK });
    expect(await read(img)).toEqual({ data: LINK });
    expect(log).toHaveBeenCalledOnce();
  });
});

it("every file the reader's thread opens is shipped with /api/ocr", () => {
  const files = nextConfig.outputFileTracingIncludes?.["/api/ocr"] ?? [];
  for (const f of files) expect(existsSync(join(process.cwd(), f)), f).toBe(true);
  const dist = "./node_modules/zxing-wasm/dist";
  const opened = [...readFileSync("src/lib/qr/reader-thread.ts", "utf8").matchAll(/dist \+ "([^"]+)"/g)].map((m) => dist + m[1]);
  // What the reader itself loads, and the file that tells Node it is CommonJS.
  const reader = readFileSync(`${dist}/cjs/reader/index.js`, "utf8");
  const loaded = [...reader.matchAll(/require\("\.\.\/([^"]+)"\)/g)].map((m) => `${dist}/cjs/${m[1]}`);
  expect(opened).toHaveLength(2);
  expect(files.toSorted()).toEqual([...opened, ...loaded, `${dist}/cjs/package.json`].toSorted());
});
