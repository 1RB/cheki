/**
 * CBE parser - Commercial Bank of Ethiopia.
 *
 * Two formats (banks.json `formats`, current first):
 * 1. Current (CBENewParser): the Receipt ID from a mbreciept.cbe.com.et link
 *    or QR code, read from mbreciept.cbe.com.et/api/receipt/{id}, the JSON
 *    address CBE's own receipt page calls. No account. Until 2026-12-24 it
 *    was mb.cbe.com.et/api/v1/transactions/public/transaction-detail/{id},
 *    which now answers 403 "Application Suspended".
 * 2. Legacy (CBEParser): FT reference + last 8 digits of the receiving
 *    account, a PDF from apps.cbe.com.et:100. Still tried, often unreachable.
 */
import { BaseParser, BROWSER_UA } from "./base";
import type { ParsedReceipt, Result, HttpResult } from "../core/types";
import { ok, err } from "../core/types";
import { parseMoney } from "../core/money";
import { classifyStatus } from "../core/status";
import { safeFetch, describeFetchError, MAX_PDF_BYTES, MAX_TEXT_BYTES } from "../http/safe-fetch";
import { HostNotAllowedError } from "../security/hosts";
import { getBank } from "../manifest/loader";

function str(v: unknown): string | undefined {
  if (typeof v === "string") return v.trim() || undefined;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return undefined;
}

export class CBEParser extends BaseParser {
  readonly bankId = "cbe";
  readonly bankName = "Commercial Bank of Ethiopia";
  readonly responseType = "pdf" as const;

  buildUrl(ref: string, account?: string): string {
    const suffix = (account || "").replace(/\D/g, "").slice(-8);
    return `https://apps.cbe.com.et:100/?id=${encodeURIComponent(ref)}${suffix}`;
  }

  parse(data: string | Buffer, _contentType: string): ParsedReceipt {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (!buf.toString("ascii", 0, 4).includes("%PDF")) {
      return { verified: false };
    }
    // PDF parsing is async (needs pdf-parse), so we return a placeholder.
    // The verifier calls extractPdfText + parseCBEPdfText separately.
    return { verified: false };
  }

