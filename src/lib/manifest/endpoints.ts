/**
 * Endpoint reference data, one entry per manifest bank.
 *
 * banks.json stays the source of truth for the endpoint template, status,
 * response type, geo-blocking and input fields. This file adds what a
 * contributor needs on top (where to find each placeholder, traps, the
 * unknown-reference error shape, gotchas, a dated changelog) plus the probe
 * the hourly health check sends. Both the /endpoints page and
 * scripts/health-check.ts read it, and tests/manifest/endpoints.test.ts fails
 * when a manifest bank has no entry here, so the docs cannot drift.
 */
import { getAllBanks } from "./loader";
import type { BankManifestEntry } from "../core/types";

export interface PlaceholderDoc {
  /** Placeholder as written in the template, e.g. "{REFERENCE}". */
  name: string;
  what: string;
  whereToFind: string;
  /** Length and character pattern. */
  format: string;
  traps?: string;
  /** False when the format is not proven against a real receipt. */
  confirmed?: boolean;
}

export interface ProbeExpectation {
  status?: number;
  /** Substring of the Content-Type header. */
  contentType?: string;
  /** Every string must appear in the body. */
  bodyIncludes?: string[];
  /** The whole body (trimmed) must be exactly this, e.g. ZamZam's "null" for an unknown id. */
  bodyIs?: string;
}

export interface ProbeSpec {
  /** Parser whose buildUrl makes the probe URL (defaults to the bank id). */
  parser?: string;
  ref: string;
  account?: string;
  phone?: string;
  /** Use the manifest headers for this bank (e.g. CBE QR receipts). */
  useManifestHeaders?: boolean;
  /**
   * Send the parser's own request headers (ZamZam: its public Basic
   * credential, which is kept in the parser, not in banks.json).
   */
  useParserHeaders?: boolean;
  expect: ProbeExpectation;
  /** Where and when the shape was observed. */
  observed: string;
}

export interface LegacyFormatDoc {
  /** Manifest format id. */
  formatId: string;
  placeholders: PlaceholderDoc[];
  redactedExample?: string;
  unknownRef: string;
  /** Probed by the health check as its own row (id "<bank>:<formatId>"); never fails the run. */
  probe?: ProbeSpec;
}

export interface EndpointDoc {
  id: string;
  /** Display label on /status rows and /endpoints panels. Empty means the manifest shortName. */
  label: string;
  inputNeeded: string;
  /** The contribute box asks for the full share link first. */
  preferLink?: boolean;
  /** Overrides the manifest response type label when it is not settled. */
  responseTypeLabel?: string;
  placeholders: PlaceholderDoc[];
  redactedExample?: string;
  fieldsParsed: string[];
  unknownRef: string;
  gotchas: string[];
  /** Status notes. Endpoint moves and format switches live in the manifest's endpointHistory. */
  changelog: { date: string; note: string }[];
  /** Another manifest id this entry is a parser alias of (no card of its own on /endpoints). */
  aliasOf?: string;
  /** Docs and health probes for the bank's older formats (manifest formats with status legacy). */
  legacy?: LegacyFormatDoc[];
  /** Repo-relative paths. */
  parserSource?: string;
  fixture?: string;
  /** Probe for the health check, or why there is none. */
  probe: ProbeSpec | { skip: "no-endpoint" };
}

const EBIRR_FIELDS = ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference"];
const NOT_FOUND_PAGE = { status: 200, contentType: "text/html", bodyIncludes: ["Not Found Page"] };

function ebirrTenant(id: string, label: string, tenant: string): EndpointDoc {
  return {
    id,
    label,
    inputNeeded: "Receipt link (tenant/token)",
    preferLink: true,
    placeholders: [
      {
        name: "{token}",
        what: `The ${label} receipt token on the shared eBirr platform (tenant "${tenant}").`,
        whereToFind: "The receipt link in the SMS or the share button in the app. It is the last path segment.",
        format: "Alphanumeric, length not yet confirmed.",
        confirmed: false,
      },
    ],
    redactedExample: `https://receipt.ebirr.com/${tenant}/XXXXXXXXXXXX`,
    fieldsParsed: EBIRR_FIELDS,
    unknownRef: 'HTTP 200 text/html, a short page with "Not Found Page".',
    gotchas: [
      "An unknown token still returns HTTP 200, so the parser must check the page body.",
      `The tenant route exists, but the ${label} receipt layout is not confirmed with a real receipt yet.`,
    ],
    changelog: [],
    parserSource: "src/lib/parsers/ebirr.ts",
    fixture: "tests/parsers/ebirr.test.ts",
    probe: {
      parser: "ebirr",
      ref: `${tenant}/chekiprobe000000`,
      expect: NOT_FOUND_PAGE,
      observed: "Oregon, US, 2026-10-10",
    },
  };
}

function unknownBank(id: string): EndpointDoc {
  return {
    id,
    label: "",
    inputNeeded: "Unknown",
    placeholders: [],
    fieldsParsed: [],
    unknownRef: "Unknown. No public receipt endpoint is known yet.",
    gotchas: ["We have not found a public receipt link for this bank. A shared receipt link or QR code is the fastest way to find one."],
    changelog: [],
    probe: { skip: "no-endpoint" },
  };
}

