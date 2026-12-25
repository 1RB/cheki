/**
 * Verifier - the orchestrator. Pure business logic, no direct I/O.
 *
 * Flow:
 *   1. Resolve the input: a QR payload, a receipt link or a reference
 *      becomes (bank, reference, account, phone). That rewrite lives in
 *      src/lib/reference-input.ts, shared with the cache key so both name
 *      the same fetch. Links are only used to extract those parts; the bank
 *      URL is always rebuilt from a fixed host.
 *   2. Gate the bank: it exists, is live, has a parser, and the account or
 *      phone it needs is present and well formed.
 *   3. Validate the reference (no path/query characters, strict charset).
 *   4. Fetch from the bank (allowlisted hosts only) and parse.
 *   5. Run the shared verification gate (amount, matching reference, a
 *      party, a non-failure status). It fails closed.
 *
 * BOA QR payloads are decrypted only to find the receipt, then looked up at
 * BOA like any other reference. They never verify on their own.
 *
 * Telebirr receipt QR payloads only carry the transaction number
 * (src/lib/qr/telebirr.ts). It is read out and checked exactly like a typed
 * Telebirr reference; nothing else from the QR is used.
 *
 * Dashen Super App receipt QR payloads likewise carry only the FT Ref
 * (src/lib/qr/dashen.ts). The bank endpoint refuses the raw token, so the
 * reference is decoded first and then looked up like a typed one.
 */
import type { Result, Receipt, VerifyRequest, ChekiError, ParsedReceipt, BankManifestEntry } from "./types";
import { ok, err, isNotFoundCode } from "./types";
import { getParser, type RegisteredParser } from "../parsers/registry";
import { getBank, suggestBank } from "../manifest/loader";
import { readQrPayload } from "../qr/chain";
import { resolveReference, type ResolvedReference } from "../reference-input";
import { CBEParser } from "../parsers/cbe";
import { DashenParser, DASHEN_NOT_FOUND } from "../parsers/dashen";
import { BOAParser } from "../parsers/boa";
import { ZemenParser } from "../parsers/zemen";
import { CBEBirrParser } from "../parsers/cbebirr";
import { MpesaParser } from "../parsers/mpesa";
import { ZamZamParser } from "../parsers/zamzam";
import { BunnaParser } from "../parsers/bunna";
import { WegagenParser } from "../parsers/wegagen";
import { SiinqeeParser } from "../parsers/siinqee";
import { HijraParser } from "../parsers/hijra";
import { RammisParser } from "../parsers/rammis";
import { AbayParser } from "../parsers/abay";
import { AmharaParser, AMHARA_NOT_FOUND, AMHARA_UNCONFIRMED } from "../parsers/amhara";
import { verificationGate, gateFailureMessage, gateErrorCode } from "./gate";
import { checkAccountSuffix, checkPhone, checkReference } from "../security/reference";
import { selectFormat, fillTemplate, extraFieldNeeds, accountDigitsFor, DEFAULT_ACCOUNT_DIGITS } from "../manifest/formats";

/** Receipts verified at the same time in one batch. */
export const BATCH_CONCURRENCY = 5;
const MAX_QR_LENGTH = 4096;
/** What a QR-format receipt is called in "This QR code is from a X receipt". */
const QR_RECEIPT_NAME = { telebirr: "Telebirr", dashen: "Dashen", wegagen: "Wegagen", amhara: "Amhara Bank" } as const;

/** BOA has no receipt under this reference + account pair (typed input). */
export const BOA_NOT_FOUND =
  "BOA has no receipt with this reference and account. BOA files some receipts under the payer's account: if you entered the receiving account, try the last 5 digits of the source account.";
/** BOA answered, but not in a shape cheki can read: not a "no record". */
export const BOA_UNREADABLE = "BOA sent an answer cheki could not read, so the receipt is not confirmed. Try again in a minute.";
/** BOA has no receipt under either account a QR names. */
export const BOA_QR_NOT_FOUND = "BOA has no receipt for the reference and accounts on this QR code.";
const MAX_BANK_LENGTH = 32;

/** "Account on the receipt" → "account on the receipt" (keeps "FT" etc. intact). */
function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

function asOptionalString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

/** Strip debugging data before a receipt leaves the core. */
function publicFields(parsed: ParsedReceipt): Omit<ParsedReceipt, "raw" | "verified"> {
  const rest: Partial<ParsedReceipt> = { ...parsed };
  delete rest.raw;
  delete rest.verified;
  return rest as Omit<ParsedReceipt, "raw" | "verified">;
}


/**
 * CBE Birr sent an empty receipt page. From cheki's servers that is not proof
 * of a fake: a real receipt fetched from outside Ethiopia looked the same.
 */
