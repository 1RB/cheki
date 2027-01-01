import { detectBankFromUrl } from "./adapters/url-detector";
import { banks, detectBank } from "./banks";
import { canonicalBankCode } from "./bank-ids";

export type OcrParseConfidence = "high" | "medium" | "low";

export interface OcrParseResult {
  reference: string;
  bank: string;
  confidence: OcrParseConfidence;
  rawText: string;
  matches?: string[];
  /** For banks that require a share URL (e.g. Awash), the detected URL if present. */
  shareUrl?: string;
  /** Human-readable note when the OCR text is not enough to verify. */
  message?: string;
}

// Ethiopian bank names and their common variants / Amharic hints.
// Order matters: more specific/less ambiguous clues should come before generic
// bank names that may appear as a recipient on another bank's receipt (e.g.
// "Commercial Bank of Ethiopia" can show up on a Telebirr/Awash/Dashen receipt).
const BANK_TEXT_CLUES: { code: string; keywords: string[] }[] = [
  { code: "awash", keywords: ["AWASH BANK", "AWASHBANK", "AWASHBIRR", "አዋሽ", "IFB-KHIDMA", "SEND TO BANK", "AWASH BANK SHARE"] },
  { code: "telebirr", keywords: ["TELEBIRR", "ETHIO TELECOM", "ETHIOTELECOM", "transactioninfo.ethiotelecom", "የቴሌብር", "telebirr Transaction information"] },
  { code: "dashen", keywords: ["DASHEN", "DASHEN SUPERAPP", "DASHEN BANK", "MONEY SUCCESSFULLY SENT", "BACK TO HOME"] },
  { code: "boa", keywords: ["BANK OF ABYSSINIA", "ABYSSINIA"] },
  // Abay's receipt header; its Reference No alone is not a lookup key (the share link is).
  { code: "abay", keywords: ["ABAY BANK"] },
  // Amhara's FT reference has CBE's shape, so the bank name is the clue. When
  // an Amhara IPS receipt also names CBE, the header named first decides.
  { code: "amhara", keywords: ["AMHARA BANK"] },
  { code: "zemen", keywords: ["ZEMEN BANK", "ZEMEN"] },
  { code: "cbe", keywords: ["COMMERCIAL BANK OF ETHIOPIA", "CBE", "ኮሜርሻል ባንክ ኦፍ ኢትዮጵያ", "CBE BIRR", "CBEBIRR"] },
  { code: "mpesa", keywords: ["M-PESA", "MPESA", "SAFARICOM"] },
  { code: "siinqee", keywords: ["SIINQEE", "SINQEE", "SIINQEE BANK"] },
  { code: "ebirr", keywords: ["EBIRR", "NIB", "WEGAGEN", "AHADU", "KAAFI"] },
  { code: "hijra", keywords: ["HIJRA"] },
  { code: "rammis", keywords: ["RAMMIS"] },
  { code: "goh", keywords: ["GOH"] },
];

/**
 * The bank a receipt's text names. With one bank named, that bank. When more
 * than one is named, the issuer's header comes first and the others are
 * usually the other side of the payment ("Receiver Bank: AMHARA BANK" on a
 * CBE receipt), so the bank named first wins (issuingBankFromText) rather
 * than the clue list's order.
 */
export function detectBankFromText(text: string): string | null {
  const upper = text.toUpperCase();
  const named = new Set<string>();
  for (const { code, keywords } of BANK_TEXT_CLUES) {
    if (keywords.some((keyword) => upper.includes(keyword.toUpperCase()))) named.add(code);
  }
  if (named.size === 0) return null;
  if (named.size === 1) return [...named][0];
  return issuingBankFromText(text);
}

function extractUrl(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s<>"'{}|\^`\[\]]+/i);
  return match ? match[0].replace(/[.,;:!?]+$/g, "") : null;
}

