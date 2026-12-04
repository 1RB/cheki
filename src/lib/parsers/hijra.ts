/**
 * Hijra Bank parser, and the shared reader for the "Transaction Receipt" PDF
 * template Hijra and Rammis Bank both use (same vendor: iText pdfHTML, the same
 * "Company Information" / "Payment Details" blocks, the same /pdf?refNo= link).
 *
 * Endpoint: https://receipt.hijradigital.com/pdf?refNo={REFNO}
 *   REFNO is a number (7 digits on the receipts seen, 2026-12-01). It is the
 *   link inside the QR printed on the receipt, and also the PDF's file name.
 *   An unknown refNo answers HTTP 404 with an empty body.
 * Response: a one-page PDF. Labels and values are two columns on the same
 * line ("Sender Account:" ... "*****12345"), so the text is read by position:
 * items on one line are joined with a tab, lines with a newline
 * (extractPdfLines), and each label takes the cells to its right.
 *
 * What is checked: the issuer line ("Hijra Bank" / "Rammis Bank") and
 * "Transaction Receipt", a party, an amount above zero and, when the receipt
 * prints its own reference (Rammis' newer layout: "TNX-REF:"), that it equals
 * the refNo asked for. Hijra's receipts seen so far do not print the refNo,
 * so for them the match rests on the bank answering that refNo at all (an
 * unknown one is a 404). The shared gate also compares the reference when one
 * is returned: these parsers are not opaque-token parsers.
 *
 * Privacy: refNos look sequential. cheki checks one refNo at a time, never a
 * range, under the usual per-IP rate limits, and masks any unmasked account
 * (Rammis' newer layout prints full account numbers).
 */
import { BaseParser } from "./base";
import type { ParsedReceipt } from "../core/types";
import type { Checked } from "../security/reference";
import { parseMoney } from "../core/money";
import { sameReference } from "../core/gate";

/** A refNo: digits only, at most 12 (6 and 7 seen). No ranges, no paths. */
const REFNO_RE = /^\d{1,12}$/;
const MAX_TEXT = 20_000;
const MAX_VALUE = 200;
/** Points two items may differ in height and still be on one line. */
const LINE_TOLERANCE = 3;
/** A vertical gap bigger than this (points) starts a new block: a blank line is written. */
const BLOCK_GAP = 30;

export type PdfReceiptBank = "Hijra Bank" | "Rammis Bank";

/** Validate a numeric refNo. Leading zeros are kept: the bank's own links never have any. */
export function checkRefNo(input: unknown, bankName: string): Checked<string> {
  if (typeof input !== "string") return { ok: false, message: "Reference must be text." };
  const id = input.replace(/\s+/g, "");
  if (!id) return { ok: false, message: "Reference is required." };
  if (!REFNO_RE.test(id)) {
    return {
      ok: false,
      message: `A ${bankName} receipt reference is the number after refNo= in the receipt QR link (digits only). Scan the receipt QR or paste that link.`,
    };
  }
  return { ok: true, value: id };
}

/**
 * Mask an account number: one already masked by the bank ("*****12345") is
 * kept; a full one keeps its first digit and last 4 (1000000001234 →
 * 1********1234). Five characters or fewer are fully starred.
 */
export function maskPdfAccount(v: string | undefined): string | undefined {
  const s = v?.replace(/\s+/g, "");
  if (!s) return undefined;
  if (s.includes("*")) return s;
  if (s.length <= 5) return "*".repeat(s.length);
  return `${s[0]}${"*".repeat(s.length - 5)}${s.slice(-4)}`;
}

/** "Sender Account:" / "serviceCharge:" / "TNX-REF:" → "senderaccount" / "servicecharge" / "tnxref". */
function labelKey(cell: string): string | undefined {
  const t = cell.trim();
  if (!t.endsWith(":") || t.length > 40) return undefined;
  const key = t.slice(0, -1).toLowerCase().replace(/[^a-z]/g, "");
  return key || undefined;
}

/**
 * Label → value for every "Label:<TAB>value" pair in the text. A line can
 * hold two pairs (the Company Information block). A line with no label right
 * after a labelled one continues that value (a long name wrapped).
 */
export function pdfFields(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let last: string | undefined;
  for (const line of text.slice(0, MAX_TEXT).split("\n")) {
    const cells = line.split("\t").map((c) => c.trim()).filter(Boolean);
    if (cells.length === 0) {
      last = undefined;
      continue;
    }
    let key: string | undefined;
    let sawLabel = false;
    const values: Record<string, string[]> = {};
    for (const cell of cells) {
      const k = labelKey(cell);
      if (k) {
        key = k;
        sawLabel = true;
        values[k] ??= [];
        continue;
      }
      if (key) values[key].push(cell);
    }
    if (!sawLabel) {
      // A wrapped value: only directly under a labelled line that had a value.
      if (last && out[last] && cells.length === 1 && out[last].length < MAX_VALUE) {
        out[last] = `${out[last]} ${cells[0]}`.slice(0, MAX_VALUE);
      }
      continue;
    }
    for (const [k, v] of Object.entries(values)) {
      const value = v.join(" ").slice(0, MAX_VALUE).trim();
      if (value && !Object.hasOwn(out, k)) out[k] = value;
    }
    last = key && values[key]?.length ? key : undefined;
  }
  return out;
}

/** "200.0 ETB" / "18000" / "0.0" → number. */
function money(v: string | undefined): number | undefined {
  return v ? parseMoney(v.replace(/ETB/gi, "")) : undefined;
}