export const CBEBIRR_EMPTY_SHELL_MESSAGE =
  "CBE Birr sent back an empty receipt page, so this could not be confirmed. The receipt number and payer phone number may not match: check both, or open the receipt on CBE Birr's own site.";

/**
 * A receipt link that only opens on Ethiopian networks (eBirr's
 * transactioninfo.ebirr.com is not in public DNS). Ends with a colon:
 * errorToMessage appends the link.
 */
export const LOCAL_ONLY_MESSAGE =
  "This receipt link only opens on Ethiopian networks, so cheki's server can't check it. Open it on a phone on an Ethiopian network and compare the amount, the receiver and the date:";

/** Siinqee's page answered, but not with a successful receipt for this reference. */
export const SIINQEE_NOT_CONFIRMED =
  "Siinqee Bank's page did not show a successful transaction for this reference, so it cannot be confirmed as a receipt. Check the reference (letter case matters) or ask the sender for the receipt link.";

export class Verifier {
  /**
   * Verify a single receipt. Never throws: unexpected failures become
   * INTERNAL_ERROR so one bad item cannot sink a batch.
   */
  async verify(request: VerifyRequest): Promise<Result<Receipt, ChekiError>> {
    const startTime = Date.now();
    try {
      return await this.resolve(request, startTime, 0);
    } catch {
      return err({ kind: "INTERNAL_ERROR", message: "Verification failed unexpectedly. Try again." });
    }
  }

  /**
   * Verify multiple receipts, at most BATCH_CONCURRENCY at a time, keeping
   * the input order.
   */
  async verifyBatch(requests: VerifyRequest[]): Promise<Result<Receipt, ChekiError>[]> {
    const results: Result<Receipt, ChekiError>[] = new Array(requests.length);
    let next = 0;
    const worker = async () => {
      while (next < requests.length) {
        const i = next++;
        results[i] = await this.verify(requests[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, requests.length) }, worker));
    return results;
  }

  // ─── Input resolution ─────────────────────────────────────────────

  /**
   * Turn the request into what the bank is asked. `request.fromLink` (set
   * only by the QR branches below) says the reference was printed rather
   * than typed, so it is case-normalised but never compacted; see
   * src/lib/reference-input.ts, which is the one place that reads a link
   * and the one place that canonicalises a reference.
   */
  private async resolve(request: VerifyRequest, startTime: number, depth: number): Promise<Result<Receipt, ChekiError>> {
    if (depth > 2) {
      return err({ kind: "MISSING_INPUT", field: "reference", message: "Could not resolve this receipt." });
    }
    const bank = asOptionalString(request.bank);
    const reference = asOptionalString(request.reference)?.trim();
    const accountNumber = asOptionalString(request.accountNumber)?.trim() || undefined;
    const phoneNumber = asOptionalString(request.phoneNumber)?.trim() || undefined;
    const qrData = asOptionalString(request.qrData)?.trim();

    if (!reference && !qrData) {
      return err({
        kind: "MISSING_INPUT",
        field: "reference",
        message: "Reference number, receipt URL, or QR data is required.",
      });
    }

    // QR payloads
    if (qrData) {
      if (qrData.length > MAX_QR_LENGTH) {
        return err({ kind: "MISSING_INPUT", field: "qrData", message: "QR data is too long." });
      }
      // A QR that names its own bank is checked with the bank it names. The
      // chain (src/lib/qr/chain.ts) decides which format this is and in what
      // order the formats are tried, so the detector, the panel and this
      // branch cannot disagree about it. A caller that named a different
      // bank is told which bank the QR is from, never re-routed to it.
      const qr = readQrPayload(qrData);
      if (qr.format && qr.format !== "boa") {
        const named = (bank || "").trim().toLowerCase();
        if (named && named !== qr.format) {
          return err({
            kind: "MISSING_INPUT",
            field: "qrData",
            message: `This QR code is from a ${QR_RECEIPT_NAME[qr.format]} receipt. Check it with bank "${qr.format}".`,
          });
        }
        // A Telebirr or Dashen QR carries only the number the bank looks the
        // receipt up by (CRC-checked for Telebirr, XOR a fixed key for Dashen,
        // which the endpoint refuses raw with HTTP 401); a Wegagen QR carries
        // the 24-character share id. Either way only that value is used, and
        // it is checked exactly like a typed one.
        return this.resolve({ bank: qr.format, reference: qr.reference, fromLink: true }, startTime, depth + 1);
      }
      if ((bank || "").toLowerCase() === "boa") {
        return this.verifyBoaQr(qrData, startTime, depth);
      }
      // A receipt link inside the QR, or a plain reference the QR printed.
      // Either way it is the QR that typed it: case-normalised, never
      // compacted. An unknown URL is rejected here, never fetched and never
      // used as a reference.
      const qrRead = resolveReference({ bank: bank ?? "", reference: qrData, accountNumber, phoneNumber, fromLink: true });
      if (qrRead.kind === "unrecognised-link") {
        return err({
          kind: "MISSING_INPUT",
          field: "qrData",
          message: "This QR code is not a receipt link cheki recognises.",
        });
      }
      // A link only Ethiopian networks can open (eBirr's transactioninfo
      // host) arrives here too, when the QR is a picture of that link:
      // nothing is fetched, the rebuilt link goes back.
      if (qrRead.kind === "link" && qrRead.link.localOnlyUrl) {
        return this.localOnly(qrRead.link.bank, qrRead.link.localOnlyUrl);
      }
      // A CBE Birr receipt QR is its own receipt link: the receipt number
      // and the payer phone it was issued for (TID + PH). Like a Telebirr
      // QR it names its bank, and the pair in it wins over a typed phone,
      // since CBE Birr only answers for the pair that belongs together.
      if (qrRead.kind === "link" && qrRead.link.bank === "cbebirr") {
        const named = (bank || "").trim().toLowerCase();
        if (named && named !== "cbebirr") {
          return err({
            kind: "MISSING_INPUT",
            field: "qrData",
            message: "This QR code is from a CBE Birr receipt. Check it with bank \"cbebirr\".",
          });
        }
        return this.verifyReference(
          { bank: "cbebirr", reference: qrRead.input.reference, phoneNumber: qrRead.link.phoneNumber ?? phoneNumber, fromLink: true },
          startTime
        );
      }
      return this.verifyReference(qrRead.input, startTime);
    }

    // A receipt link, or a typed reference for the bank the caller named.
    const read = resolveReference({ bank, reference, accountNumber, phoneNumber, fromLink: request.fromLink });
    if (read.kind === "unrecognised-link") {
      return err({
        kind: "MISSING_INPUT",
        field: "reference",
        message: "Could not detect bank from URL. Please paste the reference number manually.",
      });
    }
    // A link only Ethiopian networks can open (eBirr's transactioninfo
    // host): nothing is fetched. The link, rebuilt on its fixed host, goes
    // back with the same "not checked" answer the geo-blocked banks give.
    if (read.kind === "link" && read.link.localOnlyUrl) {
      return this.localOnly(read.link.bank, read.link.localOnlyUrl);
    }
    return this.verifyReference(read.input, startTime);
  }