// Label-aware reference extraction. We look for the label on the same line
// followed by a delimiter, or on the immediately preceding line with the value
// on the current line.
const REFERENCE_LABELS = [
  "TRANSACTION ID",
  "TRANSACTION NUMBER",
  "REFERENCE NO",
  "REFERENCE NUMBER",
  "REF NO",
  "FT REF",
  "TRANSFER REF",
  "TRANSACTION REF",
  "FT REFERENCE",
  "TRANSFER REFERENCE",
  "TRANSACTION REFERENCE",
  "VAT RECEIPT NO",
  "VAT INVOICE NO",
  "INVOICE NO",
  "RECEIPT NO",
  "TRANSFER NO",
  "MB REF",
];

// A token must look like a reference: alphanumeric with at least one digit
// or a letter prefix, and not a common English word.
function looksLikeReference(token: string): boolean {
  if (!token || token.length < 4) return false;
  if (!/\d/.test(token)) return false; // words like "here" or "Service-Charge"
  if (/^\d+$/.test(token) && token.length < 10) return false; // small number
  return /^[A-Z0-9/\-]+$/i.test(token);
}

/** Most stray marks seen between a label and its value on a real screenshot. */
const MAX_STRAY_MARKS = 3;

const cleanToken = (raw: string) => raw.replace(/[^A-Z0-9/\-]/gi, "");

/**
 * The value after a label on the same line. OCR leaves stray marks in the gap
 * between the two ("FT Ref:   ( 2N   B22W..."), so up to MAX_STRAY_MARKS pieces
 * of one or two characters are skipped. Anything longer is the value itself: a
 * sentence is not searched for something that looks like a reference.
 */
function valueAfterLabel(rest: string): string {
  const tokens = rest.split(/\s+/).map(cleanToken);
  let i = 0;
  while (i < MAX_STRAY_MARKS && i < tokens.length - 1 && tokens[i].length <= 2) i++;
  return tokens[i];
}

/**
 * The value printed on the line below its label. "VAT(15%): 0.00" is the
 * receipt's next row, not a value, so a token with a bracket inside it or a
 * percent sign is refused.
 */
function valueOnNextLine(line: string): string {
  const raw = line.split(/\s+/)[0];
  return /\w\(|%/.test(raw) ? "" : cleanToken(raw);
}

function extractReferenceByLabel(text: string, labels = REFERENCE_LABELS): string | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Search labels in the given order, each label across all lines. This lets
  // callers prefer "Transaction Ref" over "FT Ref" even if "FT Ref" appears
  // earlier in the text.
  for (const label of labels) {
    const labelRegex = new RegExp(
      `(${label.replace(/\s+/g, "\\s+")})(\\s*[:=.-])\\s*`,
      "i"
    );

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const match = line.match(labelRegex);
      if (match) {
        const afterLabel = line.slice(match.index! + match[0].length).trim();
        const token = valueAfterLabel(afterLabel);
        if (looksLikeReference(token)) return token.toUpperCase();
      }

      // Label on previous line, value on current line
      if (i > 0) {
        const prevMatch = lines[i - 1].match(labelRegex);
        if (prevMatch) {
          const token = valueOnNextLine(line);
          if (looksLikeReference(token)) return token.toUpperCase();
        }
      }
    }
  }

  return null;
}

// Preferred labels when a bank is already detected from text. Order matters:
// for Dashen the app screen shows "FT Ref" (B22WDTI00SAMPLE1, what the receipt
// endpoint accepts) and "Transaction Ref" (a long WDTI/OBTI id it rejects), so
// FT Ref wins. On the web/PDF receipt the same value is "Transaction Reference".
const BANK_PREFERRED_LABELS: Record<string, string[]> = {
  dashen: ["FT REFERENCE", "FT REF", "TRANSACTION REFERENCE", "TRANSACTION REF", "TRANSFER REFERENCE", "TRANSFER REF"],
  cbe: ["VAT RECEIPT NO", "VAT INVOICE NO", "REFERENCE NO", "REFERENCE NUMBER", "FT REFERENCE", "FT REF"],
  awash: ["TRANSACTION ID", "TRANSACTION NUMBER"],
};

