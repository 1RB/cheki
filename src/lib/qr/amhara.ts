/**
 * Amhara Bank receipt QR.
 *
 * Amhara's receipt page (receipt.amharabank.com.et) draws its QR from a bare
 * JSON object, built in the page's own bundle as
 * JSON.stringify({ transactionId, creditAccountNo }):
 *
 *   {"transactionId":"FT26250AB1CD","creditAccountNo":"1000000000002"}
 *
 * The QR is an INPUT, never proof of payment. Only transactionId (the FT
 * reference Amhara looks the receipt up by) is read; creditAccountNo is
 * ignored, never shown and never sent anywhere. Whoever holds a receipt can
 * make such a QR, so it only tells cheki which receipt to ask Amhara for.
 *
 * Defensive by construction: a size cap before parsing, JSON only (no regex
 * over the raw text), exactly the two known keys and nothing else, never
 * throws. Anything else is "not an Amhara QR" and falls through the chain.
 */
/**
 * An Amhara FT reference: FT + 2-digit year + 3-digit day of year + 5 letters
 * and digits (12 characters). Kept here, free of server imports, because the
 * QR chain also runs in the browser; the parser imports it from here.
 */
export const AMHARA_REF_RE = /^FT\d{5}[A-Z0-9]{5}$/;

/** Longest payload considered at all (the real one is under 70 characters). */
export const AMHARA_QR_MAX_INPUT = 512;

const ALLOWED_KEYS = new Set(["transactionId", "creditAccountNo"]);

export type AmharaQrFailure = "notText" | "tooLong" | "notJson" | "badShape" | "badId";

export type AmharaQrResult = { ok: true; reference: string } | { ok: false; reason: AmharaQrFailure };

const fail = (reason: AmharaQrFailure): AmharaQrResult => ({ ok: false, reason });

/** Read the FT reference out of an Amhara receipt QR. Never throws. */
export function parseAmharaQr(input: unknown): AmharaQrResult {
  if (typeof input !== "string") return fail("notText");
  const text = input.trim();
  if (text.length > AMHARA_QR_MAX_INPUT) return fail("tooLong");
  if (!text.startsWith("{") || !text.endsWith("}")) return fail("notJson");
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return fail("notJson");
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return fail("badShape");
  const o = doc as Record<string, unknown>;
  const keys = Object.keys(o);
  if (!keys.includes("transactionId") || keys.some((k) => !ALLOWED_KEYS.has(k))) return fail("badShape");
  if (typeof o.transactionId !== "string") return fail("badId");
  const reference = o.transactionId.trim().toUpperCase();
  if (!AMHARA_REF_RE.test(reference)) return fail("badId");
  return { ok: true, reference };
}

/** True when the text is an Amhara receipt QR payload. */
export function isAmharaQrPayload(input: unknown): boolean {
  return parseAmharaQr(input).ok;
}
