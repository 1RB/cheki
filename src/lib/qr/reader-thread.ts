import { join } from "node:path";
import { Worker } from "node:worker_threads";

/**
 * ZXing's QR reader (C++ compiled to WebAssembly), in a thread of its own.
 *
 * Its time depends on what is in the picture, and some pictures keep it busy
 * for most of a minute. No check of the picture beforehand tells them apart
 * reliably, and a read can only be stopped from outside, so each one gets
 * READ_LIMIT_MS and then the thread is ended. An ordinary photo takes a tenth of
 * a second. Other requests are answered while the thread works; other photos
 * wait their turn, up to WAIT_LIMIT_MS.
 */
const READ_LIMIT_MS = 5000;
const WAIT_LIMIT_MS = 10_000;

export interface Picture {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

/**
 * Read from disk rather than imported, for the thread's code is not bundled and
 * the package would otherwise download its .wasm file from a public CDN.
 * next.config.ts ships these files with /api/ocr.
 *
 * "Plain" keeps a code's text as it is: the default spells out a control
 * character ("<NUL>"), which would end up in the reference. 255 is every code
 * in the picture, so adverts can't crowd out the receipt's.
 */
const THREAD = `
const { parentPort, workerData: dist } = require("node:worker_threads");
const { prepareZXingModule, readBarcodes } = require(dist + "/cjs/reader/index.js");
const wasm = require("node:fs").readFileSync(dist + "/reader/zxing_reader.wasm");
prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer }, fireImmediately: true }).then(() => {
  parentPort.on("message", async (picture) => {
    const found = await readBarcodes(picture, { formats: ["QRCode"], maxNumberOfSymbols: 255, textMode: "Plain" });
    parentPort.postMessage(found.filter((r) => r.isValid && r.text).map((r) => r.text));
  });
  parentPort.postMessage("ready");
});
`;

let thread: Promise<Worker | null> | undefined;

/**
 * The thread, started once, and again after it was ended. Null when it can't
 * start, which is remembered: trying again for every photo would not help.
 */
function start(): Promise<Worker | null> {
  if (thread) return thread;
  const failed = (e: unknown) => console.error("The ZXing thread stopped:", e instanceof Error ? e.message : "unknown error");
  const mine = new Promise<Worker | null>((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(THREAD, { eval: true, workerData: join(process.cwd(), "node_modules/zxing-wasm/dist") });
    } catch (e) {
      // The system has no thread to give.
      failed(e);
      return resolve(null);
    }
    worker.once("message", () => {
      // Once idle, it must not keep the process alive.
      worker.unref();
      worker.once("exit", () => forget(mine));
      resolve(worker);
    });
    worker.once("error", failed);
    worker.once("exit", () => resolve(null));
  });
  thread = mine;
  return mine;
}

function forget(ended: typeof thread) {
  if (thread === ended) thread = undefined;
}

/** True when ZXing can be used here. */
export const zxingWorks = async () => (await start()) !== null;

async function read(picture: Picture, limitMs: number): Promise<string[]> {
  const worker = await start();
  if (!worker) return [];
  return new Promise<string[]>((resolve) => {
    const done = (texts: string[]) => {
      clearTimeout(timer);
      worker.off("message", done);
      worker.off("exit", stopped);
      resolve(texts);
    };
    const stopped = () => done([]);
    const timer = setTimeout(() => {
      forget(thread); // so that the next picture gets a new one
      void worker.terminate();
      done([]);
    }, limitMs);
    worker.on("message", done);
    worker.on("exit", stopped);
    worker.postMessage(picture, [picture.data.buffer]);
  });
}

let last: Promise<unknown> = Promise.resolve();

/**
 * The text of every QR code in the picture, whose pixels are handed over and
 * can't be used afterwards. Empty when there is none or a limit was reached.
 * One picture at a time, so that the read's limit leaves out the queue.
 */
export function readQrTexts(picture: Picture, limitMs = READ_LIMIT_MS): Promise<string[]> {
  const asked = Date.now();
  const mine = last.then(() => (Date.now() - asked > WAIT_LIMIT_MS ? [] : read(picture, limitMs)));
  last = mine.catch(() => {});
  return mine;
}