// Reference patterns. Order matters: bank-specific, high-confidence first.
// A standalone name like "GEBRETSION" should NOT be matched as a BOA reference.
const OCR_PATTERNS: { bank: string; pattern: RegExp; confidence: OcrParseConfidence }[] = [
  // CBE: FT followed by 10 alphanumeric characters.
  { bank: "cbe", pattern: /\bFT[A-Z0-9]{10}\b/i, confidence: "high" },
  // Telebirr: older invoice prefixes.
  {
    bank: "telebirr",
    pattern: /\b(DET|CHQ|DAB|DJA|DEL|ADQ|DEP|CHG|CHA|CHB|CHC|CHD|CHE|CHF|DEB|DEC|DED|DEE|DEF|DEG|DEH|DEI|DEJ|DEK|DEM|DEN|DEO|DEQ|DER|DES|DEU|DEV|DEW|DEX|DEY|DEZ|DF)[A-Z0-9]{6,8}\b/i,
    confidence: "high",
  },
  // Telebirr: newer invoice numbers seen on web receipts (e.g. CGItLDQDUD).
  { bank: "telebirr", pattern: /\b[A-Z0-9]{8,12}\b/i, confidence: "low" },
  // Awash: numeric transaction ID found near the Transaction ID label.
  { bank: "awash", pattern: /\b\d{14,18}\b/, confidence: "high" },
  // Dashen: observed PDF format (B22WDTI000000001) and app format (OBTI00000000000000000001).
  { bank: "dashen", pattern: /\b[A-Z][A-Z0-9]{2,6}\d{9,}\b/i, confidence: "high" },
  // Zemen.
  // Reference No, e.g. 108IBET250000001 (3 digits, channel letters, 9 digits; seen 2026-12-01).
  { bank: "zemen", pattern: /\b\d{3}[A-Z]{3,5}\d{9}\b/, confidence: "medium" },
  // CBE Birr.
  { bank: "cbebirr", pattern: /\bCB[A-Z0-9]{6,}\b/i, confidence: "medium" },
  // eBirr tenants.
  { bank: "ebirr", pattern: /\b(NIB|WEGAGEN|AHADU|KAAFI)[A-Z0-9]{6,}\b/i, confidence: "medium" },
  // M-Pesa.
  { bank: "mpesa", pattern: /\b(SA|SE|MP|ME)[A-Z0-9]{6,}\b/i, confidence: "medium" },
  // BOA: two-letter prefix followed by a digit. Require at least 6 chars
  // and avoid matching bare human names.
  { bank: "boa", pattern: /\b[A-Z]{2}\d[A-Z0-9]{5,}\b/i, confidence: "medium" },
  // Fallback CBE.
  { bank: "cbe", pattern: /\bFT[A-Z0-9]{6,}\b/i, confidence: "medium" },
];

/**
 * A Siinqee Bank reference (case-sensitive), as printed after "Ref:" in the
 * SMS. A letter in the first 7 characters is required, so a 16-digit account
 * or card number is not taken for one.
 */
/**
 * The bank named first on the receipt (its header), whatever the OCR casing.
 * Banks named later are usually the other side of the payment.
 */
export function issuingBankFromText(text: string): string | null {
  const upper = text.toUpperCase();
  let best: { code: string; at: number } | null = null;
  for (const { code, keywords } of BANK_TEXT_CLUES) {
    for (const keyword of keywords) {
      const at = upper.indexOf(keyword.toUpperCase());
      if (at >= 0 && (!best || at < best.at)) best = { code, at };
    }
  }
  return best?.code ?? null;
}

const SIINQEE_REF_IN_TEXT = /(?<![0-9A-Za-z])(?=[0-9A-Za-z]{0,6}[A-Za-z])[0-9A-Z]{3}[0-9A-Za-z]{4}\d{9}(?![0-9A-Za-z])/;

// Bank-specific label overrides. For banks whose references are plain numbers
// (Awash) or have formats that clash with other banks, we require the label
// to be present in the text before matching the numeric pattern.
const BANK_LABEL_PRESENCE: Record<string, string[]> = {
  awash: ["TRANSACTION ID", "TRANSACTION NUMBER", "REFERENCE NO", "RECEIPT", "AWASH"],
  telebirr: ["INVOICE NO", "INVOICE NUMBER", "TELEBIRR", "ETHIO TELECOM", "ETHIOTELECOM"],
};