/**
 * Read a Hijra / Rammis "Transaction Receipt" from its positional text
 * (extractPdfLines). `lookup`, when given, is the refNo the PDF was fetched
 * with: if the receipt prints its own reference (TNX-REF), they must match,
 * compared the way the gate compares them (sameReference, numeric: leading
 * zeros ignored). `referenceMismatch` is true only for an otherwise readable
 * receipt whose printed reference is a different number, so the verifier can
 * report it as gate:reference rather than an unreadable PDF.
 */
export function readTransactionReceipt(
  input: string,
  bank: PdfReceiptBank,
  lookup?: string
): { parsed: ParsedReceipt; referenceMismatch: boolean } {
  const none = { parsed: { verified: false } as ParsedReceipt, referenceMismatch: false };
  if (!input || typeof input !== "string") return none;
  const text = input.slice(0, MAX_TEXT);
  // The issuer line is the first thing on the page.
  const head = text.slice(0, 300);
  if (!head.includes(bank) || !text.includes("Transaction Receipt") || !text.includes("Payment Details")) {
    return none;
  }
  const f = pdfFields(text);
  const amount = money(f.amount);
  const reference = f.tnxref?.replace(/\s+/g, "") || undefined;
  const matchesLookup =
    lookup === undefined || reference === undefined || sameReference(reference, lookup, { numeric: true });
  const senderName = f.sendername;
  const receiverName = f.receivername;
  const readable = !!((senderName || receiverName) && amount !== undefined && amount > 0);
  const parsed: ParsedReceipt = {
    verified: readable && matchesLookup,
    senderName,
    senderAccount: maskPdfAccount(f.senderaccount),
    receiverName,
    receiverAccount: maskPdfAccount(f.receiveraccount),
    amount,
    currency: "ETB",
    date: f.date,
    reference,
    reason: f.remark,
    transactionType: f.servicetype,
    serviceFee: money(f.servicecharge),
    serviceFeeVat: money(f.vat),
    totalPaid: money(f.totaldebitamount),
    paymentChannel: f.channel,
  };
  for (const k of Object.keys(parsed) as (keyof ParsedReceipt)[]) {
    if (parsed[k] === undefined) delete parsed[k];
  }
  return { parsed, referenceMismatch: readable && !matchesLookup };
}

/** readTransactionReceipt's receipt alone. */
export function parseTransactionReceipt(input: string, bank: PdfReceiptBank, lookup?: string): ParsedReceipt {
  return readTransactionReceipt(input, bank, lookup).parsed;
}

/**
 * The PDF's text by position: items on one line (same height within a few
 * points) are joined left to right with a tab, lines top to bottom with a
 * newline. "" when the PDF cannot be read.
 */
export async function extractPdfLines(data: Buffer): Promise<string> {
  try {
    const { getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(data));
    const lines: string[] = [];
    // One page on every receipt seen; never read more than two.
    for (let p = 1; p <= Math.min(pdf.numPages, 2); p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const items: { x: number; y: number; s: string }[] = [];
      for (const it of content.items as { str?: string; transform?: number[] }[]) {
        const s = typeof it.str === "string" ? it.str.trim() : "";
        if (!s || !Array.isArray(it.transform)) continue;
        items.push({ x: it.transform[4], y: it.transform[5], s });
        if (items.length > 2000) break;
      }
      items.sort((a, b) => b.y - a.y || a.x - b.x);
      let row: typeof items = [];
      let lastY: number | undefined;
      const flush = () => {
        if (!row.length) return;
        if (lastY !== undefined && lastY - row[0].y > BLOCK_GAP) lines.push("");
        lastY = row[0].y;
        lines.push(row.sort((a, b) => a.x - b.x).map((i) => i.s).join("\t"));
        row = [];
      };
      for (const it of items) {
        if (row.length && Math.abs(row[0].y - it.y) > LINE_TOLERANCE) flush();
        row.push(it);
      }
      flush();
      lines.push("");
    }
    return lines.join("\n").slice(0, MAX_TEXT);
  } catch {
    return "";
  }
}

export class HijraParser extends BaseParser {
  readonly bankId = "hijra";
  readonly bankName = "Hijra Bank";
  readonly responseType = "pdf" as const;
  // Looked up by the bank's numeric refNo. Not an opaque token: when the
  // receipt prints its reference the gate compares it with the refNo.
  readonly referenceIsOpaqueToken = false;
  // A plain number: the gate ignores leading zeros (000123 = 123), as the parser does.
  readonly referenceIsNumeric = true;

  normalizeReference(ref: string): Checked<string> {
    return checkRefNo(ref, this.bankName);
  }

  buildUrl(ref: string): string {
    const id = checkRefNo(ref, this.bankName);
    if (!id.ok) throw new Error(id.message);
    return `https://receipt.hijradigital.com/pdf?refNo=${encodeURIComponent(id.value)}`;
  }

  parse(_data: string | Buffer, _contentType: string): ParsedReceipt {
    // PDF parsing is async; the verifier calls extractPdfText + parsePdfText.
    return { verified: false };
  }

  static parsePdfText(text: string, lookup?: string): ParsedReceipt {
    return parseTransactionReceipt(text, "Hijra Bank", lookup);
  }

  /** parsePdfText plus whether the printed reference differs from `lookup`. */
  static readPdfText(text: string, lookup?: string): { parsed: ParsedReceipt; referenceMismatch: boolean } {
    return readTransactionReceipt(text, "Hijra Bank", lookup);
  }

  static extractPdfText(data: Buffer): Promise<string> {
    return extractPdfLines(data);
  }
}
