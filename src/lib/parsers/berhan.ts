/**
 * Berhan Bank parser (beta).
 *
 * Endpoint: https://transactioninfo.berhanonline.et/ereceipt/{ID}.pdf
 *   ID is the receipt id in the link Berhan shares (17 digits on the one real
 *   receipt link seen; another verifier's placeholder has 18 letters and
 *   digits). It is not the "Reference no" printed on the receipt (12 digits
 *   on the receipt seen), so the lookup is by an opaque id: the gate's
 *   reference check is skipped and the match rests on Berhan answering that
 *   id at all.
 * Response: a one-page "Customer Advice" PDF from Berhan Bank S.C. with
 * bilingual labels (Amharic / English, e.g. "የከፋይ ስም/ Payer name:"). The
 * text is read by position (extractPdfLines): each English label takes the
 * cells to its right on the same line, or the rest of its own cell.
 *
 * Geo-blocked: the receipt host does not answer cheki's cloud egress (the
 * connection is refused, 2026-12-21), as with Telebirr and M-Pesa. cheki.et
 * hands back the receipt link; a server on an Ethiopian network checks it.
 *
 * What is checked: the issuer ("Berhan Bank") and "Customer Advice", a party
 * (payer or receiver name) and an amount above zero. The status ("Completed"
 * on the receipt seen) goes through the shared gate. What Berhan answers for
 * an unknown id has not been seen, so a non-PDF answer is "not confirmed".
 *
 * Privacy: the payer account is printed masked by Berhan (digits with X in
 * the middle); a full number is masked to its first digit and last 4.
 */
import { BaseParser } from "./base";
import type { ParsedReceipt } from "../core/types";
import type { Checked } from "../security/reference";
import { parseMoney } from "../core/money";
import { extractPdfLines } from "./hijra";

export const BERHAN_HOST = "transactioninfo.berhanonline.et";

/** A receipt id: letters and digits, 10 to 32 (17 seen). No paths, no dots. */
const ID_RE = /^[A-Za-z0-9]{10,32}$/;
const MAX_TEXT = 20_000;
const MAX_VALUE = 200;

/** Validate a receipt id. Case is kept: the receipt seen was digits only. */
export function checkBerhanId(input: unknown): Checked<string> {
  if (typeof input !== "string") return { ok: false, message: "Reference must be text." };
  const id = input.replace(/\s+/g, "").replace(/\.pdf$/i, "");
  if (!id) return { ok: false, message: "Reference is required." };
  if (!ID_RE.test(id)) {
    return {
      ok: false,
      message:
        "A Berhan Bank receipt id is the part after /ereceipt/ in the receipt link (letters and digits, without .pdf). Paste the whole link.",
    };
  }
  return { ok: true, value: id };
}

/**
 * Mask an account number. One Berhan already masked (X or * in the middle)
 * is kept; a full one keeps its first digit and last 4. Five characters or
 * fewer are fully starred.
 */
export function maskBerhanAccount(v: string | undefined): string | undefined {
  const s = v?.replace(/\s+/g, "");
  if (!s) return undefined;
  if (/[X*]/i.test(s)) return s;
  if (s.length <= 5) return "*".repeat(s.length);
  return `${s[0]}${"*".repeat(s.length - 5)}${s.slice(-4)}`;
}

/**
 * English labels on the receipt, most specific first ("Total Transaction
 * Amount" before "Transaction Amount", "VAT on Commission" before anything
 * with "Commission"). The key is the field it fills.
 */
const LABELS: { key: string; re: RegExp }[] = [
  { key: "payerAccount", re: /payer\s+account(?:\s+number)?/i },
  { key: "payerName", re: /payer\s+name/i },
  { key: "paymentCode", re: /payment\s+code\s+and\s+name/i },
  { key: "receiverAccount", re: /receiver\s+account(?:\s+number)?/i },
  { key: "receiverName", re: /receiver\s+name/i },
  { key: "date", re: /date\s+and\s+time/i },
  { key: "reference", re: /reference\s+no\.?/i },
  { key: "status", re: /transaction\s+status/i },
  { key: "vat", re: /vat\s+on\s+commission/i },
  { key: "serviceCharge", re: /service\s+charge(?:\s*\/\s*commission)?/i },
  { key: "total", re: /total\s+transaction\s+amount/i },
  { key: "amount", re: /transaction\s+amount/i },
  { key: "disasterFund", re: /disaster\s+risk\s+response\s+fund/i },
  { key: "amountInWords", re: /amount\s+in\s+words?(?:\s*\(ETB\))?/i },
  { key: "reason", re: /\breason\b/i },
];