  /**
   * Parse CBE PDF text into a ParsedReceipt.
   * Called by the verifier after extracting text from the PDF.
   */
  static parsePdfText(text: string): ParsedReceipt {
    if (!text || !text.includes("Commercial Bank of Ethiopia")) {
      return { verified: false };
    }

    // unpdf may output text with different formatting than pdf-parse.
    // Handle both concatenated (label+value on same line) and separated formats.
    
    let senderName: string | undefined;
    let receiverName: string | undefined;
    let senderAccount: string | undefined;
    let receiverAccount: string | undefined;
    let amount: number | undefined;
    let date: string | undefined;
    let reference: string | undefined;
    let branch: string | undefined;
    let reason: string | undefined;

    // Payer: "PayerMr Abebe..." or "Payer\nMr Abebe..." or "Payer Mr Abebe..."
    const payerMatch = text.match(/Payer\s*(?:\n+|\s+)?(Mr\s+|Mrs\s+|Ms\s+)?(.+?)(?:\n|$|Account|Receiver)/);
    if (payerMatch) {
      senderName = ((payerMatch[1] || "") + (payerMatch[2] || "")).trim();
    }

    // Receiver: "ReceiverTIGIST ALEMU" or "Receiver\nTIGIST..."
    const receiverMatch = text.match(/Receiver\s*(?:\n+|\s+)?(.+?)(?:\n|$|Account|Payment)/);
    if (receiverMatch) {
      receiverName = receiverMatch[1].trim();
    }

    // Accounts: "Account1****4321" - find all
    const accountMatches = text.matchAll(/Account\s*([0-9*]+)/g);
    const accounts = Array.from(accountMatches).map((m) => m[1]);
    if (accounts.length >= 1) senderAccount = accounts[0];
    if (accounts.length >= 2) receiverAccount = accounts[1];

    // Amount: "Transferred Amount20,000.00 ETB" or "Transferred Amount 20,000.00 ETB"
    const amountMatch = text.match(/Transferred Amount\s*([0-9,]+\.\d{2})\s*ETB/);
    if (amountMatch) {
      amount = parseFloat(amountMatch[1].replace(/,/g, ""));
    }

    // Date: "Payment Date & Time5/20/2026, 7:29:00 PM" or with spaces
    const dateMatch = text.match(
      /Payment Date & Time\s*(\d{1,2}\/\d{1,2}\/\d{4}),?\s*(\d{1,2}:\d{2}:\d{2})\s*(AM|PM)?/
    );
    if (dateMatch) {
      date = `${dateMatch[1]} ${dateMatch[2]}`;
      if (dateMatch[3]) date += ` ${dateMatch[3]}`;
    }

    // Reference: "Reference No. (VAT Invoice No)FT26SAMPLE01" or with space
    const refMatch = text.match(/Reference No\.?\s*\(VAT Invoice No\)?\s*(\S+)/);
    if (refMatch) reference = refMatch[1];

    // Branch: value appears before "Payment / Transaction Information"
    const branchMatch = text.match(/([A-Z][A-Z ]+?)\s*\n?\s*Payment\s*\/\s*Transaction Information/);
    if (branchMatch) branch = branchMatch[1].trim();

    // Reason: "Reason / Type of service..." 
    const reasonMatch = text.match(/Reason\s*\/\s*Type of service\s*(.+?)(?:\n|$|Transferred)/);
    if (reasonMatch) reason = reasonMatch[1].trim();

    // The bank name alone (e.g. an error page on the CBE host) is not a
    // receipt. Require the amount, a party and the reference.
    const verified = !!(amount !== undefined && amount > 0 && (senderName || receiverName) && reference);

    return {
      verified,
      senderName,
      senderAccount,
      receiverName,
      receiverAccount,
      amount,
      currency: "ETB",
      date,
      reference,
      branch,
      reason,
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

  /**
   * Legacy CBE (FT reference + account). apps.cbe.com.et:100 is often
   * unreachable (another verifier reports it down since July 2026), so a failure
   * points the user at the current format: the receipt link or Receipt ID.
   */
  async fetchReceipt(
    ref: string,
    account?: string,
    _phone?: string,
    _options?: { fallbackUrl?: string }
  ): Promise<Result<HttpResult>> {
    const gone =
      "CBE's older receipt service (FT reference + account) did not answer. Ask the sender for the receipt link or Receipt ID from the CBE app (mbreciept.cbe.com.et).";
    try {
      const resp = await safeFetch(this.buildUrl(ref, account), {
        headers: { "User-Agent": BROWSER_UA },
        timeoutMs: 30000,
        maxBytes: MAX_PDF_BYTES,
      });

      if (resp.status === 404) {
        return err({
          kind: "EXTRACTION_ERROR" as const,
          bank: this.bankName,
          message: "Receipt not found. Check the reference number and account suffix.",
          code: "notFound",
        });
      }

      if (resp.status < 200 || resp.status >= 300) {
        return err({ kind: "ENDPOINT_ERROR" as const, bank: this.bankName, message: gone });
      }

      return ok({ status: resp.status, data: resp.body, contentType: "application/pdf" });
    } catch (e) {
      return err({
        kind: "ENDPOINT_ERROR" as const,
        bank: this.bankName,
        message: e instanceof HostNotAllowedError ? describeFetchError(e) : gone,
      });
    }
  }
}

/**
 * The error envelope CBE's receipt page server sends with HTTP 502 when it
 * returns no receipt for an id: `{"error":true,"statusCode":502,"message":
 * "Could not retrieve the transaction. Please try again later."}` (seen
 * 2026-12-24 for made-up ids of every shape). CBE sends the same answer for an
 * id it never issued and, by another verifier's report, for a real receipt
 * older than about a day, so it is not a "no such receipt". Only `message`
 * and `statusMessage` are read: `url` repeats the id that was asked for.
 */
export function cbeCouldNotRetrieve(body: Buffer | string): boolean {
  let doc: unknown;
  try {
    doc = JSON.parse(body.toString());
  } catch {
    return false;
  }
  if (!doc || typeof doc !== "object") return false;
  const { error, message, statusMessage } = doc as { error?: unknown; message?: unknown; statusMessage?: unknown };
  if (error !== true) return false;
  const text = [message, statusMessage].filter((v): v is string => typeof v === "string").join(" ").slice(0, 300);
  return /could not retrieve the transaction/i.test(text);
}

/** Message for a receipt CBE's service did not return. Never "fake". */
export const CBE_NOT_RETURNED =
  "CBE did not return this receipt, so it is not confirmed. CBE's receipt service currently answers only for recent receipts, so an older real receipt can look like this. For an older receipt, enter its FT reference with the last 8 digits of the receiving account.";

/** CBE's per-payment status words, as its own receipt page reads them. */
function cbeStatus(p: Record<string, unknown>): string | undefined {
  const up = (v: unknown) => (str(v) ?? "").toUpperCase();
  const status = up(p.status);
  const statusDesc = up(p.statusDesc);
  const thirdParty = up(p.thirdPartyStatus);
  if (status === "FAILED" || statusDesc === "FAILURE") return "Failed";
  // The other-bank or wallet leg of a transfer. CBE's page marks the payment
  // failed when that leg is not SUCCESS. Between two CBE accounts (A2A) it
  // prints no failure but withholds its stamp: see cbeSettled.
  if (thirdParty && thirdParty !== "SUCCESS" && up(p.platformTransactionType) !== "A2A") {
    return `Failed (${thirdParty.slice(0, 24)})`;
  }
  return str(p.status) ?? str(p.statusDesc) ?? str(p.thirdPartyStatus);
}

/**
 * Whether CBE's own receipt page would put its stamp on this payment: no
 * failed leg, and a third-party status of SUCCESS or a status that is empty
 * or COMPLETED (its script, 2026-12-24). A CBE-to-CBE receipt read on
 * 2026-12-25 says COMPLETED and carries no third-party status at all, so an
 * A2A payment that has one other than SUCCESS is not a normal paid receipt.
 */
export function cbeSettled(p: Record<string, unknown>): boolean {
  const up = (v: unknown) => (str(v) ?? "").toUpperCase();
  const status = up(p.status);
  const thirdParty = up(p.thirdPartyStatus);
  if (status === "FAILED" || up(p.statusDesc) === "FAILURE") return false;
  if (thirdParty) return thirdParty === "SUCCESS";
  return !status || status === "COMPLETED";
}

/** Message for a receipt CBE returned without marking it completed. */
export const CBE_NOT_SETTLED =
  "CBE has this receipt but does not mark the payment as completed, so it is not confirmed. Open the receipt link to see CBE's own page.";

/** The payment in a CBE answer, when there is one with a reference. */
function cbePayment(text: string): Record<string, unknown> | undefined {
  try {
    const p = obj(obj(JSON.parse(text))?.payment);
    return p && str(p.referenceNo) ? p : undefined;
  } catch {
    return undefined;
  }
}

function obj(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

const CURRENCY_RE = /\b(ETB|USD|EUR|GBP)\b/i;

export class CBENewParser extends BaseParser {
  readonly bankId = "cbe-new";
  readonly bankName = "Commercial Bank of Ethiopia";
  readonly responseType = "json" as const;
  // The current CBE format is looked up by its Receipt ID (a share token);
  // the receipt it returns carries the FT transaction id instead.
  readonly referenceIsOpaqueToken = true;

  // CBE's "no receipt" answers are handled in fetchReceipt; a JSON body
  // without a readable payment is an unexpected shape, not a missing receipt.
  readonly unreadableMessage =
    "CBE answered, but not in a shape cheki can read, so the receipt is not confirmed. Open the receipt link to see CBE's own page.";

  private static readonly API_URL = "https://mbreciept.cbe.com.et/api/receipt";
  /**
   * CBE's receipt page calls this address from its own origin with no app
   * headers; the manifest's headers (Accept, Referer) are sent so cheki asks
   * the way the page does.
   */
  private static readonly HEADERS: Record<string, string> = {
    ...(getBank("cbe")?.formats?.find((f) => f.parser === "cbe-new")?.headers ?? getBank("cbe-new")?.headers ?? {}),
    "User-Agent": BROWSER_UA,
    "Accept": "application/json",
  };

  buildUrl(ref: string): string {
    return `${CBENewParser.API_URL}/${encodeURIComponent(ref)}`;
  }

  protected requestHeaders(): Record<string, string> {
    return { ...CBENewParser.HEADERS };
  }

  /**
   * Field names are the ones CBE's receipt page reads (its own script,
   * 2026-12-24): `payment.payer`, `payment.receiver`, `payment.amount` and so
   * on, with `customer` and `amountInWords` beside `payment`. On a real
   * receipt (2026-12-25) every value is text: amounts and fees "250.00 ETB",
   * dateTime "Oct 3, 2026, 9:05 AM", accounts already masked. A plain number
   * is read too.
   */
  parse(data: string | Buffer, _contentType: string): ParsedReceipt {
    try {
      const json = obj(JSON.parse(data.toString()));
      const p = obj(json?.payment);
      if (!json || !p) return { verified: false };
      const reference = str(p.referenceNo);
      if (!reference) return { verified: false };

      const otherBank = obj(p.otherBank);
      const merchant = obj(p.merchant);
      const bill = obj(p.billPayment);
      const customer = obj(json.customer);

      const senderName = str(p.payer);
      const senderAccount = str(p.payerAccount);
      const receiverName = str(p.receiver) ?? str(otherBank?.accountHolderName) ?? str(merchant?.merchantName) ?? str(bill?.payeeName);
      const receiverAccount = str(p.receiverAccount) ?? str(otherBank?.accountNumber);
      const amount = parseMoney(p.amount);
      const currencyText = str(p.currency) ?? (typeof p.amount === "string" ? p.amount.slice(0, 60).match(CURRENCY_RE)?.[1] : undefined);
      const currency = (currencyText || "ETB").toUpperCase();
      const transactionStatus = cbeStatus(p);

      return {
        // A payment CBE marks failed or pending goes on to the gate, which
        // names the status. Any other payment CBE would not stamp stops here.
        verified: !!((cbeSettled(p) || classifyStatus(transactionStatus) === "failure") && amount !== undefined && amount > 0 && (senderName || receiverName || senderAccount || receiverAccount)),
        senderName,
        senderAccount,
        receiverName,
        receiverAccount,
        amount,
        currency,
        date: str(p.dateTime),
        reference,
        reason: str(p.reason),
        branch: str(customer?.branch),
        transactionType: str(p.platformTransactionType),
        transactionStatus,
        serviceFee: parseMoney(p.commission),
        serviceFeeVat: parseMoney(p.vatOnCommission),
        totalPaid: parseMoney(p.totalDebited),
        amountInWords: str(json.amountInWords),
      };
    } catch {
      return { verified: false };
    }
  }

  /**
   * One request, plus one more when CBE answers 404: by another verifier's
   * report the service sometimes says a receipt it has is not there, and asking
   * again shortly after finds it. Neither answer is treated as "no such
   * receipt", since CBE gives the same answers for a real receipt it no longer
   * serves.
   */
  async fetchReceipt(
    ref: string,
    _account?: string,
    _phone?: string,
    _options?: { fallbackUrl?: string }
  ): Promise<Result<HttpResult>> {
    const notReturned = () =>
      err({
        kind: "EXTRACTION_ERROR" as const,
        bank: this.bankName,
        message: CBE_NOT_RETURNED,
        code: "unconfirmed" as const,
      });
    try {
      let resp = await safeFetch(this.buildUrl(ref), {
        headers: CBENewParser.HEADERS,
        timeoutMs: 10000,
        maxBytes: MAX_TEXT_BYTES,
      });
      if (resp.status === 404) {
        await new Promise((r) => setTimeout(r, CBENewParser.RETRY_404_MS));
        resp = await safeFetch(this.buildUrl(ref), {
          headers: CBENewParser.HEADERS,
          timeoutMs: 10000,
          maxBytes: MAX_TEXT_BYTES,
        });
      }
      if (resp.status === 404 || (resp.status === 502 && cbeCouldNotRetrieve(resp.body))) {
        return notReturned();
      }
      if (resp.status < 200 || resp.status >= 300) {
        return err({
          kind: "ENDPOINT_ERROR" as const,
          bank: this.bankName,
          message: "CBE receipt service unavailable. Try again.",
        });
      }
      // CBE's firewall answers a request it rejects with HTTP 200 and an HTML
      // "Request Rejected" page. That is CBE not answering, not a receipt.
      const text = resp.body.toString("utf8");
      if (!/json/i.test(resp.contentType ?? "") && !/^\s*\{/.test(text)) {
        return err({
          kind: "ENDPOINT_ERROR" as const,
          bank: this.bankName,
          message: "CBE's receipt service did not answer with a receipt. Try again.",
        });
      }
      const payment = cbePayment(text);
      if (payment && !cbeSettled(payment) && classifyStatus(cbeStatus(payment)) !== "failure") {
        return err({ kind: "EXTRACTION_ERROR" as const, bank: this.bankName, message: CBE_NOT_SETTLED, code: "unconfirmed" as const });
      }
      return ok({ status: resp.status, data: text, contentType: "application/json" });
    } catch (e) {
      return err({
        kind: "ENDPOINT_ERROR" as const,
        bank: this.bankName,
        message: `Failed to reach CBE receipt service: ${describeFetchError(e)}`,
      });
    }
  }

  /** Wait before asking again after a 404. Tests set it to 0. */
  static RETRY_404_MS = 1500;
}