function bankLabelPresent(text: string, bank: string): boolean {
  const labels = BANK_LABEL_PRESENCE[bank];
  if (!labels) return true;
  const upper = text.toUpperCase();
  return labels.some((l) => upper.includes(l.toUpperCase()));
}

function extractTelebirrInvoiceNumber(text: string): string | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const isInvoiceRef = (t: string) => /^[A-Z0-9]{8,12}$/i.test(t);

  for (let i = 0; i < lines.length; i++) {
    if (!/Invoice\s*No\.?/i.test(lines[i])) continue;

    // Value on the same line after the label (skip any garbage token between labels).
    const afterLabel = lines[i].replace(/.*Invoice\s*No\.?\s*/i, "").trim();
    const token = afterLabel.split(/\s+/)[0].replace(/[^A-Z0-9]/gi, "");
    if (isInvoiceRef(token)) return token.toUpperCase();

    // Mobile "Select All" often puts all labels on one line and the values on the next.
    if (i + 1 < lines.length) {
      const nextToken = lines[i + 1].split(/\s+/)[0].replace(/[^A-Z0-9]/gi, "");
      if (isInvoiceRef(nextToken)) return nextToken.toUpperCase();
    }
  }

  return null;
}

export function parseReceiptText(text: string): OcrParseResult | null {
  const result = parseReceiptTextInternal(text);
  if (result && result.bank === "awash" && /^\d{14,18}$/.test(result.reference)) {
    return {
      ...result,
      message:
        "Awash verification requires the share link or QR code. The numeric transaction ID alone is not sufficient.",
    };
  }
  return result;
}