/** The label a cell starts (after any Amharic part), and the text after it. */
function matchLabel(cell: string): { key: string; rest: string } | undefined {
  for (const { key, re } of LABELS) {
    const m = re.exec(cell);
    if (!m) continue;
    // Only a label when nothing but the Amharic part and a slash comes before it.
    const before = cell.slice(0, m.index);
    if (/[A-Za-z0-9]/.test(before)) continue;
    const rest = cell.slice(m.index + m[0].length).replace(/^\s*[:：]\s*/, "").trim();
    return { key, rest };
  }
  return undefined;
}

/** Label → value for every labelled line of the positional text. */
export function berhanFields(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.slice(0, MAX_TEXT).split("\n")) {
    const cells = line.split("\t").map((c) => c.trim()).filter(Boolean);
    let key: string | undefined;
    const values: Record<string, string[]> = {};
    for (const cell of cells) {
      const hit = matchLabel(cell);
      if (hit) {
        key = hit.key;
        values[key] ??= [];
        if (hit.rest) values[key].push(hit.rest);
        continue;
      }
      if (key) values[key].push(cell);
    }
    for (const [k, v] of Object.entries(values)) {
      const value = v.join(" ").slice(0, MAX_VALUE).trim();
      if (value && !Object.hasOwn(out, k)) out[k] = value;
    }
  }
  return out;
}

/** "ETB 35.00" / "35.00 ETB" / "0.0" → number. */
function money(v: string | undefined): number | undefined {
  return v ? parseMoney(v.replace(/ETB/gi, "").trim()) : undefined;
}

/** Read a Berhan "Customer Advice" receipt from its positional text. */
export function parseBerhanText(input: string): ParsedReceipt {
  if (!input || typeof input !== "string") return { verified: false };
  const text = input.slice(0, MAX_TEXT);
  if (!/Berhan\s+Bank/i.test(text) || !/Customer\s+Advice/i.test(text)) return { verified: false };
  const f = berhanFields(text);
  const amount = money(f.amount);
  const senderName = f.payerName;
  const receiverName = f.receiverName;
  const readable = !!((senderName || receiverName) && amount !== undefined && amount > 0);
  const parsed: ParsedReceipt = {
    verified: readable,
    senderName,
    senderAccount: maskBerhanAccount(f.payerAccount),
    receiverName,
    receiverAccount: maskBerhanAccount(f.receiverAccount),
    amount,
    currency: "ETB",
    date: f.date,
    reference: f.reference?.replace(/\s+/g, "") || undefined,
    reason: f.reason,
    transactionStatus: f.status,
    serviceFee: money(f.serviceCharge),
    serviceFeeVat: money(f.vat),
    totalPaid: money(f.total),
  };
  for (const k of Object.keys(parsed) as (keyof ParsedReceipt)[]) {
    if (parsed[k] === undefined) delete parsed[k];
  }
  return parsed;
}

export class BerhanParser extends BaseParser {
  readonly bankId = "berhan";
  readonly bankName = "Berhan Bank";
  readonly responseType = "pdf" as const;
  // Looked up by the receipt id in the link, which is not the printed
  // "Reference no": the gate's reference check is skipped.
  readonly referenceIsOpaqueToken = true;

  normalizeReference(ref: string): Checked<string> {
    return checkBerhanId(ref);
  }

  buildUrl(ref: string): string {
    const id = checkBerhanId(ref);
    if (!id.ok) throw new Error(id.message);
    return `https://${BERHAN_HOST}/ereceipt/${encodeURIComponent(id.value)}.pdf`;
  }

  parse(_data: string | Buffer, _contentType: string): ParsedReceipt {
    // PDF parsing is async; the verifier calls extractPdfText + parsePdfText.
    return { verified: false };
  }

  static parsePdfText(text: string): ParsedReceipt {
    return parseBerhanText(text);
  }

  static extractPdfText(data: Buffer): Promise<string> {
    return extractPdfLines(data);
  }
}