  /** A receipt link cheki's server cannot open at all: hand the link back, never a verdict. */
  private localOnly(bankId: string, url: string): Result<Receipt, ChekiError> {
    const entry = getBank(bankId);
    if (!entry || entry.status !== "live") return err({ kind: "BANK_NOT_SUPPORTED", bank: bankId });
    return err({ kind: "ENDPOINT_ERROR", bank: entry.name, message: LOCAL_ONLY_MESSAGE, fallbackUrl: url });
  }

  // ─── Bank + input gates, fetch, parse, verification gate ─────────────

  /**
   * Ask the bank for one receipt. `input` is already resolved: the reference
   * is in its bank's canonical form (src/lib/reference-input.ts), so what is
   * left here is the gates, the fetch, the parse and the verification gate.
   * `input.fromLink` is not read again; it was applied to the reference.
   */
  private async verifyReference(input: ResolvedReference, startTime: number): Promise<Result<Receipt, ChekiError>> {
    const bank = input.bank;
    if (!bank) {
      return err({ kind: "MISSING_INPUT", field: "bank", message: "Bank is required." });
    }

    // Bank codes are short. A huge value is neither looked up, fuzzy-matched
    // (suggestBank is quadratic in its input) nor echoed back in full.
    if (bank.length > MAX_BANK_LENGTH) {
      return err({ kind: "BANK_NOT_SUPPORTED", bank: bank.slice(0, MAX_BANK_LENGTH) });
    }

    const manifestEntry = getBank(bank);
    if (!manifestEntry) {
      const suggestion = suggestBank(bank);
      return err({
        kind: "BANK_NOT_SUPPORTED",
        bank,
        suggestion: suggestion && suggestion !== bank ? suggestion : undefined,
      });
    }

    if (manifestEntry.status === "in-development") {
      return err({
        kind: "BANK_NOT_SUPPORTED",
        bank,
        message: `${manifestEntry.name} is in development and not yet supported.`,
      });
    }

    // Pick the receipt format from the input's shape (current formats first).
    // This never costs a bank request: exactly one format is fetched.
    const selection = selectFormat(manifestEntry, input);
    if (!selection.ok) {
      return err({ kind: "MISSING_INPUT", field: selection.field, message: selection.message });
    }
    const format = selection.format;

    const parser = getParser((format?.parser ?? manifestEntry.id).toLowerCase());
    if (!parser) {
      return err({
        kind: "BANK_NOT_SUPPORTED",
        bank,
        message: `No parser registered for ${manifestEntry.name}.`,
      });
    }

    const { needsAccount, needsPhone } = extraFieldNeeds(format, manifestEntry);

    // Account number (only the suffix the bank needs, digits only)
    let account: string | undefined;
    if (needsAccount) {
      if (!input.accountNumber) {
        return err({
          kind: "MISSING_INPUT",
          field: "accountNumber",
          message: `${manifestEntry.name} requires the ${lowerFirst(manifestEntry.accountLabel || "account number")}.`,
        });
      }
      const digits = accountDigitsFor(format, manifestEntry) ?? DEFAULT_ACCOUNT_DIGITS;
      const checked = checkAccountSuffix(input.accountNumber, digits);
      if (!checked.ok) return err({ kind: "MISSING_INPUT", field: "accountNumber", message: checked.message });
      account = checked.value;
    }

    // Phone number (CBE Birr)
    let phone: string | undefined;
    if (needsPhone) {
      if (!input.phoneNumber) {
        return err({
          kind: "MISSING_INPUT",
          field: "phoneNumber",
          message: `${manifestEntry.name} requires the payer's phone number.`,
        });
      }
      const checked = checkPhone(input.phoneNumber);
      if (!checked.ok) return err({ kind: "MISSING_INPUT", field: "phoneNumber", message: checked.message });
      // A bank may need one canonical form (CBE Birr: 251XXXXXXXXX, as in its own links).
      const canonical = parser.normalizePhone ? parser.normalizePhone(checked.value) : checked;
      if (!canonical.ok) return err({ kind: "MISSING_INPUT", field: "phoneNumber", message: canonical.message });
      phone = canonical.value;
    }

    // Reference: strict charset, no path or query characters.
    const refCheck = parser.normalizeReference(input.reference);
    if (!refCheck.ok) {
      return err({ kind: "REF_ERROR", bank: manifestEntry.name, message: refCheck.message });
    }
    const ref = refCheck.value;

    let fallbackUrl: string;
    try {
      fallbackUrl = parser.buildUrl(ref, account, phone);
    } catch (e) {
      return err({
        kind: "REF_ERROR",
        bank: manifestEntry.name,
        message: e instanceof Error ? e.message : "Invalid reference.",
      });
    }

    // The page that shows what the bank answered: the format's receipt page
    // when it has one people can open, otherwise the URL cheki fetched. A
    // "not found" carries it, so the user can see the bank's own answer.
    const checkedUrl = format?.link ? fillTemplate(format.link, { ref, account, phone }) : fallbackUrl;
    /** The bank answered but did not confirm: say where. A bank that did not answer has nothing to show. */
    const withCheckedUrl = (e: ChekiError): ChekiError =>
      e.kind === "EXTRACTION_ERROR" && /^https:\/\//i.test(checkedUrl) ? { ...e, checkedUrl } : e;

    const fetchResult = await parser.fetchReceipt(ref, account, phone, { fallbackUrl });
    if (!fetchResult.ok) return err(withCheckedUrl(fetchResult.error));

    const { data, contentType } = fetchResult.value;
    const parsedResult = await this.parseResponse(manifestEntry, parser, data, contentType, ref, fallbackUrl);
    if (!parsedResult.ok) return err(withCheckedUrl(parsedResult.error));
    const parsed = parsedResult.value;

    // The gate's reference check is skipped only when the parser says this
    // bank is looked up by an opaque token (e.g. cbe-new's Receipt ID).
    const gate = verificationGate(parsed, {
      referenceIsOpaqueToken: parser.referenceIsOpaqueToken,
      referenceIsNumeric: parser.referenceIsNumeric === true,
      requestedReference: ref,
    });
    if (!gate.ok) {
      return err({
        kind: "EXTRACTION_ERROR",
        bank: manifestEntry.name,
        message: gateFailureMessage(gate),
        code: gateErrorCode(gate.reason),
        // The verdict card shows the bank's own status word ("Failed", "Pending").
        ...(gate.reason === "status" && gate.detail ? { detail: gate.detail } : {}),
        ...(/^https:\/\//i.test(checkedUrl) ? { checkedUrl } : {}),
      });
    }

    return ok({
      ...publicFields(parsed),
      verified: true,
      bank: manifestEntry.name,
      bankCode: manifestEntry.id,
      reference: parsed.reference || ref,
      // The bank's own receipt page when the format has one people can open
      // (CBE's mbreciept link, Dashen's receipt page); otherwise the URL fetched.
      sourceUrl: format?.receiptPage === "redirect" && format.link ? fillTemplate(format.link, { ref, account, phone }) : fallbackUrl,
      durationMs: Date.now() - startTime,
    });
  }

  /** Bank-specific body handling (PDF text extraction) before the gate. */
  private async parseResponse(
    manifestEntry: BankManifestEntry,
    parser: RegisteredParser,
    data: string | Buffer,
    contentType: string,
    requestedReference: string,
    receiptUrl?: string
  ): Promise<Result<ParsedReceipt, ChekiError>> {
    // Keyed by the parser, not the bank: one bank can have a PDF format
    // (CBE legacy) and a JSON one (CBE current).
    const id = parser.bankId.toLowerCase();
    // PDF banks. `htmlOk` banks (Dashen) normally answer with an HTML receipt
    // page that parser.parse() reads below; a PDF from them (legacy host) is
    // still text-extracted here. Either way the result goes through the gate.
    const pdfParsers: Record<
      string,
      {
        extract: (b: Buffer) => Promise<string>;
        parse: (t: string, requested: string) => { parsed: ParsedReceipt; referenceMismatch?: boolean };
        hint: string;
        htmlOk?: boolean;
      }
    > = {
      cbe: { extract: CBEParser.extractPdfText, parse: (t) => ({ parsed: CBEParser.parsePdfText(t) }), hint: "The reference or account may be incorrect." },
      dashen: { extract: DashenParser.extractPdfText, parse: (t) => ({ parsed: DashenParser.parsePdfText(t) }), hint: "Check the FT Ref.", htmlOk: true },
      // Zemen's gate check is skipped (opaque token), so the parser itself
      // requires the receipt's Reference No to match the token's tail.
      zemen: { extract: ZemenParser.extractPdfText, parse: (t, requested) => ({ parsed: ZemenParser.parsePdfText(t, requested) }), hint: "Check the reference number." },
      // Hijra and Rammis: when the receipt prints its own reference (TNX-REF)
      // the parser requires it to equal the refNo asked for. A readable
      // receipt with a different reference is reported as gate:reference.
      hijra: { extract: HijraParser.extractPdfText, parse: (t, requested) => HijraParser.readPdfText(t, requested), hint: "Check the number after refNo= in the receipt QR link." },
      rammis: { extract: RammisParser.extractPdfText, parse: (t, requested) => RammisParser.readPdfText(t, requested), hint: "Check the number after refNo= in the receipt QR link." },
    };
    const pdf = Object.hasOwn(pdfParsers, id) ? pdfParsers[id] : undefined;

    if (pdf) {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      const isPdf = buf.toString("ascii", 0, 4).includes("%PDF");
      if (isPdf) {
        const { parsed, referenceMismatch } = pdf.parse(await pdf.extract(buf), requestedReference);
        if (!parsed.verified && referenceMismatch) {
          return err({
            kind: "EXTRACTION_ERROR",
            bank: manifestEntry.name,
            message: gateFailureMessage({ ok: false, reason: "reference" }),
            code: gateErrorCode("reference"),
          });
        }
        if (!parsed.verified) {
          return err({
            kind: "EXTRACTION_ERROR",
            bank: manifestEntry.name,
            message: `Could not parse the receipt PDF. ${pdf.hint}`,
            code: "unreadable",
          });
        }
        return ok(parsed);
      }
      if (!pdf.htmlOk) {
        return err({
          kind: "EXTRACTION_ERROR",
          bank: manifestEntry.name,
          message: `The bank did not return a valid receipt PDF. ${pdf.hint}`,
          code: "unreadable",
        });
      }
    }

    // CBE Birr: a real receipt is a PDF (confirmed 2026-10-16); the body is
    // read as bytes, under the PDF size cap, and HTML is still parsed in case
    // the bank changes format. A TID/PH pair that does not match is an empty
    // Telerik shell. A typo in the phone gives the same page as a fake
    // receipt, so the shell is "could not confirm" (with a hint to check the
    // pair and CBE Birr's own receipt link), never "not found". A parsed
    // receipt still goes through the gate.
    if (id === "cbebirr") {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      const isPdf = CBEBirrParser.isPdf(buf);
      const html = isPdf ? "" : buf.toString("utf8");
      const parsed = CBEBirrParser.parseText(isPdf ? await CBEBirrParser.extractPdfText(buf) : CBEBirrParser.htmlToText(html));
      if (!parsed.verified) {
        if (html && CBEBirrParser.isEmptyShell(html)) {
          return err({
            kind: "ENDPOINT_ERROR",
            bank: manifestEntry.name,
            message: CBEBIRR_EMPTY_SHELL_MESSAGE,
            ...(receiptUrl ? { fallbackUrl: receiptUrl } : {}),
          });
        }
        return err({
          kind: "EXTRACTION_ERROR",
          bank: manifestEntry.name,
          message: "Could not read the CBE Birr receipt. Check the receipt number and the payer phone number.",
          code: "unreadable",
        });
      }
      return ok(parsed);
    }

    // M-Pesa: a JSON envelope carrying the receipt as a base64 PDF
    // ({responseCode, responseDescription, base64Data}). The envelope and the
    // decoded PDF are size-checked before any text extraction.
    if (id === "mpesa") {
      const { parsed, envelope } = await MpesaParser.parseEnvelope(data);
      if (!envelope.ok) {
        const message =
          envelope.reason === "upstream-error"
            ? `M-Pesa did not return a receipt for this transaction number${envelope.description ? ` (${envelope.description})` : ""}. Check the transaction number.`
            : envelope.reason === "too-large"
              ? "M-Pesa returned a receipt larger than cheki accepts."
              : "M-Pesa did not return a valid receipt.";
        // The upstream has no such receipt; anything else is an answer cheki
        // could not read.
        return err({ kind: "EXTRACTION_ERROR", bank: manifestEntry.name, message, code: envelope.reason === "upstream-error" ? "notFound" : "unreadable" });
      }
      if (!parsed.verified) {
        return err({
          kind: "EXTRACTION_ERROR",
          bank: manifestEntry.name,
          message: "Could not read the M-Pesa receipt PDF. Check the transaction number.",
          code: "unreadable",
        });
      }
      return ok(parsed);
    }

    // ZamZam: an unknown receipt id is HTTP 200 with the body `null`. The
    // record must carry the id it was looked up by (the gate treats the id as
    // an opaque key, so this is where it is matched).
    if (id === "zamzam") {
      const { parsed, notFound } = ZamZamParser.parseRecord(data, requestedReference);
      if (!parsed.verified) {
        return err({
          kind: "EXTRACTION_ERROR",
          bank: manifestEntry.name,
          message: notFound
            ? "ZamZam Bank has no receipt with this id. Check the number at the end of the receipt link."
            : "Could not read the ZamZam Bank receipt.",
          code: notFound ? "notFound" : "unreadable",
        });
      }
      return ok(parsed);
    }

    // Bunna: one JSON envelope either way. FAILURE ("Something went wrong!")
    // is what Bunna says for an unknown token, a malformed one and its own
    // errors alike, so it is "not confirmed", with the receipt page to open.
    if (id === "bunna") {
      const { parsed, notFound } = BunnaParser.parseAdvice(data);
      if (!parsed.verified) {
        return err({
          kind: "EXTRACTION_ERROR",
          bank: manifestEntry.name,
          message: notFound
            ? "Bunna Bank did not return a receipt for this link. Check that the whole link was copied, or scan the receipt QR."
            : "Could not read the Bunna Bank receipt.",
          code: notFound ? "notFound" : "unreadable",
        });
      }
      return ok(parsed);
    }

    // Wegagen: an unknown share id is HTTP 200 with the body `Transaction not
    // found in Daily or History`. The share id is the printed reference plus
    // three more fields, so it can never equal the record's own reference
    // (the gate treats it as an opaque token); parseRecord checks the prefix.
    if (id === "wegagen") {
      const { parsed, notFound } = WegagenParser.parseRecord(data, requestedReference);
      if (!parsed.verified) {
        return err({
          kind: "EXTRACTION_ERROR",
          bank: manifestEntry.name,
          message: notFound
            ? "Wegagen Bank has no transaction with this share id. Check the 24 characters after ?id= in the share link."
            : "Could not read the Wegagen Bank receipt.",
          code: notFound ? "notFound" : "unreadable",
        });
      }
      return ok(parsed);
    }

    // Siinqee: an HTML page (or a PDF) read by its labels. Verified only with
    // "Transaction is successful" and the exact, case-sensitive reference
    // that was asked for. What Siinqee answers for an unknown reference has
    // not been seen, so anything else is "not confirmed", never "not found".
    if (id === "siinqee") {
      const { parsed, miss } = await SiinqeeParser.parseResponse(data, requestedReference);
      if (!parsed.verified) {
        return err({
          kind: "EXTRACTION_ERROR",
          bank: manifestEntry.name,
          message:
            miss === "reference"
              ? "The bank returned a receipt with a different reference than the one you entered."
              : miss === "pdf"
                ? "Could not read the Siinqee Bank receipt PDF, so it cannot be confirmed as a receipt."
                : SIINQEE_NOT_CONFIRMED,
          // The card reads the code, never the wording: a returned receipt
          // under another reference is a mismatch; anything else Siinqee did
          // not confirm is amber "not confirmed", never "no such receipt".
          code: miss === "reference" ? "gate:reference" : "unconfirmed",
        });
      }
      return ok(parsed);
    }

    // Abay: looked up by a 27-character share token the receipt never prints
    // whole (the gate treats it as opaque), so parseInfo requires the
    // receipt's Reference No to be the token's first 16 characters.
    if (id === "abay") {
      const { parsed, miss } = AbayParser.parseInfo(data, requestedReference);
      if (!parsed.verified) {
        return err({
          kind: "EXTRACTION_ERROR",
          bank: manifestEntry.name,
          message:
            miss === "reference"
              ? "The bank returned a receipt with a different reference than the one in the link."
              : "Could not read the Abay Bank receipt page. Check that the whole link was copied, or scan the receipt QR.",
          code: miss === "reference" ? "gate:reference" : "unreadable",
        });
      }
      return ok(parsed);
    }

    // Amhara: looked up by the FT reference itself. The record must echo that
    // reference and carry the completed status ("MAT"); an unknown reference
    // never reaches here (HTTP 400 or 500 with Amhara's error envelope is
    // handled in AmharaParser.toAttempt).
    if (id === "amhara") {
      const { parsed, miss, detail } = AmharaParser.parseRecord(data, requestedReference);
      if (!parsed.verified) {
        if (miss === "status") {
          return err({
            kind: "EXTRACTION_ERROR",
            bank: manifestEntry.name,
            message: gateFailureMessage({ ok: false, reason: "status", detail }),
            code: "gate:status",
            ...(detail ? { detail } : {}),
          });
        }
        return err({
          kind: "EXTRACTION_ERROR",
          bank: manifestEntry.name,
          message:
            miss === "reference"
              ? "The bank returned a receipt with a different reference than the one you entered."
              : miss === "notFound"
                ? AMHARA_NOT_FOUND
                : miss === "unconfirmed"
                  ? AMHARA_UNCONFIRMED
                : "Could not read the Amhara Bank receipt.",
          code: miss === "reference" ? "gate:reference" : miss === "notFound" || miss === "unconfirmed" ? miss : "unreadable",
        });
      }
      return ok(parsed);
    }

    // BOA answers an unknown reference + account pair with "Invalid reference
    // number". BOA files some receipts under the source account instead of
    // the receiver's, so the message says which other account to try. Any
    // other unreadable answer is not BOA saying "no": it stays unconfirmed.
    if (id === "boa") {
      const { parsed, notFound } = (parser as BOAParser).parseLookup(data, contentType);
      if (!parsed.verified) {
        return notFound
          ? err({ kind: "EXTRACTION_ERROR", bank: manifestEntry.name, message: BOA_NOT_FOUND, code: "notFound:otherAccount" })
          : err({ kind: "ENDPOINT_ERROR", bank: manifestEntry.name, message: BOA_UNREADABLE });
      }
      return ok(parsed);
    }

    if (id === "dashen") {
      const parsed = parser.parse(data, contentType);
      if (!parsed.verified) {
        const text = typeof data === "string" ? data : data.toString("utf8");
        const missing = /transaction not found/i.test(text.slice(0, 4096));
        return err({
          kind: "EXTRACTION_ERROR",
          bank: manifestEntry.name,
          message: missing ? DASHEN_NOT_FOUND : "Could not read the Dashen receipt. Check the FT Ref.",
          code: missing ? "notFound" : "unreadable",
        });
      }
      return ok(parsed);
    }

    const parsed = parser.parse(data, contentType);
    if (!parsed.verified) {
      // A parser whose bank sends "no such receipt" before parse (CBE's
      // current format) says so: what reaches here was answered but unreadable.
      if (parser.unreadableMessage) {
        return err({ kind: "EXTRACTION_ERROR", bank: manifestEntry.name, message: parser.unreadableMessage, code: "unreadable" });
      }
      return err({ kind: "EXTRACTION_ERROR", bank: manifestEntry.name, message: "Receipt not found or invalid.", code: "notFound" });
    }
    return ok(parsed);
  }

  // ─── BOA QR ───────────────────────────────────────────────────────

  /**
   * A BOA QR is AES-encrypted with a key that is public, so anyone can make
   * one. The decrypted reference and receiver account are only used to look
   * the receipt up at BOA; the result shown is BOA's, not the QR's.
   */
  private async verifyBoaQr(qrData: string, startTime: number, depth: number): Promise<Result<Receipt, ChekiError>> {
    const manifestEntry = getBank("boa");
    const parser = getParser("boa") as BOAParser | undefined;
    if (!manifestEntry || !parser || manifestEntry.status !== "live") {
      return err({ kind: "BANK_NOT_SUPPORTED", bank: "boa" });
    }

    const decoded = parser.decryptQr(qrData);
    if (!decoded.reference) {
      return err({
        kind: "EXTRACTION_ERROR",
        bank: manifestEntry.name,
        message: "Could not decrypt the QR code. It may be malformed or not a BOA receipt.",
        code: "unreadable",
        local: true,
      });
    }

    // Both parts must be checkable before anything is fetched. A QR with an
    // invalid reference, or a receiving account that is missing or masked
    // ("1****42674"), can't be looked up at BOA, so it is an error, never a
    // decoded-only result.
    const digits = accountDigitsFor(undefined, manifestEntry) ?? DEFAULT_ACCOUNT_DIGITS;
    const refCheck = checkReference(decoded.reference);
    if (!refCheck.ok) {
      return err({
        kind: "EXTRACTION_ERROR",
        bank: manifestEntry.name,
        message: "The QR code does not contain a valid BOA reference, so it can't be checked with the bank.",
        code: "unreadable",
        local: true,
      });
    }
    const accountCheck = decoded.receiverAccount ? checkAccountSuffix(decoded.receiverAccount, digits) : null;
    if (!accountCheck || !accountCheck.ok) {
      return err({
        kind: "EXTRACTION_ERROR",
        bank: manifestEntry.name,
        message: "The QR code does not contain a full receiving account number, so it can't be checked with the bank.",
        code: "unreadable",
        local: true,
      });
    }

    const decodedOnly = (): Result<Receipt, ChekiError> =>
      ok({
        ...publicFields(decoded),
        verified: false,
        decodedOnly: true,
        bank: manifestEntry.name,
        bankCode: manifestEntry.id,
        reference: refCheck.value,
        sourceUrl: "qr://boa",
        durationMs: Date.now() - startTime,
      });

    let lookup = await this.resolve(
      { bank: "boa", reference: refCheck.value, accountNumber: decoded.receiverAccount, fromLink: true },
      startTime,
      depth + 1
    );

    // BOA files some receipts under the source account's suffix instead of
    // the receiver's (seen on an Apollo app transfer within BOA, 2026-10-19:
    // the receiver suffix answered "Invalid reference number", the source
    // suffix found the receipt). The QR carries both, so when BOA has no
    // record under the receiver, ask once more under the source account. It
    // is the same QR's own field, never a guess, and BOA still decides.
    const senderCheck = decoded.senderAccount ? checkAccountSuffix(decoded.senderAccount, digits) : null;
    if (
      !lookup.ok &&
      lookup.error.kind === "EXTRACTION_ERROR" &&
      isNotFoundCode(lookup.error.code) &&
      senderCheck?.ok &&
      senderCheck.value !== accountCheck.value
    ) {
      const bySender = await this.resolve(
        { bank: "boa", reference: refCheck.value, accountNumber: decoded.senderAccount, fromLink: true },
        startTime,
        depth + 1
      );
      // Only a found receipt replaces the first answer. If this second request
      // fails, BOA's "no record" under the receiver stands, so a QR is never
      // shown as decodedOnly after BOA already said it has no such receipt.
      if (bySender.ok) lookup = bySender;
    }
    // The typed-input hint (try the other account) does not apply to a QR:
    // cheki already asked under every full account the QR names.
    if (!lookup.ok && lookup.error.kind === "EXTRACTION_ERROR" && isNotFoundCode(lookup.error.code)) {
      lookup = err({ ...lookup.error, message: BOA_QR_NOT_FOUND, code: "notFound" });
    }

    if (lookup.ok) {
      // The bank's amount wins. A QR that claims a different amount than the
      // bank's record is a forgery signal, so it fails.
      if (
        decoded.amount !== undefined &&
        lookup.value.amount !== undefined &&
        Math.abs(decoded.amount - lookup.value.amount) > 0.009
      ) {
        return err({
          kind: "EXTRACTION_ERROR",
          bank: manifestEntry.name,
          message: "The QR code does not match the bank's record for this receipt.",
          code: "qrMismatch",
        });
      }
      return lookup;
    }

    // A real lookup was attempted and BOA could not be reached: show what the
    // QR says, clearly unconfirmed. decodedOnly is only ever reached here.
    if (lookup.error.kind === "ENDPOINT_ERROR") return decodedOnly();

    // BOA answered and has no matching receipt (or it failed the gate).
    return lookup;
  }
}