export const endpointDocs: EndpointDoc[] = [
  {
    id: "cbe",
    label: "CBE",
    inputNeeded: "Receipt ID or mbreciept.cbe.com.et link (older receipts: FT reference + last 8 digits of the receiving account)",
    preferLink: true,
    placeholders: [
      {
        name: "{RECEIPT_ID}",
        what: "The CBE Receipt ID: the last part of the receipt link the CBE app shares.",
        whereToFind: "Share the receipt from the CBE app, or scan its QR code. The link is mbreciept.cbe.com.et/{Receipt ID}. cheki reads it through CBE's JSON API at mb.cbe.com.et.",
        format: "Opaque token, letters and digits: fHCx... on v1 receipts, v2-... on newer ones. Length varies (about 18 to 24 characters).",
        traps: "It is not the FT reference. An FT reference sent to this API answers \"Invalid or tampered legacy token\".",
      },
    ],
    redactedExample: "https://mbreciept.cbe.com.et/fHCxXXXXXXXXXXXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "reason"],
    unknownRef: 'HTTP 500 application/problem+json, detail "Security Alert: Invalid or tampered legacy token!".',
    gotchas: [
      "The JSON API needs the CBE web app's X-App-ID and X-App-Version headers (and cheki also sends its Origin and Referer). Without them it answers HTTP 400 \"Missing Headers\".",
      "Account numbers come back masked (1****1234).",
      "A Receipt ID can't be derived from an FT reference, so an older receipt with only an FT reference needs the legacy format below.",
    ],
    changelog: [],
    legacy: [
      {
        formatId: "cbe-ft-pdf",
        placeholders: [
          {
            name: "{REFERENCE}",
            what: "The CBE FT transaction reference.",
            whereToFind: 'On older receipts as "Reference No. (VAT Invoice No)", and in the CBE SMS.',
            format: '12 characters: "FT" plus 10 letters and digits, e.g. FT26SAMPLE01.',
          },
          {
            name: "{LAST_8_DIGITS_OF_ACCOUNT}",
            what: "The last 8 digits of the receiving (credit) account.",
            whereToFind: "The receiver's account number on the receipt, or your own account if you received the money.",
            format: "8 digits, appended directly after the reference with no separator.",
            traps: "The payer's account does not work. Only the receiving account matches.",
          },
        ],
        redactedExample: "https://apps.cbe.com.et:100/?id=FT26SAMPLE01XXXXXXXX",
        unknownRef: 'HTTP 404 text/html, "You Are Not Allowed to See This Data, Please Check your Link" (seen 2026-10-10; the host is often unreachable).',
        probe: {
          parser: "cbe",
          ref: "FT00000CHEKI0",
          account: "00000000",
          expect: { status: 404, bodyIncludes: ["You Are Not Allowed to See This Data"] },
          observed: "Oregon, US, 2026-10-10; unreachable from cheki's egress 2026-10-11",
        },
      },
    ],
    parserSource: "src/lib/parsers/cbe.ts",
    fixture: "tests/parsers/cbe.test.ts",
    // No parser here: the probe follows CBE's primary (current) format, cbe-new.
    probe: {
      ref: "chekiprobe000",
      useManifestHeaders: true,
      expect: { status: 500, contentType: "json", bodyIncludes: ["Invalid or tampered legacy token"] },
      observed: "Oregon, US, 2026-10-10 (same endpoint as the cbe-new probe)",
    },
  },
  {
    id: "cbe-new",
    label: "CBE (Receipt ID alias)",
    aliasOf: "cbe",
    inputNeeded: "Receipt ID from the mbreciept.cbe.com.et link",
    placeholders: [
      {
        name: "{ref}",
        what: "The CBE Receipt ID. bank=cbe-new is an older alias; bank=cbe picks this format automatically.",
        whereToFind: "The last path segment of a mbreciept.cbe.com.et link.",
        format: "Opaque token, length varies.",
      },
    ],
    redactedExample: "https://mbreciept.cbe.com.et/XXXXXXXXXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "reason"],
    unknownRef: 'HTTP 500 application/problem+json, detail "Security Alert: Invalid or tampered legacy token!".',
    gotchas: ["Same endpoint as CBE's current format. Documented on the CBE card."],
    changelog: [],
    parserSource: "src/lib/parsers/cbe.ts",
    fixture: "tests/parsers/cbe.test.ts",
    probe: {
      ref: "chekiprobe000",
      useManifestHeaders: true,
      expect: { status: 500, contentType: "json", bodyIncludes: ["Invalid or tampered legacy token"] },
      observed: "Oregon, US, 2026-10-10",
    },
  },
  {
    id: "telebirr",
    label: "Telebirr",
    inputNeeded: "Transaction number, or the Payment QR Code on the receipt",
    placeholders: [
      {
        name: "{REFERENCE}",
        what: "The Telebirr transaction number.",
        whereToFind: "In the Telebirr SMS sent to payer and receiver, and on the in-app receipt. The receipt's Payment QR Code holds it too: scan or upload the QR and cheki reads the number out of it.",
        format: "10 characters: a 2 or 3 letter prefix (DET, CHQ, DAB, DJA, DEL, ADQ, ...) plus letters and digits, e.g. DET0SAMPLE.",
      },
    ],
    redactedExample: "https://transactioninfo.ethiotelecom.et/receipt/DETXXXXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "invoiceNumber", "transactionStatus", "settledAmount", "stampDuty", "discountAmount", "serviceFee", "serviceFeeVat", "totalPaid", "amountInWords", "paymentMode", "paymentChannel", "reason", "bankAccountNumber", "bankAccountName"],
    unknownRef: "Not checked from CI. The endpoint only answers Ethiopian IP addresses.",
    gotchas: [
      "Geo-blocked: requests from outside Ethiopia time out or are refused. cheki shows the official link as a fallback.",
      "The receipt's Payment QR Code is base64 of a hex string holding TLV data: tag 81 contains tag 00, the transaction number in ASCII; tag 63 is a CRC-16/CCITT-FALSE over the characters before it, case-sensitive. It holds nothing else cheki uses (no amount, no names), so cheki only takes the transaction number from it and checks that like a typed one. A QR is never proof of payment. Decoder: src/lib/qr/telebirr.ts, write-up: docs/telebirr-qr.md.",
    ],
    changelog: [],
    parserSource: "src/lib/parsers/telebirr.ts",
    fixture: "tests/parsers/telebirr-mpesa.test.ts",
    probe: { ref: "DET0CHEKI0", expect: {}, observed: "not observed (geo-blocked)" },
  },
  {
    id: "boa",
    label: "BOA",
    inputNeeded: "BOA slip link, or reference + last 5 digits of the account on the receipt",
    placeholders: [
      {
        name: "{REFERENCE}",
        what: "The Bank of Abyssinia transaction reference.",
        whereToFind: "On the BOA receipt, or at the start of the slip link's trx value (cs.bankofabyssinia.com/slip/?trx=FT25SAMPLE0612345 → FT25SAMPLE06).",
        format: "Letters and digits, starting with 2 letters, e.g. FT25SAMPLE06.",
      },
      {
        name: "{LAST_5_DIGITS}",
        what: "The last 5 digits of an account on the receipt, which BOA looks the receipt up by. Not always the receiver's: a fee receipt with no receiver uses the source account.",
        whereToFind: "The last 5 characters of the slip link's trx value (FT25SAMPLE0612345 → 12345), or the account on the receipt.",
        format: "5 digits, appended directly after the reference.",
      },
    ],
    redactedExample: "https://cs.bankofabyssinia.com/api/onlineSlip/getDetails/?id=FT25SAMPLE06XXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "transactionType", "amountInWords", "serviceFee", "totalPaid", "reason"],
    unknownRef: 'HTTP 200 application/json with body[0]["Payer\'s Name"] = "Invalid reference number".',
    gotchas: [
      "A miss still returns HTTP 200, so the parser must read the body.",
      "Fee and charge receipts (e.g. Transaction Type \"Account Transfer MB Maintenance\") have no Receiver's Name or Receiver's Account; receiver fields stay empty.",
      "Slip links put the 5 account digits straight after the reference (trx=FT25SAMPLE0612345); cheki splits them off.",
      "\"VAT (15%)\" is not mapped: on the fee receipt observed it was 15% of the Transferred Amount, not of the Service Charge, so it does not fit serviceFeeVat. totalPaid includes it.",
    ],
    changelog: [
      { date: "2026-10-12", note: "Slip links (trx=) are split into the reference and the 5 account digits; receipts without a receiver, and the service charge, total including VAT and payment reference rows, are read." },
    ],
    parserSource: "src/lib/parsers/boa.ts",
    fixture: "tests/parsers/boa.test.ts",
    probe: {
      ref: "FT00000CHEKI",
      account: "00000",
      expect: { status: 200, contentType: "json", bodyIncludes: ["Invalid reference number"] },
      observed: "Oregon, US, 2026-10-10",
    },
  },
  {
    id: "mpesa",
    label: "M-Pesa",
    inputNeeded: "Transaction number",
    responseTypeLabel: "JSON envelope with the receipt as a base64 PDF (inferred, beta)",
    placeholders: [
      {
        name: "{REFERENCE}",
        what: "The M-Pesa Ethiopia transaction ID (trxNo), printed on the receipt as TRANSACTION ID.",
        whereToFind: "In the M-Pesa SMS confirmation and on the receipt.",
        format: "Letters and digits, usually 10 characters (Safaricom style, e.g. UAB1CD2EF3).",
        confirmed: false,
      },
    ],
    redactedExample: "https://m-pesabusiness.safaricom.et/api/receipt/getReceipt?trxNo=UXXXXXXXXX",
    fieldsParsed: [
      "reference",
      "senderName",
      "senderAccount",
      "receiverName",
      "receiverAccount",
      "amount",
      "settledAmount",
      "serviceFee",
      "serviceFeeVat",
      "totalPaid",
      "date",
      "transactionType",
      "paymentChannel",
    ],
    unknownRef:
      'Not checked from CI (geo-blocked). Other verifiers treat any responseCode other than "0", or a missing base64Data, as no receipt; the exact error code and wording are not known.',
    gotchas: [
      "Geo-blocked: requests from outside Ethiopia time out or are refused.",
      'The answer is JSON, but the receipt itself is a PDF in base64Data. cheki checks the base64, caps the decoded PDF at 5 MB, and reads the PDF text (TRANSACTION ID, SENDER or PAYER NAME, RECEIPT NO / PAYMENT DATE / SETTLED AMOUNT, TOTAL, ...).',
      "Beta: the envelope and the PDF labels come from other open-source verifiers' source code. cheki's tests use a synthetic receipt; no real receipt has been checked yet.",
      "Other verifiers send a Referer of https://m-pesabusiness.safaricom.et/; one notes the endpoint requires it. cheki sends it too.",
    ],
    changelog: [{ date: "2026-10-11", note: "Parser reads the base64 PDF envelope instead of flat JSON fields. Labelled beta until a real receipt verifies." }],
    parserSource: "src/lib/parsers/mpesa.ts",
    fixture: "tests/parsers/mpesa.test.ts",
    probe: { ref: "SE0CHEKI00", expect: {}, observed: "not observed (geo-blocked)" },
  },
  {
    id: "dashen",
    label: "Dashen",
    inputNeeded: "FT Ref",
    placeholders: [
      {
        name: "{REFERENCE}",
        what: "The Dashen FT Ref.",
        whereToFind: 'In the Dashen app it is labelled "FT Ref". On the web receipt it is labelled "Transaction Reference". The receipt page\'s QR holds it too: scan or upload the QR and cheki reads the FT Ref out of it.',
        format: "16 characters, letters and digits, e.g. B22WDTI00SAMPLE1.",
        traps: 'The app also shows a longer "Transaction Ref" or "Transfer Reference" (WDTI... or OBTI...). The endpoint rejects it. Use the FT Ref.',
      },
    ],
    redactedExample: "https://receipts.dashenbanksc.com/receipt/B22WDTIXXXXXXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "reason"],
    unknownRef: 'HTTP 400 application/json, {"statusCode":400,"message":"Transaction not found"}.',
    gotchas: [
      "The old host receipt.dashensuperapp.com now returns 502 Bad Gateway. Old PDF links on api.dashensuperapp.com are still detected and routed to the new host.",
      "The live endpoint returns an HTML receipt, not a PDF. GET /api/receipt redirects to it rather than serving the bank's HTML from cheki.",
      "The receipt page's QR reads superappreceipt_<32 hex>.<32 hex>: the first half is the 16-byte FT Ref XOR a fixed 16-byte key, the second half is opaque 32 hex (not a UUID). The endpoint refuses the raw token with HTTP 401, so cheki decodes the FT Ref before any request and then checks it exactly like a typed one. The QR holds nothing else cheki uses (no amount, no names), so it is never proof of payment. Decoder: src/lib/qr/dashen.ts, write-up: docs/dashen-qr.md.",
    ],
    changelog: [],
    parserSource: "src/lib/parsers/dashen.ts",
    fixture: "tests/parsers/dashen.test.ts",
    probe: {
      ref: "CHEKIPROBE000000",
      expect: { status: 400, contentType: "json", bodyIncludes: ["Transaction not found"] },
      observed: "Oregon, US, 2026-10-10",
    },
  },
  {
    id: "awash",
    label: "Awash",
    inputNeeded: "Share link from the SMS",
    placeholders: [
      {
        name: "{BASE36_TRANSACTION_ID}",
        what: "The Awash Transaction ID written in base 36.",
        whereToFind: "The first segment after the dash in the share link from the Awash SMS.",
        format: "About 10 characters, digits and capital letters. The decoded ID is 15 digits (YYMMDDHHMM plus a 5 digit sequence).",
      },
      {
        name: "{COUNTER_TOKEN}",
        what: "A server counter issued when the receipt is shared.",
        whereToFind: "The second segment of the share link.",
        format: "About 6 characters, base 36.",
        traps: "cheki does not derive it from the Transaction ID, so a bare Transaction ID is not enough. Paste the full link.",
      },
    ],
    redactedExample: "https://awashpay.awashbank.com:8225/-2KDLXXXXXX-4UXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "branch", "reason", "transactionType"],
    unknownRef: 'HTTP 200 text/html, a short page reading "Receipt not found".',
    gotchas: ["Served on port 8225. The certificate verifies normally (publicly trusted chain, checked Oct 2026).", "Aggressive retries can get blocked."],
    changelog: [],
    parserSource: "src/lib/parsers/awash.ts",
    fixture: "tests/fixtures/awash",
    probe: {
      ref: "CHEKIPROBE-000000",
      expect: { status: 200, contentType: "text/html", bodyIncludes: ["Receipt not found"] },
      observed: "Oregon, US, 2026-10-10",
    },
  },
  {
    id: "zemen",
    label: "Zemen",
    inputNeeded: "Share link or receipt QR, or Reference No + last 8 digits of the payer account",
    preferLink: true,
    responseTypeLabel: "PDF",
    placeholders: [
      {
        name: "{LAST_8_DIGITS_OF_PAYER_ACCOUNT}",
        what: "The last 8 digits of the payer's (debit) Zemen account.",
        whereToFind: "In the share link or receipt QR it is the first 8 characters of the token. The receipt itself masks the account (103****1234), so a payer can read it from their own account; a merchant should ask for the link or QR.",
        format: "8 digits. Its last 4 match the digits the receipt shows for the payer account.",
        traps: "The recipient's account does not work, and neither does the full 10-digit account. Only the payer account's last 8 digits.",
        confirmed: true,
      },
      {
        name: "{REFERENCE}",
        what: "The Reference No on the Zemen receipt.",
        whereToFind: "Printed as ማጣቀሻ ቁጥር/Reference No, and the last 16 characters of the share-link token.",
        format: "16 letters and digits, e.g. 108IBET250000001 (internet banking).",
        traps: "The reference alone returns 404. It must follow the payer account's last 8 digits.",
        confirmed: true,
      },
    ],
    redactedExample: "https://share.zemenbank.com/ft/XXXXXXXX108IBETXXXXXXXXX/pdf",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "reason", "transactionStatus", "invoiceNumber", "serviceFee", "serviceFeeVat", "totalPaid", "amountInWords"],
    unknownRef: 'HTTP 404 application/json, {"messages":"Transaction not found.","status":"404"}.',
    gotchas: [
      "The path is /ft/, not /rt/. /rt/ answers 404 for a real token.",
      "The PDF is bilingual: each English label follows its Amharic twin, and every value is Latin text.",
      "Settled Amount is the transfer; Service Charge, VAT and Total Amount Paid are returned separately.",
    ],
    changelog: [
      { date: "2026-10-10", note: "Marked in development until a real receipt confirms the token format and PDF layout." },
      { date: "2026-12-01", note: "Confirmed on a real receipt: /ft/{payer account last 8}{reference}/pdf. Parser rebuilt for the VAT invoice layout. Live." },
    ],
    parserSource: "src/lib/parsers/zemen.ts",
    probe: {
      ref: "00000000CHEKIPROBE000000",
      expect: { status: 404, contentType: "json", bodyIncludes: ["Transaction not found."] },
      observed: "contributor probe, 2026-12-01",
    },
  },
  {
    id: "cbebirr",
    label: "CBE Birr",
    inputNeeded: "Receipt number + payer phone",
    responseTypeLabel: "PDF",
    placeholders: [
      {
        name: "{REFERENCE}",
        what: "The CBE Birr receipt number (TID).",
        whereToFind: "On the CBE Birr receipt and in the confirmation SMS.",
        format: "10 or 11 letters and digits (the TID in the SMS receipt link, e.g. DTS41AB2C90). 11 characters on the real receipts checked on 2026-10-16; 10 in another open-source verifier's parser.",
        confirmed: true,
      },
      {
        name: "{PAYER_PHONE}",
        what: "The phone number of the wallet that paid.",
        whereToFind: "Ask the payer, or read it from the SMS.",
        format: "251 then 9 digits starting with 9 (Ethio telecom) or 7 (Safaricom), e.g. 2519XXXXXXXX. cheki also accepts 09XXXXXXXX, 07XXXXXXXX and +251 and sends 251XXXXXXXXX, the form CBE Birr's own links use.",
        traps: "The receiver's phone does not work: a pair that does not match gets the empty Auto Receipt page. A leading + sent as-is (%2B251...) makes the server drop the connection.",
      },
    ],
    redactedExample: "https://cbepay1.cbe.com.et/aureceipt?TID=XXXXXXXXXXX&PH=2519XXXXXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "orderId", "transactionStatus", "reference", "date", "amount", "serviceFee", "serviceFeeVat", "totalPaid", "amountInWords", "reason", "paymentChannel"],
    unknownRef: 'HTTP 200 text/html: an empty Telerik ReportViewer shell titled "Auto Receipt" with no transaction data. A real receipt number with the wrong phone gets the same page.',
    gotchas: [
      "A miss still returns HTTP 200 (the Telerik shell), and so does a real receipt number with the wrong phone, so cheki reports it as 'could not confirm' with a hint to check both, never as 'not found'.",
      "A real receipt is a one-page PDF (about 0.5 MB). The values are drawn in a different order from their labels (the four amounts before their labels, the payment reason and channel after all three labels), so cheki groups the text by position into rows instead of reading it in stream order.",
      "The PDF prints the payer's and receiver's phone numbers in full (Debit Account '<phone> - <NAME>'); cheki masks them (09****1234).",
      "The receipt time (yyyy-mm-dd HH:MM) has no offset; it is Addis Ababa time.",
      "Not geo-blocked: the real receipts were fetched from cheki's egress outside Ethiopia.",
      "The QR at the bottom right of the receipt (vector graphics, not an image) is this same URL with TID and PH, so a scanned QR supplies the receipt number and the payer phone.",
    ],
    changelog: [
      { date: "2026-10-10", note: "Marked in development until tested on a real receipt." },
      { date: "2026-10-10", note: "Parser reads PDF or HTML using the real receipt labels." },
      { date: "2026-10-16", note: "A contributed receipt returned the empty shell; phone normalised to 251XXXXXXXXX, 11-character receipt numbers read correctly, empty shell returns the receipt link." },
      { date: "2026-10-16", note: "Verified against 2 real receipts (PDF, not geo-blocked); the contributed one was a receipt number and phone that did not match. Live in beta, phones masked." },
    ],
    parserSource: "src/lib/parsers/cbebirr.ts",
    fixture: "tests/parsers/cbebirr.test.ts",
    probe: {
      ref: "CHEKIPROBE",
      phone: "251900000000",
      expect: { status: 200, contentType: "text/html", bodyIncludes: ["Auto Receipt", "ReportViewer"] },
      observed: "Oregon, US, 2026-10-10",
    },
  },
  {
    id: "siinqee",
    label: "Siinqee",
    inputNeeded: "Receipt link (receipts.siinqeebank.com:871/generate/{reference}) or the reference after \"Ref:\" in the SMS",
    preferLink: true,
    responseTypeLabel: "HTML page (a PDF is read too)",
    placeholders: [
      {
        name: "{REFERENCE}",
        what: "Siinqee Bank's transaction reference. The receipt page is keyed by it alone: no account or phone.",
        whereToFind: "The last path segment of the receipt link, or the SMS after \"Ref:\".",
        format: "16 characters: 3 capitals or digits (branch-like, e.g. 12B), 4 letters or digits (a channel or teller code; IIPS on an incoming instant payment), 5 digits YYDDD (year and day of the year: 26295 is 22 October 2026), 4-digit sequence.",
        traps: "Case-sensitive: the 4-character code can hold a lowercase letter (004k), so the reference is never uppercased. Reference No on the receipt must equal it exactly.",
        confirmed: true,
      },
    ],
    redactedExample: "https://receipts.siinqeebank.com:871/generate/SYN000a000000001",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "transactionType", "transactionStatus", "serviceFee", "serviceFeeVat", "totalPaid"],
    unknownRef: "Unconfirmed: on 2026-11-17 an unknown reference and a real one both answered HTTP 502 text/html \"Siinqee Bank - Receipt Unavailable\". cheki treats any page without \"Transaction is successful\" and the exact reference asked for as not confirmed (HTTP 422 with checkedUrl), never as fake.",
    gotchas: [
      "Port 871, HTTPS. The host and port are allowlisted together; the URL is rebuilt from the validated reference, never fetched as pasted.",
      "Another verifier reports that each receipt link opens about five times in total (unverified by cheki). cheki makes one request per check, never retries (not even on a timeout or 5xx), and caches a confirmed receipt; failures are not cached.",
      "Seen as an HTML page (a text reader showed it titled \"C B\"); another verifier reports PDFs. A body starting with %PDF goes through PDF text extraction, anything else has its tags stripped; fields are read by label either way.",
      "The page also prints a Customer Information block (customer name, phone, TIN, branch). cheki never returns it or keeps it in raw.",
      "On an incoming instant payment (IIPS), Payer Name reads \"Incoming from Other Bank\" and the amount label is Amount instead of Transferred Amount.",
      "Not yet fetched from cheki's server. The parser follows real receipts the maintainer opened; the first live check settles HTML or PDF.",
    ],
    changelog: [],
    legacy: [
      {
        formatId: "siinqee-ebirr",
        placeholders: [
          {
            name: "{token}",
            what: "The Siinqee receipt token on the shared eBirr platform.",
            whereToFind: "The last path segment of an older receipt.ebirr.com/siinqee/... link.",
            format: "Alphanumeric, length not confirmed.",
            confirmed: false,
          },
        ],
        redactedExample: "https://receipt.ebirr.com/siinqee/XXXXXXXXXXXX",
        unknownRef: 'Since 2026-10-10 the siinqee route answers HTTP 404 text/plain "Cannot GET /siinqee/...", unlike other eBirr tenants.',
      },
    ],
    parserSource: "src/lib/parsers/siinqee.ts",
    fixture: "tests/parsers/siinqee.test.ts",
    probe: {
      ref: "000A000000000000",
      expect: {},
      observed: "not observed yet (2026-11-17 only ever answered 502 \"Receipt Unavailable\"; the healthy answer unseen)",
    },
  },
  {
    ...ebirrTenant("ebirr", "eBirr", "nib"),
    inputNeeded: "Receipt link or tenant/token",
    placeholders: [
      {
        name: "{tenant}",
        what: "The issuing bank on the shared eBirr platform.",
        whereToFind: "The first path segment of the receipt link.",
        format: "One of nib, wegagen, ahadu, kaafimf, coopay, siinqee. Cooperative Bank of Oromia (COOPay-Ebirr) is coopay; the older coop route answers 404 \"Cannot GET\".",
      },
      {
        name: "{token}",
        what: "The receipt token.",
        whereToFind: "The last path segment of the receipt link.",
        format: "Alphanumeric, length not yet confirmed.",
        confirmed: false,
      },
    ],
    redactedExample: "https://receipt.ebirr.com/nib/XXXXXXXXXXXX",
    gotchas: [
      "An unknown token still returns HTTP 200, so the parser must check the page body.",
      "KAAFI receipts can link to transactioninfo.ebirr.com/kaafimf-Ebirr/receipt/{12 digits}. That host is NXDOMAIN on public DNS (dns.google, 2026-11-10) and the same number on receipt.ebirr.com/kaafimf/ answers the Not Found Page, so cheki never fetches it: /api/verify answers 502 with the link, rebuilt on the fixed host, as fallbackUrl.",
    ],
  },
  ebirrTenant("nib", "Nib", "nib"),
  {
    id: "wegagen",
    label: "Wegagen",
    inputNeeded: "Share link (transinfo.wegagenbanksc.com.et:8183/?id={SHARE_ID}) or the 24-character share id",
    preferLink: true,
    placeholders: [
      {
        name: "{SHARE_ID}",
        what: "The 24-character id Wegagen puts after ?id= in every share link.",
        whereToFind: "Share the receipt from Wegagen: the link it gives back is transinfo.wegagenbanksc.com.et:8183/?id={SHARE_ID}. cheki also reads it out of the QR printed on the receipt page.",
        format: "24 letters and digits: the 16-character Reference No printed on the receipt, the first 4 digits of the account the record is filed under, the debit/credit flag (D) and the transaction code (FTD, AAT, ...).",
        traps: "The 16-character Reference No printed on the receipt is not a lookup key on its own. Anything shorter or longer than 24 characters is refused before any request is sent.",
        confirmed: true,
      },
    ],
    redactedExample: "https://transinfo.wegagenbanksc.com.et:8183/?id=XXXXXXXXXXXXXXXXXXXXXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "transactionType"],
    unknownRef: 'HTTP 200 with the 41 byte body "Transaction not found in Daily or History".',
    gotchas: [
      "The share id is the only lookup key, and the record never echoes it: it carries the printed 16-character Reference No, which is the first 16 characters of the id. The parser checks that the record's reference is a prefix of the requested id, and the shared gate treats the id as an opaque token.",
      "An unknown id still returns HTTP 200, so the parser must read the body. The same words come back as text/plain when the request sends Accept: */* and as application/json when it asks for JSON; cheki asks for JSON, so the not-found body arrives with a JSON content type and is not JSON.",
      "cheki masks every account with Wegagen's own rule from its public receipt app before anything is shown or cached: a 13 digit account keeps its first digit and last 7, a 12 character one the first 4 and last 2, a 10 character one the first 2 and last 2. The literal Not_required means there is no account.",
      "messageStatus is the SMS delivery state (\"0: Accepted for delivery\"), not the transaction's state, so the record's status is left unset rather than guessed. charge and vat stay in the raw record: ParsedReceipt has no field that means only a fee.",
      "trnDt is UTC. Addis Ababa is UTC+3 all year, so the receipt date is that instant read 3 hours later, which is what Wegagen's own receipt page prints.",
      "The receipt page's QR is prose with the share link inside it. cheki reads only the id after ?id= and ignores the names, accounts and amount in the same text; a QR is never proof of payment.",
      "The service answers intermittently from a single network, so a check can fail without meaning anything. The parser retries once.",
    ],
    changelog: [
      { date: "2026-11-11", note: "Live (beta): the share link, the bare share id and the receipt QR are read from Wegagen's own transaction service. Three real share links answered with the full record." },
    ],
    parserSource: "src/lib/parsers/wegagen.ts",
    fixture: "tests/parsers/wegagen.test.ts",
    probe: {
      ref: "CHEKIPROBE00000000000000",
      useParserHeaders: true,
      expect: { status: 200, contentType: "json", bodyIncludes: ["Transaction not found"] },
      observed: "cheki, 2026-11-11",
    },
  },
  {
    id: "ahadu",
    label: "Ahadu",
    inputNeeded: "Receipt link (receipt.ahadubank.com/digitalReceiptIPS?es={TOKEN}), or the eBirr receipt link",
    preferLink: true,
    responseTypeLabel: "PDF (expected, unconfirmed)",
    placeholders: [
      {
        name: "{TOKEN}",
        what: "The token in the es query parameter of the Ahadu receipt link.",
        whereToFind: "The receipt link Ahadu shares. It is the value of the es parameter: receipt.ahadubank.com/digitalReceiptIPS?es={TOKEN}.",
        format: "26 characters on the reference printed on the receipt seen so far.",
        traps: "That printed reference did not open a receipt (HTTP 302 then 404), so a bare reference is not known to work. Only a link from Ahadu can be trusted, and cheki has never seen a working one.",
        confirmed: false,
      },
    ],
    redactedExample: "https://receipt.ahadubank.com/digitalReceiptIPS?es=XXXXXXXXXXXXXXXXXXXXXXXXXX",
    fieldsParsed: [],
    unknownRef: "HTTP 302 to \"404 notFound.html\" with an empty body (cheki, 2026-12-21, a made-up 26-character token). No working es token has been found, so a receipt has not been observed.",
    gotchas: [
      "cheki has never seen a working es token, so the PDF layout is unknown. Another verifier lists receipt.ahadubank.com (PDF) and describes the token as 26 capitals and digits.",
      "receipt.ahadubank.com answers cheki's cloud egress (it is not geo-blocked): an unknown token is a 302 to \"404 notFound.html\", the site root a 302 to ahadubank.com.",
      "The health probe does not fetch receipt.ahadubank.com: no cheki parser can build that URL yet, so the probe follows the eBirr tenant route (receipt.ebirr.com/ahadu/...) that cheki would use today instead. The two hosts are different services, and a healthy probe says nothing about the PDF endpoint above.",
      "An eBirr receipt link (receipt.ebirr.com/ahadu/{token}) is the Ahadu format cheki can actually check, through the shared eBirr parser. Its receipt layout is not confirmed with a real receipt either.",
    ],
    changelog: [
      { date: "2026-11-11", note: "Receipt endpoint recorded as receipt.ahadubank.com/digitalReceiptIPS?es={TOKEN}. Still in development: no working token has been found to verify it with." },
      { date: "2026-12-21", note: "Unknown-token answer observed from cheki's server (302 to 404 notFound.html). Still in development: no real receipt seen." },
    ],
    probe: {
      parser: "ebirr",
      ref: "ahadu/chekiprobe000000",
      expect: NOT_FOUND_PAGE,
      observed: "cheki, 2026-10-10",
    },
  },
  {
    id: "kaafi",
    label: "KAAFI",
    inputNeeded: "eBirr receipt link (receipt.ebirr.com/kaafimf/{token}) or kaafimf/{token}",
    preferLink: true,
    responseTypeLabel: "HTML page",
    placeholders: [
      {
        name: "{token}",
        what: "The KAAFI receipt token on the shared eBirr platform (tenant \"kaafimf\").",
        whereToFind: "The receipt link the Kaafi Ebirr app shares. It is the last path segment.",
        format: "22 characters of base64url (letters, digits, - and _) on the receipts seen.",
        traps: "Tenant-scoped: the same token under another tenant answers the Not Found Page. The 12-digit RECEIPT NO printed on the page is not a lookup key.",
        confirmed: true,
      },
    ],
    redactedExample: "https://receipt.ebirr.com/kaafimf/XXXXXXXXXXXXXXXXXXXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "transactionStatus", "reason"],
    unknownRef: 'HTTP 200 text/html, a short page with "Not Found Page".',
    gotchas: [
      "An unknown token still returns HTTP 200, so the parser must check the page body.",
      "The page is eBirr's bilingual layout (\"የከፋይ ስም/Sender Name\"), read cell by cell; values sit in the row under their label.",
      "The page never prints the token, so the gate treats it as opaque. cheki always rebuilds the URL on receipt.ebirr.com under the kaafimf tenant and requires KAAFI's issuer name on the page.",
      "The page prints both wallet (phone) numbers, and the payment reason can repeat them. cheki masks them (2519****1234) before anything is returned or cached.",
    ],
    changelog: [
      { date: "2026-12-01", note: "Live (beta): two real receipt links answered with eBirr's bilingual receipt page; parser added." },
    ],
    parserSource: "src/lib/parsers/kaafi.ts",
    fixture: "tests/parsers/kaafi.test.ts",
    probe: {
      parser: "kaafi",
      ref: "kaafimf/chekiprobe000000",
      expect: NOT_FOUND_PAGE,
      observed: "cheki, 2026-12-01",
    },
  },
  {
    id: "abay",
    label: "Abay",
    inputNeeded: "Share link (abaymobile.com.et/info/{TOKEN}) or the 27-character token",
    preferLink: true,
    responseTypeLabel: "HTML page",
    placeholders: [
      {
        name: "{SHARE_TOKEN}",
        what: "The token at the end of Abay's share link.",
        whereToFind: "Share the receipt from the Abay app: the link is abaymobile.com.et/info/{token}. The page's download buttons (/download-pdf/, /download-png/, /vat/) carry the same token.",
        format: "27 characters: the 16-character Reference No (3 digits, 4 letters such as FTRM, 9 digits) followed by 11 digits. The 11 digits are inferred to be the payer account's last 11 (they end with the 3 digits the receipt shows for it).",
        traps: "The Reference No alone answers 404, and so does a token with one digit changed. The receipt masks the payer account, so a merchant should ask for the link.",
        confirmed: true,
      },
    ],
    redactedExample: "https://abaymobile.com.et/info/XXXFTRMXXXXXXXXXXXXXXXXXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "transactionType", "reason", "serviceFee", "serviceFeeVat"],
    unknownRef: 'HTTP 404 text/html, a short "Abay Bank Info" page reading "404" / "Not Found".',
    gotchas: [
      "The page is about 2 MB because the logo, stamp and QR are inline base64 images, so the parser allows the PDF size cap.",
      "The token is opaque to the gate; the parser itself requires the page's Reference No to equal the token's first 16 characters, and the page's own download links to carry the same token.",
      "Accounts are masked by Abay. The date is printed DD/MM/YYYY.",
    ],
    changelog: [
      { date: "2026-12-01", note: "Live (beta): two real share links answered with Abay's receipt page; parser added." },
    ],
    parserSource: "src/lib/parsers/abay.ts",
    fixture: "tests/parsers/abay.test.ts",
    probe: {
      ref: "000CHEK00000000000000000000",
      // The page puts "404" and "Not Found" in separate elements, so the
      // raw body never holds "404 Not Found" (the probe read SHAPE_CHANGED on
      // every run, 2026-12-05).
      expect: { status: 404, contentType: "text/html", bodyIncludes: ["<title>Abay Bank Info</title>", "Not Found"] },
      observed: "cheki, 2026-12-05",
    },
  },
  unknownBank("addis"),
  {
    id: "amhara",
    label: "Amhara",
    inputNeeded: "Receipt link (receipt.amharabank.com.et/?trx={FT_REFERENCE}), the receipt QR, or the FT reference with Amhara Bank chosen",
    preferLink: true,
    placeholders: [
      {
        name: "{FT_REFERENCE}",
        what: "The FT reference printed on the Amhara receipt, also the value after ?trx= in the receipt link.",
        whereToFind: "The receipt link shared from the Amhara app (receipt.amharabank.com.et/?trx={ref}; also seen on transaction.amharabank.com.et/?trx={ref}), the transactionId in the receipt QR (its JSON text, such as {\"transactionId\":\"FT26001SAMPL\",\"creditAccountNo\":\"…\"}, sent as a qrData string), or the reference printed on the receipt.",
        format: "12 characters: FT, 2 digits for the year, 3 for the day of the year, then 5 letters and digits (e.g. FT26001SAMPL).",
        traps: "Same shape as an older CBE FT reference without its account suffix, so a bare reference is never routed to Amhara on its shape: the bank must be chosen, or the input must be the link or QR. Anything not in that shape is refused before any request is sent.",
        confirmed: true,
      },
    ],
    redactedExample: "https://receipt.amharabank.com.et/?trx=FTXXXXXXXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "transactionType", "branch", "serviceFee", "serviceFeeVat", "totalPaid"],
    unknownRef: 'HTTP 500 application/json {"status":false,"message":"Internal server error."} for a well-formed FT reference with no record; HTTP 400 {"status":false,"message":"Invalid input."} for a malformed one.',
    gotchas: [
      "The receipt page is a React app; its data comes from GET transaction.amharabank.com.et/{ref}, which needs no credential. The page then POSTs /createTransaction; cheki never calls that.",
      "An unknown reference is HTTP 500 with Amhara's JSON error envelope, not 404. cheki reads that envelope as not found and does not retry it; a 5xx without the envelope stays an endpoint error.",
      "For IPS transfers one side of debitorName/creditorName is Amhara's settlement account (\"A2A Transfer - ETH Outgoing/Incoming\", an ETB+13 account). The counterparty is in receiverName + reveiverAccount on outgoing transfers and sendorName + sendorAccount on incoming ones (Amhara's spelling).",
      "Every account in the record is in full. cheki masks each one (first digit and last 4) before anything is shown, returned or cached, and keeps none in raw.",
      "amount is a plain string; the fees and total carry an ETB prefix (\"ETB30\"). dateTime is YYMMDDHHMM (Addis Ababa time assumed) and is shown as the date; bookingDate (YYYYMMDD) can be the next day.",
      "status was \"MAT\" on both receipts seen. Any other status is not confirmed.",
    ],
    changelog: [
      { date: "2026-12-04", note: "Live (beta): two real receipts answered with Amhara's own transaction record; parser added." },
    ],
    parserSource: "src/lib/parsers/amhara.ts",
    fixture: "tests/parsers/amhara.test.ts",
    probe: {
      ref: "FT00000CHEKI",
      expect: { status: 500, contentType: "json", bodyIncludes: ['"status":false'] },
      observed: "cheki, 2026-12-04",
    },
  },
  {
    id: "berhan",
    label: "Berhan",
    inputNeeded: "Receipt link (transactioninfo.berhanonline.et/ereceipt/{RECEIPT_ID}.pdf)",
    preferLink: true,
    responseTypeLabel: "PDF",
    placeholders: [
      {
        name: "{RECEIPT_ID}",
        what: "The receipt id in the Berhan receipt link, before .pdf.",
        whereToFind: "The receipt link in the Berhan SMS or Berhan online banking.",
        format: "Letters and digits (17 digits on the one real link seen; another verifier's placeholder has 18 characters). cheki accepts 10 to 32.",
        traps: "It is not the Reference no printed on the receipt (12 digits on the receipt seen). Paste the whole link.",
        confirmed: false,
      },
    ],
    redactedExample: "https://transactioninfo.berhanonline.et/ereceipt/XXXXXXXXXXXXXXXXX.pdf",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "reason", "transactionStatus", "serviceFee", "serviceFeeVat", "totalPaid"],
    unknownRef: "Not checked from CI. The host refuses connections from outside Ethiopia, so neither a receipt nor a miss has been fetched by cheki.",
    gotchas: [
      "Geo-blocked: the receipt host refused the connection from cheki's cloud egress (2026-12-21), the same way Telebirr's does. cheki.et returns the receipt link instead.",
      "The receipt is a one-page \"Customer Advice\" PDF with Amharic/English labels (\"Payer name\", \"Transaction Amount\", ...). The parser reads the English part of each label by position; the layout comes from one real receipt seen as indexed text, not from the PDF itself, so it is beta.",
      "Looked up by the receipt id in the link, which the receipt does not print, so the gate's reference check is skipped and the match rests on Berhan answering that id.",
      "The payer account is printed masked by Berhan (digits with X in the middle); a full account is masked to its first digit and last 4.",
    ],
    changelog: [
      { date: "2026-12-21", note: "Live (beta), geo-blocked from cheki.et: receipt link recognised, parser added for the Customer Advice PDF." },
    ],
    parserSource: "src/lib/parsers/berhan.ts",
    fixture: "tests/parsers/berhan.test.ts",
    probe: { ref: "0000000000CHEKI00", expect: {}, observed: "not observed (geo-blocked)" },
  },
  {
    id: "bunna",
    label: "Bunna",
    inputNeeded: "Receipt link (online.bunnabanksc.com/receipt/#/{token}) or the receipt QR",
    preferLink: true,
    placeholders: [
      {
        name: "{TOKEN}",
        what: "The opaque receipt token Bunna puts in the receipt link's fragment.",
        whereToFind: "The receipt link shared from the Bunna app (https://online.bunnabanksc.com/receipt/#/{token}) or the QR on the receipt (https://online.bunnabanksc.com/#/receipt-v2/{token}).",
        format: "Base64 (A-Z, a-z, 0-9, +, /, = padding), URL-encoded in the link. 44 characters (32 bytes) on the receipt seen so far.",
        traps: "Not the transaction number printed on the receipt (BB...). Only the token from the link or QR works. An unencoded token can contain \"/\", so take everything after \"#/\".",
        confirmed: true,
      },
    ],
    redactedExample: "https://online.bunnabanksc.com/receipt/#/XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX%3D",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "transactionType"],
    unknownRef: 'HTTP 200 application/json {"status":"FAILURE","message":"Something went wrong!"}.',
    gotchas: [
      "The token is in the URL fragment, so the receipt page's HTML never carries it or the receipt. The Angular app fetches online.bunnabanksc.com/st_backend/api/v1/advice?data={token}; no credential is needed.",
      "Bunna answers HTTP 200 for everything: status SUCCESS with a receipt object, or status FAILURE \"Something went wrong!\" for an unknown token, a malformed one and (most likely) its own errors. cheki reports FAILURE as not confirmed, never as fake.",
      "The receipt QR points at online.bunnabanksc.com/#/receipt-v2/{token} (the site root, not /receipt/), which the server redirects to internet banking. cheki reads the token out of it either way.",
      "Bunna masks both account numbers itself (first 4, last 4). tranDate carries a date only. serviceCharge, vat and totalAmount were 0.0 on the receipt seen (even the total), so they are not mapped.",
      "The server also accepts the token without padding and with \"+\" sent as a space; cheki always sends standard padded base64.",
    ],
    changelog: [
      { date: "2026-10-23", note: "Live (beta): receipts are read from Bunna's JSON endpoint. Confirmed with one real receipt." },
    ],
    parserSource: "src/lib/parsers/bunna.ts",
    fixture: "tests/parsers/bunna.test.ts",
    probe: {
      ref: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      expect: { status: 200, contentType: "json", bodyIncludes: ['"FAILURE"'] },
      observed: "cheki, 2026-10-23",
    },
  },
  unknownBank("enat"),
  unknownBank("global"),
  unknownBank("lion"),
  {
    id: "oromia",
    label: "Oromia Bank",
    inputNeeded: "Receipt link (reported: obinfo.oromiabank.com/invoice/pdf/{REFERENCE})",
    preferLink: true,
    responseTypeLabel: "PDF (reported, unconfirmed)",
    placeholders: [
      {
        name: "{REFERENCE}",
        what: "The reference at the end of the Oromia receipt link.",
        whereToFind: "The receipt link in the Oromia Bank SMS or the transaction detail in the app.",
        format: "Unknown. Another verifier's placeholders have 16 characters in the link and 14 for a bare reference.",
        confirmed: false,
      },
    ],
    redactedExample: "https://obinfo.oromiabank.com/invoice/pdf/XXXXXXXXXXXXXXXX",
    fieldsParsed: [],
    unknownRef: "Unknown. The host refuses connections from cheki's cloud egress, so neither a receipt nor a miss has been observed.",
    gotchas: [
      "Reported by another verifier, not seen by cheki: receipts are PDFs on obinfo.oromiabank.com, with Afaan Oromoo or English labels depending on how they are requested.",
      "The host refused the connection from cheki's cloud egress (2026-12-21), the same way Telebirr's does. Like Berhan, it would be geo-blocked on cheki.et.",
      "No parser yet: a real receipt link is needed to confirm the link shape and the PDF layout.",
    ],
    changelog: [
      { date: "2026-12-21", note: "Reported link shape recorded (obinfo.oromiabank.com/invoice/pdf/{REFERENCE}). Still in development: no real receipt seen, host not reachable from cheki's servers." },
    ],
    // No parser builds this URL yet, so the health check reports it as having no endpoint.
    probe: { ref: "0000000000CHEKI0", expect: {}, observed: "not observed (host refuses cheki's egress)" },
  },
  unknownBank("hibret"),
  {
    id: "zamzam",
    label: "ZamZam",
    inputNeeded: "Receipt link (receipt.zamzambank.com.et/receipt/{id}) or the numeric receipt id",
    preferLink: true,
    placeholders: [
      {
        name: "{RECEIPT_ID}",
        what: "The numeric id of the ZamZam receipt, the last part of the receipt link.",
        whereToFind: "The receipt link shared from the ZamZam app: https://receipt.zamzambank.com.et/receipt/{id}.",
        format: "Digits only (8 digits on the receipts seen so far). cheki accepts up to 12.",
        traps: "Not the transaction reference printed on the receipt (letters and digits). Only the number from the link works.",
      },
    ],
    redactedExample: "https://receipt.zamzambank.com.et/receipt/XXXXXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "transactionType"],
    unknownRef: "HTTP 200 application/json with the body null.",
    gotchas: [
      "The receipt page is a React app; the data comes from receipt-backend.zamzambank.com.et/api/v1/invoice/{id}, which answers HTTP 401 without an HTTP Basic credential. That credential is hardcoded in ZamZam's public receipt web app, so cheki sends it (kept in the parser, never in a response).",
      "An unknown id still returns HTTP 200, with the body null.",
      "The record names the ZamZam account holder (name, acc_NUM) and a debit/credit flag (drcr) from that account's side. cheki infers the holder is the sender on D and the receiver on C; other_NAME, when filled, is the other side. ZamZam does not document this.",
      "acc_NUM is the full account number. cheki masks it (first digit and last 4) before it reaches any output or the cache.",
      "dt carries a date only (time 00:00:00); other_NAME and parameter can be the literal string \"NULL\". vat is not mapped (it may be VAT on a fee, not on the amount).",
      "Ids are sequential. cheki checks one id or link at a time, never a range, under the usual per-IP rate limits.",
    ],
    changelog: [
      { date: "2026-10-12", note: "Live (beta): receipts are read from ZamZam's JSON endpoint. Confirmed with one real receipt." },
    ],
    parserSource: "src/lib/parsers/zamzam.ts",
    fixture: "tests/parsers/zamzam.test.ts",
    probe: {
      ref: "999999999999",
      useParserHeaders: true,
      // Exactly "null": a real record also contains null values, so a substring check would not tell them apart.
      expect: { status: 200, contentType: "json", bodyIs: "null" },
      observed: "cheki, 2026-10-12",
    },
  },
  {
    id: "hijra",
    label: "Hijra",
    inputNeeded: "Receipt QR link (receipt.hijradigital.com/pdf?refNo={REFNO}) or the refNo",
    preferLink: true,
    responseTypeLabel: "PDF",
    placeholders: [
      {
        name: "{REFNO}",
        what: "The number after refNo= in the link inside the receipt QR (also the PDF's file name).",
        whereToFind: "Scan the QR printed on the Hijra receipt, or paste the link it holds.",
        format: "Digits only (7 digits on the receipts seen so far). cheki accepts up to 12.",
        traps: "refNos look sequential. cheki checks one at a time, never a range, under the usual per-IP rate limits.",
        confirmed: true,
      },
    ],
    redactedExample: "https://receipt.hijradigital.com/pdf?refNo=XXXXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reason", "serviceFee", "serviceFeeVat"],
    unknownRef: "HTTP 404 with an empty body.",
    gotchas: [
      "Same Transaction Receipt template and vendor (iText pdfHTML) as Rammis Bank. Labels and values are two columns, so the PDF text is read by position (src/lib/parsers/hijra.ts).",
      "The receipt does not print the refNo, so there is nothing for the gate to compare: the match rests on Hijra answering that refNo at all (an unknown one is a 404).",
      "The TLS certificate on receipt.hijradigital.com had expired when this was checked (2026-12-02). Verified via a temporary key pin while the bank's certificate is expired; pin expires 2027-03-01. Only this exact host, only an expired leaf whose chain, signatures and hostname still verify, and only the key seen on 2026-12-02 (src/lib/http/cert-pin.ts); any other certificate problem still fails. The hourly health check uses the same pin (src/lib/status/probe.ts), so the host shows as working while the pin holds.",
    ],
    changelog: [
      { date: "2026-12-01", note: "Live (beta): three real receipt QR links answered with the receipt PDF; parser added." },
      { date: "2026-12-02", note: "The host's TLS certificate has expired, so a normal fetch fails until the bank renews it." },
      { date: "2026-12-02", note: "Verified via a temporary key pin while the bank's certificate is expired; pin expires 2027-01-01." },
      { date: "2026-12-22", note: "The host still serves the same expired certificate, so the pin is extended to 2027-03-01." },
    ],
    parserSource: "src/lib/parsers/hijra.ts",
    fixture: "tests/parsers/hijra-rammis.test.ts",
    probe: {
      ref: "999999999999",
      expect: { status: 404 },
      observed: "cheki, 2026-12-01",
    },
  },
  unknownBank("shabelle"),
  unknownBank("goh"),
  unknownBank("tsedey"),
  unknownBank("gadaa"),
  {
    id: "rammis",
    label: "Rammis",
    inputNeeded: "Receipt QR link (invoice.rammisbank.et/pdf?refNo={REFNO}) or the refNo",
    preferLink: true,
    responseTypeLabel: "PDF",
    placeholders: [
      {
        name: "{REFNO}",
        what: "The number after refNo= in the link inside the receipt QR (also the PDF's file name).",
        whereToFind: "Scan the QR printed on the Rammis receipt, or paste the link it holds.",
        format: "Digits only (6 digits on the receipts seen so far). cheki accepts up to 12.",
        traps: "refNos look sequential. cheki checks one at a time, never a range, under the usual per-IP rate limits.",
        confirmed: true,
      },
    ],
    redactedExample: "https://invoice.rammisbank.et/pdf?refNo=XXXXXX",
    fieldsParsed: ["senderName", "senderAccount", "receiverName", "receiverAccount", "amount", "currency", "date", "reference", "reason", "transactionType", "totalPaid", "paymentChannel"],
    unknownRef: "HTTP 404 with an empty body.",
    gotchas: [
      "Same Transaction Receipt template and vendor (iText pdfHTML) as Hijra Bank. Labels and values are two columns, so the PDF text is read by position (src/lib/parsers/hijra.ts).",
      "Two layouts. The newer one (Dec 2025) prints TNX-REF, which must equal the refNo, and full account numbers, which cheki masks (first digit and last 4). The older one (Jun 2025) prints neither, so for it the match rests on Rammis answering that refNo.",
      "The TLS certificate on invoice.rammisbank.et had expired when this was checked (2026-12-02). Verified via a temporary key pin while the bank's certificate is expired; pin expires 2027-03-01. Only this exact host, only an expired leaf whose chain, signatures and hostname still verify, and only the key seen on 2026-12-02 (src/lib/http/cert-pin.ts); any other certificate problem still fails. The hourly health check uses the same pin (src/lib/status/probe.ts), so the host shows as working while the pin holds.",
    ],
    changelog: [
      { date: "2026-12-01", note: "Live (beta): two real receipt QR links (two layouts) answered with the receipt PDF; parser added." },
      { date: "2026-12-02", note: "The host's TLS certificate has expired, so a normal fetch fails until the bank renews it." },
      { date: "2026-12-02", note: "Verified via a temporary key pin while the bank's certificate is expired; pin expires 2027-01-01." },
      { date: "2026-12-22", note: "The host still serves the same expired certificate, so the pin is extended to 2027-03-01." },
    ],
    parserSource: "src/lib/parsers/rammis.ts",
    fixture: "tests/parsers/hijra-rammis.test.ts",
    probe: {
      ref: "999999999999",
      expect: { status: 404 },
      observed: "cheki, 2026-12-01",
    },
  },
];

