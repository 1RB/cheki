/**
 * Zemen Bank parser.
 *
 * Endpoint: https://share.zemenbank.com/ft/{token}/pdf
 *   token = last 8 digits of the PAYER's account + the 16-character reference
 *   (e.g. 12345678 + 108IBET250000001). Confirmed on a real receipt on
 *   2026-12-01: the 24-character token answers HTTP 200 with a PDF, while the
 *   bare reference, the /rt/ path, a wrong prefix or the full account all
 *   answer HTTP 404 JSON {"messages":"Transaction not found."}.
 * Response: a bilingual (Amharic / English) VAT invoice PDF.
 * Requires: the reference AND the payer account's last 8 digits, or the share
 *   link / receipt QR (which carries both).
 */
import { BaseParser } from "./base";
import type { ParsedReceipt } from "../core/types";
import { parseMoney } from "../core/money";

/** Account digits Zemen puts in front of the reference in a share token. */
export const ZEMEN_ACCOUNT_DIGITS = 8;

/**
 * English labels in the order the receipt prints them. Each English label is
 * preceded by its Amharic twin ("የከፋይ ስም/ Payer name:"), so a value is the
 * text from its label to the next label, minus that trailing Amharic label.
 */
const LABELS = [
  "Invoice No.:",
  "Payer name:",
  "Payer account no.:",
  "Payer TIN:",
  "Recipient name:",
  "Recipient account no.:",
  "Payment order number:",
  "Reference No:",
  "Transaction status:",
  "Settled Amount",
  "Service Charge",
  "VAT 15%",
  "Total Amount Paid",
  "Total amount in word:",
  "Payment reason:",
] as const;

type Label = (typeof LABELS)[number];

const MAX_TEXT = 20_000;
const MAX_VALUE = 200;

function isEthiopic(code: number): boolean {
  return code >= 0x1200 && code <= 0x139f;
}

/**
 * The value printed after a label: every value on this receipt is Latin text,
 * and the next field starts with its Amharic label, so a value ends at the
 * first Ethiopic character. Linear, no regex.
 */
function valueBeforeEthiopic(raw: string): string {
  let end = 0;
  while (end < raw.length && !isEthiopic(raw.charCodeAt(end))) end++;
  return raw.slice(0, end).trim();
}

/** Each label's value, found in one forward pass. */
function zemenFields(text: string): Partial<Record<Label, string>> {
  const out: Partial<Record<Label, string>> = {};
  const hits: { label: Label; start: number; end: number }[] = [];
  let from = 0;
  for (const label of LABELS) {
    const idx = text.indexOf(label, from);
    if (idx === -1) continue;
    hits.push({ label, start: idx, end: idx + label.length });
    from = idx + label.length;
  }
  for (let i = 0; i < hits.length; i++) {
    const next = i + 1 < hits.length ? hits[i + 1].start : text.length;
    const raw = text.slice(hits[i].end, Math.min(next, hits[i].end + MAX_VALUE * 4));
    const value = valueBeforeEthiopic(raw).slice(0, MAX_VALUE).trim();
    if (value) out[hits[i].label] = value;
  }
  return out;
}

/** "ETB 20,000.00" → 20000. Takes the amount after "ETB" so a row number ("1 Internet Banking") is skipped. */
function etbAmount(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const at = value.indexOf("ETB");
  return parseMoney(at === -1 ? value : value.slice(at + 3));
}

/** The receipt date sits after "Date" and an Ethiopic or ASCII colon: "ቀን/Date፡ 20-Oct-2025". */
function zemenDate(text: string): string | undefined {
  const m = text.slice(0, 2000).match(/Date\s{0,3}[:\u1361]\s{0,3}(\d{1,2}-[A-Za-z]{3}-\d{4})/);
  return m ? m[1] : undefined;
}

