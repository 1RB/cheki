/**
 * Rammis Bank parser.
 *
 * Endpoint: https://invoice.rammisbank.et/pdf?refNo={REFNO}
 *   REFNO is Rammis' numeric transaction reference (6 digits on the receipts
 *   seen, 2026-12-01), the link inside the receipt QR and the PDF's file name.
 *   An unknown refNo answers HTTP 404 with an empty body.
 * Response: the same "Transaction Receipt" PDF template (and vendor) as Hijra
 * Bank, read by src/lib/parsers/hijra.ts. Two layouts are seen:
 *   - June 2025: Sender/Receiver Account (masked), names, Amount, Remark,
 *     Date (Java's "Tue Jun 17 17:59:39 EAT 2025"), serviceType.
 *   - December 2025: also TNX-REF (the refNo itself), Destination Bank,
 *     External RefNo, Channel, Total Debit Amount, Service Type, and FULL
 *     account numbers, which cheki masks (first digit and last 4).
 * When the receipt prints TNX-REF it must equal the refNo asked for; the
 * older layout prints no reference, so the bank answering that refNo is the
 * match.
 */
import { BaseParser } from "./base";
import type { ParsedReceipt } from "../core/types";
import type { Checked } from "../security/reference";
import { checkRefNo, extractPdfLines, parseTransactionReceipt, readTransactionReceipt } from "./hijra";

export class RammisParser extends BaseParser {
  readonly bankId = "rammis";
  readonly bankName = "Rammis Bank";
  readonly responseType = "pdf" as const;
  // Looked up by the printed TNX-REF itself, so the gate compares it.
  readonly referenceIsOpaqueToken = false;
  // A plain number: the gate ignores leading zeros (000123 = 123), as the parser does.
  readonly referenceIsNumeric = true;

  normalizeReference(ref: string): Checked<string> {
    return checkRefNo(ref, this.bankName);
  }

  buildUrl(ref: string): string {
    const id = checkRefNo(ref, this.bankName);
    if (!id.ok) throw new Error(id.message);
    return `https://invoice.rammisbank.et/pdf?refNo=${encodeURIComponent(id.value)}`;
  }

  parse(_data: string | Buffer, _contentType: string): ParsedReceipt {
    // PDF parsing is async; the verifier calls extractPdfText + parsePdfText.
    return { verified: false };
  }

  static parsePdfText(text: string, lookup?: string): ParsedReceipt {
    return parseTransactionReceipt(text, "Rammis Bank", lookup);
  }

  /** parsePdfText plus whether the printed reference differs from `lookup`. */
  static readPdfText(text: string, lookup?: string): { parsed: ParsedReceipt; referenceMismatch: boolean } {
    return readTransactionReceipt(text, "Rammis Bank", lookup);
  }

  static extractPdfText(data: Buffer): Promise<string> {
    return extractPdfLines(data);
  }
}