export const REPO_URL = "https://github.com/1RB/cheki";
export const REPORT_CHANGE_URL = `${REPO_URL}/issues/new?template=bank-request.yml`;
/**
 * The one place cheki credits the third-party provider list that most
 * "inferred" formats come from: a single line in the /endpoints intro.
 * Evidence strings say "another verifier" instead of repeating the name
 * (tests/content/credits.test.ts).
 */
export const THIRD_PARTY_PROVIDER_LIST = "https://links.et/docs/providers";

export interface EndpointRow {
  bank: BankManifestEntry;
  doc: EndpointDoc;
}

/** Manifest order, joined with the docs. Banks without docs are dropped (the test catches them). */
export function getEndpointRows(): EndpointRow[] {
  const byId = new Map(endpointDocs.map((d) => [d.id, d]));
  return getAllBanks()
    .flatMap((bank) => {
      const doc = byId.get(bank.id);
      if (!doc) return [];
      return [{ bank, doc: { ...doc, label: doc.label || bank.shortName || bank.name } }];
    });
}

/** Manifest endpointHistory plus the doc's status notes, newest first. */
export function changelogFor(row: EndpointRow): { date: string; note: string }[] {
  const fromManifest = (row.bank.endpointHistory ?? []).map((h) => ({ date: h.date, note: h.change }));
  return [...fromManifest, ...row.doc.changelog].sort((a, b) => b.date.localeCompare(a.date));
}

export function getEndpointDoc(id: string): EndpointDoc | undefined {
  return endpointDocs.find((d) => d.id === id);
}

export function isGeoRestricted(bank: BankManifestEntry): boolean {
  return bank.geoBlocked === true;
}