/** "1****6626 COMMERCIAL BANK OF ETHIOPIA" → account + bank. */
function splitAccountAndBank(value: string | undefined): { account?: string; bank?: string } {
  if (!value) return {};
  const m = value.match(/^([0-9*Xx]{4,30})\s{0,5}(.{0,120})$/);
  if (!m) return { account: value };
  return { account: m[1], bank: m[2].trim() || undefined };
}

export class ZemenParser extends BaseParser {
  readonly bankId = "zemen";
  readonly bankName = "Zemen Bank";
  readonly responseType = "pdf" as const;
  /**
   * Zemen is looked up by its share token ({payer account last 8}{reference}),
   * the same way CBE's legacy link is; the receipt prints only the 16-character
   * reference, so a pasted token never equals it.
   */
  readonly referenceIsOpaqueToken = true;

  /**
   * `ref` is the 16-character reference and `account` the payer account (its
   * last 8 digits are used). A full 24-character token passed as `ref` with
   * no account is accepted too, so a pasted share link still works.
   */
  buildUrl(ref: string, account?: string): string {
    // A full share token already carries the account digits.
    const isToken = ref.length === ZEMEN_ACCOUNT_DIGITS + 16 && /^\d{8}/.test(ref);
    const suffix = isToken ? "" : (account || "").replace(/\D/g, "").slice(-ZEMEN_ACCOUNT_DIGITS);
    const token = suffix ? `${suffix}${ref}` : ref;
    return `https://share.zemenbank.com/ft/${encodeURIComponent(token)}/pdf`;
  }

  parse(data: string | Buffer, _contentType: string): ParsedReceipt {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (!buf.toString("ascii", 0, 4).includes("%PDF")) {
      return { verified: false };
    }
    // PDF parsing is async; the verifier calls extractPdfText + parsePdfText.
    return { verified: false };
  }

  /**
   * The 16-character reference a lookup asked for: the last 16 characters of
   * a 24-character share token, or the reference itself. Case and spaces are
   * ignored, as Zemen prints references in upper case.
   */
  static expectedReference(lookup: string): string {
    const clean = lookup.replace(/\s/g, "").toUpperCase();
    return clean.length > 16 ? clean.slice(-16) : clean;
  }

  /**
   * `lookup` is the token or reference the receipt was fetched with. When it
   * is given, the receipt is accepted only if its Reference No equals the
   * lookup's last 16 characters, since the gate's own reference check is
   * skipped for this opaque-token bank. Uploaded PDFs have no lookup.
   */
  static parsePdfText(input: string, lookup?: string): ParsedReceipt {
    if (!input || typeof input !== "string") return { verified: false };
    const text = input.slice(0, MAX_TEXT);
    if (!text.includes("Zemen Bank")) return { verified: false };

    const v = zemenFields(text);
    const recipient = splitAccountAndBank(v["Recipient account no.:"]);
    const amount = etbAmount(v["Settled Amount"]);
    const serviceFee = etbAmount(v["Service Charge"]);
    const vat = etbAmount(v["VAT 15%"]);
    const totalPaid = etbAmount(v["Total Amount Paid"]);
    const reference = v["Reference No:"]?.split(/\s/)[0];

    const matchesLookup =
      lookup === undefined || (!!reference && reference.toUpperCase() === ZemenParser.expectedReference(lookup));

    return {
      verified: !!((v["Payer name:"] || v["Recipient name:"]) && amount && amount > 0 && reference && matchesLookup),
      senderName: v["Payer name:"],
      senderAccount: v["Payer account no.:"],
      receiverName: v["Recipient name:"],
      receiverAccount: recipient.account,
      amount,
      currency: "ETB",
      date: zemenDate(text),
      reference,
      reason: v["Payment reason:"],
      transactionStatus: v["Transaction status:"],
      invoiceNumber: v["Invoice No.:"],
      serviceFee,
      serviceFeeVat: vat,
      totalPaid,
      amountInWords: v["Total amount in word:"],
    };
  }

  static async extractPdfText(data: Buffer): Promise<string> {
    try {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(data));
      const { text } = await extractText(pdf, { mergePages: true });
      return text || "";
    } catch {
      return "";
    }
  }
}