function parseReceiptTextInternal(text: string): OcrParseResult | null {
  const upper = text.toUpperCase();
  const bankFromText = detectBankFromText(text);

  // 0. If a receipt URL is visible in the OCR text (e.g. Awash share link),
  //    use it directly. This is the highest-confidence path.
  const urlInText = extractUrl(text);
  if (urlInText) {
    const fromUrl = detectBankFromUrl(urlInText);
    if (fromUrl) {
      const canonicalBank = canonicalBankCode(fromUrl.bank);
      return {
        reference: fromUrl.reference,
        bank: canonicalBank,
        confidence: "high",
        rawText: text,
        shareUrl: urlInText,
      };
    }
  }

  // Siinqee references are case-sensitive (SYN000a...), so they are read
  // from the text as written, never from the uppercased copy below. A
  // Siinqee receipt can name another bank (a transfer to CBE), which the
  // clue list would pick first, so Siinqee wins whenever the receipt names
  // Siinqee FIRST (the issuer's header comes before any receiving bank) and
  // carries a reference in Siinqee's shape. Dashen's FT refs share that
  // shape, so a Dashen receipt to a Siinqee account stays Dashen.
  if (bankFromText === "siinqee" || issuingBankFromText(text) === "siinqee") {
    const m = text.match(SIINQEE_REF_IN_TEXT);
    if (m) return { reference: m[0], bank: "siinqee", confidence: "medium", rawText: text };
  }

  // 1. Try bank-specific text clue first, then extract a reference by label
  //    or by bank-specific pattern.
  if (bankFromText) {
    // Telebirr mobile web receipts often concatenate labels onto one line and
    // put the values on the next line. Use a dedicated extractor for that layout.
    if (bankFromText === "telebirr") {
      const invoiceNumber = extractTelebirrInvoiceNumber(text);
      if (invoiceNumber) {
        return {
          reference: invoiceNumber.toUpperCase(),
          bank: "telebirr",
          confidence: "high",
          rawText: text,
        };
      }
    }

    const labels = BANK_PREFERRED_LABELS[bankFromText] || REFERENCE_LABELS;
    const labelRef = extractReferenceByLabel(text, labels);
    if (labelRef) {
      const detectedFromRef = detectBank(labelRef);
      // "B14W..." misread as "BI4W..." has the shape of a BOA reference, but
      // only Dashen's own are this long and start with a branch and a product.
      const dashenRef = bankFromText === "dashen" && /^[A-Z][A-Z0-9]{2}[A-Z01]{4}[A-Z0-9]{9}$/i.test(labelRef);
      const bank = detectedFromRef && !dashenRef ? detectedFromRef : bankFromText;
      return {
        reference: labelRef.toUpperCase(),
        bank,
        confidence: "high",
        rawText: text,
      };
    }

    for (const { bank, pattern, confidence } of OCR_PATTERNS) {
      if (bank !== bankFromText) continue;
      if (!bankLabelPresent(text, bank)) continue;
      const match = upper.match(pattern);
      if (match) {
        return {
          reference: match[0],
          bank,
          confidence,
          rawText: text,
          matches: match.slice(0, 5),
        };
      }
    }
  }

  // 2. Try label-based extraction even when no bank text clue is found,
  //    but only accept it when the token has a known bank prefix or is a
  //    long numeric ID (likely Awash). Never fall back to "cbe" by default.
  const labelRef = extractReferenceByLabel(text);
  if (labelRef) {
    const detectedFromRef = detectBank(labelRef);
    if (detectedFromRef) {
      return {
        reference: labelRef.toUpperCase(),
        bank: detectedFromRef,
        confidence: "high",
        rawText: text,
      };
    }
    // Long numeric ID without a known bank prefix -> assume Awash if label present
    if (/^\d{14,18}$/.test(labelRef) && bankLabelPresent(text, "awash")) {
      return {
        reference: labelRef.toUpperCase(),
        bank: "awash",
        confidence: "medium",
        rawText: text,
      };
    }
  }

  // 3. General pattern pass, skipping patterns that conflict with detected text.
  for (const { bank, pattern, confidence } of OCR_PATTERNS) {
    if (bankFromText && bankFromText !== bank) continue;
    if (!bankLabelPresent(text, bank)) continue;
    const match = upper.match(pattern);
    if (match) {
      return {
        reference: match[0],
        bank,
        confidence,
        rawText: text,
        matches: match.slice(0, 5),
      };
    }
  }

  // 4. Manifest refPattern fallback. Only accept if the bank is detected
  //    from text or the reference itself has a known prefix. Avoid guessing.
  for (const b of banks) {
    // Matched on uppercased text, which would lose a Siinqee reference's case.
    if (b.code === "siinqee") continue;
    if (b.refPattern) {
      const source = b.refPattern.source.startsWith("^")
        ? b.refPattern.source.slice(1)
        : b.refPattern.source;
      const pattern = new RegExp(`\\b${source}\\b`, b.refPattern.flags);
      const match = upper.match(pattern);
      if (match && looksLikeReference(match[0])) {
        const bank = bankFromText || detectBank(match[0]) || b.code;
        return {
          reference: match[0],
          bank,
          confidence: "medium",
          rawText: text,
        };
      }
    }
  }

  return null;
}

export function parseReceiptReferenceOnly(reference: string): { bank: string; confidence: OcrParseConfidence } | null {
  const detected = detectBank(reference);
  if (detected) return { bank: detected, confidence: "high" };
  return null;
}

/**
 * Given a reference, return a list of candidate references for ambiguous
 * characters (0/O, 1/I, 5/S, 8/B). Useful for OCR post-correction.
 */
export function ambiguousReferenceCandidates(reference: string): string[] {
  const ambiguous: Record<string, string[]> = {
    "0": ["O"],
    "O": ["0"],
    "1": ["I", "L"],
    "I": ["1", "L"],
    "L": ["1", "I"],
    "5": ["S"],
    "S": ["5"],
    "8": ["B"],
    "B": ["8"],
  };

  const candidates: string[] = [reference];
  for (let i = 0; i < reference.length; i++) {
    const char = reference[i].toUpperCase();
    const replacements = ambiguous[char];
    if (replacements) {
      for (const replacement of replacements) {
        candidates.push(reference.slice(0, i) + replacement + reference.slice(i + 1));
      }
    }
  }

  return Array.from(new Set(candidates));
}
