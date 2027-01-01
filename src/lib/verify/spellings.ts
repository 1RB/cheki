/**
 * A second try for a reference read from a photo.
 *
 * Text recognition mixes up O and 0, and I and 1, so a real receipt can come
 * back "not found" over one character. When the bank has no receipt for the
 * reference as read, the likeliest other spellings are asked for, and one is
 * accepted only when the bank's own amount is also printed in the photo.
 *
 * That last rule is what makes this safe: banks number a day's payments in
 * order, so a respelled reference can be a stranger's real receipt. Without
 * an amount to compare (a typed reference, a QR) nothing else is tried.
 */
import { verificationState, type VerifyResult } from "@/lib/banks";
import { canonicalBankCode } from "@/lib/bank-ids";
import { isNotFoundCode } from "@/lib/core/types";

/**
 * What each position of a reference holds: A a letter, 9 a digit, * either.
 * Only banks that answer "no such receipt" for a reference cheki can look up
 * by itself are listed.
 *   Dashen FT Ref   B22 WDTI 26001 00WX: branch, product, year + day, number
 *   CBE, BOA, Amhara  FT 26001 B0BXX: FT, year + day, number
 */
const LAYOUTS: Readonly<Record<string, string>> = Object.freeze({
  dashen: "A**AAAA99999****",
  cbe: "AA99999*****",
  boa: "AA99999*****",
  amhara: "AA99999*****",
});

const TO_DIGIT: Readonly<Record<string, string>> = { O: "0", I: "1" };
const TO_LETTER: Readonly<Record<string, string>> = { "0": "O", "1": "I" };
const swapped = (c: string): string | undefined => TO_DIGIT[c] ?? TO_LETTER[c];

/** Extra lookups for one photo, at most. */
export const MAX_SPELLINGS = 3;
/** No new lookup starts after this long: some banks take many seconds to answer. */
const TIME_LIMIT_MS = 15_000;

/**
 * Other ways to read `reference`, likeliest first, never `reference` itself.
 * A position that can only be a letter or only a digit is corrected in all of
 * them. Zeros that start the running number are padding and stay zeros.
 */
export function otherSpellings(bank: string, reference: string): string[] {
  const key = canonicalBankCode(bank);
  const layout = Object.hasOwn(LAYOUTS, key) ? LAYOUTS[key] : undefined;
  const ref = reference.trim().toUpperCase();
  if (!layout || ref.length !== layout.length || !/^[A-Z0-9]+$/.test(ref)) return [];

  const base = [...ref].map((c, i) => (layout[i] === "9" ? (TO_DIGIT[c] ?? c) : layout[i] === "A" ? (TO_LETTER[c] ?? c) : c));
  const numberStart = layout.lastIndexOf("9") + 1;
  let padded = numberStart;
  while (base[padded] === "0") padded++;

  // The end of the reference first: that is where letters and digits mix.
  const unsure: number[] = [];
  for (let i = base.length - 1; i >= 0; i--) {
    if (layout[i] === "*" && swapped(base[i]) && !(i >= numberStart && i < padded)) unsure.push(i);
  }
  const spell = (at: number[]) => base.map((c, i) => (at.includes(i) ? swapped(c)! : c)).join("");
  const pairs = unsure.flatMap((a, n) => unsure.slice(n + 1).map((b) => [a, b]));
  const all = [[], ...unsure.map((i) => [i]), ...pairs].map(spell);
  return [...new Set(all)].filter((s) => s !== ref).slice(0, MAX_SPELLINGS);
}

const MONEY_RE = /^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)\.\d{2}$/;

/**
 * Money amounts printed in the text: "6,300.00", "ETB300.00". Zero is left
 * out. The whole number has to be an amount: part of a dotted date
 * ("31.12.2026") or a time ("09.27", "11.45 PM") is not one.
 */
export function amountsIn(text: string): number[] {
  const amounts = new Set<number>();
  for (const m of text.matchAll(/[\d.,]+/g)) {
    const token = m[0].replace(/^[.,]+|[.,]+$/g, "");
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 4);
    if (!MONEY_RE.test(token) || /^\s?[ap]m\b/i.test(after)) continue;
    const value = Number(token.replace(/,/g, ""));
    if (value > 0) amounts.add(value);
  }
  return [...amounts];
}

export interface PhotoReading {
  /** The reference as it was read from the photo. */
  reference: string;
  /** All the text read from the photo; it stays on the device. */
  text: string;
}

/**
 * `first` is the bank's answer for the reference as read. Returns the other
 * spelling the bank confirmed and its answer, or null to keep `first`.
 */
export async function confirmOtherSpelling(
  bank: string,
  photo: PhotoReading,
  first: VerifyResult,
  lookup: (reference: string) => Promise<VerifyResult>
): Promise<{ reference: string; result: VerifyResult } | null> {
  if (first.success || !isNotFoundCode(first.code)) return null;
  const amounts = amountsIn(photo.text);
  if (!amounts.length) return null;
  const started = Date.now();
  for (const reference of otherSpellings(bank, photo.reference)) {
    if (Date.now() - started > TIME_LIMIT_MS) return null;
    const result = await lookup(reference);
    if (verificationState(result) === "verified") {
      if (typeof result.amount === "number" && amounts.includes(result.amount)) return { reference, result };
      continue; // someone else's receipt: never shown
    }
    // Offline, rate limited or the bank is down: asking again will not help.
    if (!isNotFoundCode(result.code)) return null;
  }
  return null;
}
