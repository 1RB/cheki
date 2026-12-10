/**
 * Abay Bank parser.
 *
 * Share page: https://abaymobile.com.et/info/{TOKEN}
 *   TOKEN is 27 characters: the 16-character Reference No printed on the
 *   receipt (3 digits, FTRM, 9 digits on the receipts seen) followed by 11
 *   digits. The 11 digits end with the same 3 digits as the masked payer
 *   account on both receipts seen, so they are INFERRED to be the payer
 *   account's last 11 digits; Abay does not document it. The bare reference,
 *   or a token with one digit changed, answers 404 (cheki, 2026-12-01).
 *   The same page links /download-pdf/{TOKEN}, /download-png/{TOKEN} and
 *   /vat/{TOKEN}.
 * Response: an HTML page ("Abay Bank Info", about 2 MB because the logo,
 * stamp and QR are inline base64 images) with a two-column "Transaction
 * Details" table: Payer Name, Payer Account (masked by Abay), Receiver Name,
 * Receiver Account (masked), Type, Reference No, Date (DD/MM/YYYY), Remark,
 * Amount ("ETB 500"), Service fee, 15% VAT on service fee.
 * Unknown token: HTTP 404 text/html, a short "Abay Bank Info" page reading
 * "404" / "Not Found" (in separate elements).
 *
 * The token is an opaque lookup key (the receipt never prints it whole), so
 * the gate's reference check is skipped and this parser does it instead: the
 * receipt's Reference No must equal the token's first 16 characters, and the
 * page's own download links, when present, must carry the same token.
 */
import { BaseParser } from "./base";
import type { ParsedReceipt } from "../core/types";
import type { Checked } from "../security/reference";
import { removeScriptsAndStyles, TAG_RE } from "../core/html";
import { parseMoney } from "../core/money";
import { MAX_PDF_BYTES } from "../http/safe-fetch";
import { maskPdfAccount } from "./hijra";

export const ABAY_HOST = "abaymobile.com.et";
/** Reference No: 16 letters and digits (e.g. 000FTRM250000001). */
export const ABAY_REFERENCE_LENGTH = 16;
/** Share token: the 16-character reference + 11 digits. */
const ABAY_TOKEN_RE = /^[A-Z0-9]{16}\d{11}$/;
const MAX_VALUE = 200;

/** Validate an Abay share token (from /info/, /download-pdf/, ... links). */
export function checkAbayToken(input: unknown): Checked<string> {
  if (typeof input !== "string") return { ok: false, message: "Reference must be text." };
  const token = input.replace(/\s+/g, "").toUpperCase();
  if (!ABAY_TOKEN_RE.test(token)) {
    return {
      ok: false,
      message:
        "Abay Bank needs the 27-character token from the receipt link (abaymobile.com.et/info/...): the 16-character Reference No followed by 11 digits. The Reference No alone does not work. Paste the whole link or scan the receipt QR.",
    };
  }
  return { ok: true, value: token };
}

function decode(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** "Label → value" for every two-cell row of the Transaction Details table. */
export function abayFields(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  const start = html.indexOf("Transaction Details");
  if (start === -1) return out;
  // The table is a few KB after its heading; the images come after it.
  const end = html.indexOf("</table>", start);
  const block = removeScriptsAndStyles(html.slice(start, end === -1 ? start + 20_000 : end));
  const rows = block.split(/<\/tr>/i);
  for (const row of rows) {
    const texts = row
      .split(/<\/td>/i)
      .map((c) => decode(c.replace(TAG_RE, " ")))
      .filter(Boolean);
    if (texts.length !== 2) continue;
    const key = texts[0].toLowerCase().replace(/[^a-z0-9%]/g, "");
    if (key && !Object.hasOwn(out, key)) out[key] = texts[1].slice(0, MAX_VALUE);
  }
  return out;
}

/** Every token the page's own buttons link to (/download-pdf/, /download-png/, /vat/, /info/). */
export function abayPageTokens(html: string): string[] {
  const re = /abaymobile\.com\.et\/(?:info|download-pdf|download-png|vat)\/([A-Za-z0-9]{1,64})/g;
  const out = new Set<string>();
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(html)) !== null && n++ < 20) out.add(m[1].toUpperCase());
  return [...out];
}

export type AbayMiss = "reference" | "unreadable" | undefined;

export class AbayParser extends BaseParser {
  readonly bankId = "abay";
  readonly bankName = "Abay Bank";
  readonly responseType = "html" as const;
  // Looked up by the 27-character share token; the receipt prints only the
  // 16-character reference, so parseInfo checks the token's prefix itself.
  readonly referenceIsOpaqueToken = true;

  /** The page inlines its images (about 2 MB), which sits at the HTML cap: allow the PDF cap. */
  protected get maxBytes(): number {
    return MAX_PDF_BYTES;
  }

  normalizeReference(ref: string): Checked<string> {
    return checkAbayToken(ref);
  }

  buildUrl(ref: string): string {
    const t = checkAbayToken(ref);
    if (!t.ok) throw new Error(t.message);
    return `https://${ABAY_HOST}/info/${encodeURIComponent(t.value)}`;
  }

  /**
   * Read the share page. `token`, when given, is the token it was fetched
   * with: the Reference No must be its first 16 characters, and the page's
   * own links must not name a different token.
   */
  static parseInfo(data: string | Buffer, token?: string): { parsed: ParsedReceipt; miss: AbayMiss } {
    const html = typeof data === "string" ? data : data.toString("utf8");
    if (!html.includes("Abay Bank") || !html.includes("Transaction Details")) {
      return { parsed: { verified: false }, miss: "unreadable" };
    }
    const f = abayFields(html);
    const reference = f.referenceno?.replace(/\s+/g, "").toUpperCase() || undefined;
    const amount = f.amount ? parseMoney(f.amount.replace(/ETB/gi, "")) : undefined;
    const senderName = f.payername;
    const receiverName = f.receivername;

    if (token !== undefined) {
      const want = token.replace(/\s+/g, "").toUpperCase();
      const pageTokens = abayPageTokens(html);
      if (!reference || reference !== want.slice(0, ABAY_REFERENCE_LENGTH) || pageTokens.some((t) => t !== want)) {
        return { parsed: { verified: false, reference }, miss: "reference" };
      }
    }

    const parsed: ParsedReceipt = {
      verified: !!((senderName || receiverName) && amount !== undefined && amount > 0 && reference),
      senderName,
      senderAccount: maskPdfAccount(f.payeraccount),
      receiverName,
      receiverAccount: maskPdfAccount(f.receiveraccount),
      amount,
      currency: "ETB",
      date: f.date,
      reference,
      reason: f.remark,
      transactionType: f.type,
      serviceFee: f.servicefee ? parseMoney(f.servicefee.replace(/ETB/gi, "")) : undefined,
      serviceFeeVat: f["15%vatonservicefee"] ? parseMoney(f["15%vatonservicefee"].replace(/ETB/gi, "")) : undefined,
    };
    for (const k of Object.keys(parsed) as (keyof ParsedReceipt)[]) {
      if (parsed[k] === undefined) delete parsed[k];
    }
    return { parsed, miss: parsed.verified ? undefined : "unreadable" };
  }

  parse(data: string | Buffer, _contentType: string): ParsedReceipt {
    return AbayParser.parseInfo(data).parsed;
  }
}
