/**
 * URL detector - parses receipt URLs and detects the bank + reference.
 *
 * Supports all known bank receipt URL formats:
 *   - mbreciept.cbe.com.et/{receiptId}     → CBE, current format (Receipt ID)
 *   - mbreciept.cbe.com.et/FT...-12345678  → CBE, legacy FT format (dashed)
 *   - apps.cbe.com.et:100/?id={ref}{acct}  → CBE, legacy FT format
 *   - transactioninfo.ethiotelecom.et/...  → Telebirr
 *   - cs.bankofabyssinia.com/slip/?trx=     → BOA (reference + 5-digit suffix)
 *   - receipts.dashenbanksc.com/receipt/... → Dashen
 *   - receipt.dashensuperapp.com/...        → Dashen (legacy)
 *   - awashpay.awashbank.com:8225/-{ref}   → Awash
 *   - share.zemenbank.com/ft/{token}/pdf    → Zemen (token = payer acct last 8 + ref)
 *   - m-pesabusiness.safaricom.et/...       → M-Pesa
 *   - cbepay1.cbe.com.et/aureceipt?TID=     → CBE Birr
 *   - receipt.ebirr.com/{tenant}/{token}    → eBirr white-label (Siinqee, …)
 *   - receipt.zamzambank.com.et/receipt/{id} → ZamZam (numeric receipt id)
 *   - online.bunnabanksc.com/receipt/#/{token} → Bunna (token in the fragment;
 *     the receipt QR is online.bunnabanksc.com/#/receipt-v2/{token})
 *   - transinfo.wegagenbanksc.com.et:8183/?id={SHARE_ID} → Wegagen (24-char
 *     share id; the printed 16-character Reference No is not the key)
 *   - receipts.siinqeebank.com:871/generate/{ref} → Siinqee (the reference)
 *   - receipt.hijradigital.com/pdf?refNo={digits} → Hijra (the receipt QR)
 *   - invoice.rammisbank.et/pdf?refNo={digits}    → Rammis (the receipt QR)
 *   - abaymobile.com.et/info/{token} (or /download-pdf/, /download-png/,
 *     /vat/) → Abay (27-character token: reference + 11 digits)
 *   - transactioninfo.berhanonline.et/ereceipt/{id}.pdf → Berhan (the receipt
 *     id in the link; not the printed Reference no)
 *   - receipt.amharabank.com.et/?trx={FT ref} (or the same link on
 *     transaction.amharabank.com.et) → Amhara (the 12-character FT reference)
 *   - transactioninfo.ebirr.com/{tenant}-Ebirr/receipt/{digits} → eBirr (or
 *     Siinqee for its tenant). Only opens on Ethiopian networks, so it is
 *     never fetched: `localOnlyUrl` carries the link rebuilt on the fixed host.
 */
import { EBIRR_HOST, EBIRR_TENANTS } from "../security/reference";

export interface DetectedReceipt {
  bank: string;
  reference: string;
  accountNumber?: string;
  phoneNumber?: string;
  /**
   * Set for a receipt link that only opens on Ethiopian networks and that
   * cheki's server cannot check at all (eBirr's transactioninfo.ebirr.com).
   * The link rebuilt on its fixed host from the validated parts, never the
   * pasted text; the verifier hands it back instead of fetching anything.
   */
  localOnlyUrl?: string;
}

/** Siinqee Bank's receipt host (port 871 on the links seen). */
export const SIINQEE_LINK_HOST = "receipts.siinqeebank.com";
const SIINQEE_LINK_PORTS = new Set(["", "871"]);

/**
 * eBirr's transaction-info host. It is not in public DNS (dns.google answered
 * NXDOMAIN on 2026-11-10): its links only open on Ethiopian networks.
 */
export const EBIRR_LOCAL_HOST = "transactioninfo.ebirr.com";

/**
 * eBirr tenants on transactioninfo.ebirr.com ("{tenant}-Ebirr" in the path)
 * and the bank cheki reports them under. Only kaafimf has been seen; the rest
 * follow the receipt.ebirr.com tenant names. Kaafi, Nib, Wegagen, Ahadu and
 * Coopbank are reported as eBirr (the live entry), Siinqee as itself.
 */
const EBIRR_LOCAL_TENANTS: Record<string, string> = {
  kaafimf: "ebirr",
  nib: "ebirr",
  wegagen: "ebirr",
  ahadu: "ebirr",
  coopay: "ebirr",
  siinqee: "siinqee",
};

/** The receipt number in a transactioninfo.ebirr.com link: digits (12 on the link seen). */
const EBIRR_LOCAL_ID_RE = /^\d{6,20}$/;

/**
 * Read a transactioninfo.ebirr.com/{tenant}-Ebirr/receipt/{digits} link into
 * its bank, a "{tenant}-Ebirr/{digits}" reference and the link rebuilt on the
 * fixed host. Null for anything else (another tenant, path or host).
 */
export function parseEbirrLocalLink(url: URL): DetectedReceipt | null {
  if (url.hostname.toLowerCase() !== EBIRR_LOCAL_HOST || url.port) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 3 || parts[1].toLowerCase() !== "receipt") return null;
  const m = /^([a-z]+)-ebirr$/i.exec(parts[0]);
  if (!m) return null;
  const tenant = m[1].toLowerCase();
  if (!Object.hasOwn(EBIRR_LOCAL_TENANTS, tenant)) return null;
  const id = parts[2];
  if (!EBIRR_LOCAL_ID_RE.test(id)) return null;
  return {
    bank: EBIRR_LOCAL_TENANTS[tenant],
    reference: `${tenant}-Ebirr/${id}`,
    localOnlyUrl: `https://${EBIRR_LOCAL_HOST}/${tenant}-Ebirr/receipt/${id}`,
  };
}

/** Host of Bunna Bank's receipt page, receipt QR link and receipt JSON service. */
export const BUNNA_HOST = "online.bunnabanksc.com";

/**
 * The token in a Bunna receipt link's fragment: "#/{token}",
 * "#/receipt/{token}" or "#/receipt-v2/{token}", with the remaining segments
 * joined by "/" the way Bunna's app joins them. Returns the raw (still
 * URL-encoded) token, or null when the fragment holds none.
 */
export function bunnaTokenFromHash(hash: string): string | null {
  const route = hash.replace(/^#/, "").split("?")[0];
  const parts = route.split("/").filter(Boolean);
  if (parts.length === 0) return null;
  const first = parts[0].toLowerCase();
  if (first === "receipt" || first === "receipt-v2") parts.shift();
  else if (first === "feedback") return null;
  return parts.length > 0 ? parts.join("/") : null;
}

/**
 * Where a recognised eBirr tenant's link is routed: tenant to bank id.
 * Membership is not decided here. EBIRR_TENANTS in
 * src/lib/security/reference.ts is the one list of tenants (it is what
 * reference validation rejects against) and this routing must cover it
 * exactly; tests/security/ebirr-tenants.test.ts pins the two together.
 * The values are bank ids, not tenants: kaafimf is the tenant KAAFI
 * Microfinance (bank id "kaafi") issues receipts under.
 */
const EBIRR_ROUTING: Record<string, string> = {
  siinqee: "siinqee",
  nib: "nib",
  // Wegagen's own share links (transinfo.wegagenbanksc.com.et) are handled
  // below and go to the live "wegagen" parser; an eBirr *white-label* link
  // under receipt.ebirr.com/wegagen/... stays on the shared "ebirr" parser,
  // like the manifest's banks.ts detectBank rule for `wegagen/` prefixes.
  wegagen: "ebirr",
  ahadu: "ahadu",
  kaafimf: "kaafi",
  // Cooperative Bank of Oromia (COOPay-Ebirr). Not Siinqee Bank, which grew
  // out of the OCSSCO microfinance institution.
  coopay: "ebirr",
};

/**
 * Exact host match: the host itself or a subdomain of it, never a substring.
 * `includes("ethiotelecom.et")` used to accept
 * `transactioninfo.ethiotelecom.et.evil.example`.
 */
function hostIs(host: string, ...allowed: string[]): boolean {
  return allowed.some((h) => host === h || host.endsWith("." + h));
}

/** A BOA FT transaction reference: "FT" + 10 letters or digits (FT26999ABCD1). */
const BOA_FT_REF = /^FT[A-Z0-9]{10}$/i;
/** A BOA slip id: an FT reference followed by the 5-digit account suffix. */
const BOA_SLIP_ID = /^(FT[A-Z0-9]{10})(\d{5})$/i;

/**
 * Split a BOA slip id ({reference}{last 5 digits of an account}) into its
 * parts. BOA's slip links (`/slip/?trx=`) and its API (`getDetails/?id=`)
 * use the same id, e.g. FT26999ABCD112345 → FT26999ABCD1 + 12345.
 *
 * The suffix is the last 5 digits of an account on the receipt, which BOA
 * looks the receipt up by. It is not always the receiver's: a fee receipt
 * has no receiver and is looked up by the source account. So it is returned as `accountNumber`,
 * never labelled as the receiving account.
 *
 * Only the unambiguous FT shape (exactly 17 characters) is split; anything
 * else returns null and the caller keeps its own behaviour.
 */
export function splitBoaSlipId(value: string): { reference: string; accountNumber: string } | null {
  const m = value.trim().match(BOA_SLIP_ID);
  if (!m) return null;
  return { reference: m[1].toUpperCase(), accountNumber: m[2] };
}

export function detectBankFromUrl(input: string): DetectedReceipt | null {
  try {
    const trimmed = input.trim();
    // Only real http(s):// links. "http:/x", "http:evil.com" and "//x" are not.
    if (!isUrl(trimmed) || trimmed.includes("\\")) return null;
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    const host = url.hostname.toLowerCase();

    // CBE share links: https://mbreciept.cbe.com.et/{receiptId} (current,
    // read through the mb.cbe.com.et JSON API). A dashed id such as
    // FT26SAMPLE01-00006171 carries an older FT reference and the receiving
    // account's last 8 digits, so it is the legacy format. The bank stays
    // "cbe"; the verifier picks the format from the reference's shape.
    if (hostIs(host, "mbreciept.cbe.com.et", "mb.cbe.com.et")) {
      const parts = url.pathname.split("/").filter(Boolean);
      const last = parts[parts.length - 1];
      if (last) {
        const dashed = last.match(/^(FT[A-Z0-9]{8,12})-(\d{8})$/i);
        if (dashed) return { bank: "cbe", reference: dashed[1].toUpperCase(), accountNumber: dashed[2] };
        return { bank: "cbe", reference: last };
      }
    }

    // CBE legacy: https://apps.cbe.com.et:100/?id=FT26SAMPLE0100006171
    if (hostIs(host, "apps.cbe.com.et")) {
      const id = url.searchParams.get("id");
      // "ft…" too: the reference is uppercased later (src/lib/reference-case.ts).
      if (id && /^FT/i.test(id)) {
        // id = FT reference + last 8 digits of account
        const accountSuffix = id.slice(-8);
        const ref = id.slice(0, -8);
        if (ref.length > 2) {
          return { bank: "cbe", reference: ref, accountNumber: accountSuffix };
        }
      }
    }

    // Telebirr: https://transactioninfo.ethiotelecom.et/receipt/{REFERENCE}
    if (hostIs(host, "transactioninfo.ethiotelecom.et")) {
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length > 0) {
        return { bank: "telebirr", reference: parts[parts.length - 1] };
      }
    }

    // BOA: https://cs.bankofabyssinia.com/slip/?trx={REFERENCE}{SUFFIX}
    //      https://cs.bankofabyssinia.com/api/onlineSlip/getDetails/?id={REFERENCE}{SUFFIX}
    // Both carry the same lookup id; see splitBoaSlipId.
    if (hostIs(host, "bankofabyssinia.com")) {
      const trx = url.searchParams.get("trx")?.trim();
      const id = url.searchParams.get("id")?.trim();
      if (trx) {
        const split = splitBoaSlipId(trx);
        // A bare reference (no suffix) is passed through as before.
        return split ? { bank: "boa", ...split } : { bank: "boa", reference: trx };
      }
      if (id) {
        const split = splitBoaSlipId(id);
        if (split) return { bank: "boa", ...split };
        // A bare FT reference: there is no suffix to take.
        if (BOA_FT_REF.test(id)) return { bank: "boa", reference: id.toUpperCase() };
        // Other reference shapes: the API id is always {reference}{last 5
        // digits}, so take the trailing 5 digits when they are digits.
        const legacy = id.match(/^(.+)(\d{5})$/);
        if (legacy) return { bank: "boa", reference: legacy[1], accountNumber: legacy[2] };
        return { bank: "boa", reference: id };
      }
    }

    // Dashen: https://api.dashensuperapp.com/receipts/Within-Dashen-Transfer-{REF}.pdf
    //          https://receipt.dashensuperapp.com/receipt/{REFERENCE}  (legacy)
    //          https://receipts.dashenbanksc.com/receipt/{FT_REF}         (current)
    // Only the reference is taken; the verifier rebuilds the URL on the
    // manifest host, so the pasted host is never fetched.
    if (hostIs(host, "dashensuperapp.com", "dashenbanksc.com")) {
      const parts = url.pathname.split("/").filter(Boolean);
      const last = parts[parts.length - 1] || "";
      // PDF filename: Within-Dashen-Transfer-{REF}.pdf
      const pdfMatch = last.match(/Within-Dashen-Transfer-(.+?)\.pdf$/i);
      if (pdfMatch) return { bank: "dashen", reference: pdfMatch[1] };
      if (last) return { bank: "dashen", reference: last };
    }

    // Awash: https://awashpay.awashbank.com:8225/-{REFERENCE}
    if (hostIs(host, "awashbank.com")) {
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length > 0) {
        const ref = parts[parts.length - 1].replace(/^-/, "").replace(/[.,;:!?]+$/, "");
        return { bank: "awash", reference: ref };
      }
    }

    // Zemen: https://share.zemenbank.com/ft/{TOKEN}/pdf (also the receipt QR).
    // TOKEN = last 8 digits of the payer's account + the 16-character
    // reference. The whole token is the lookup key (format zemen-share-pdf).
    if (hostIs(host, "zemenbank.com")) {
      const parts = url.pathname.split("/").filter(Boolean);
      const token = parts.length >= 2 ? parts[1] : parts[0];
      if (token) return { bank: "zemen", reference: token };
    }

    // M-Pesa: https://m-pesabusiness.safaricom.et/api/receipt/getReceipt?trxNo={REFERENCE}
    if (hostIs(host, "safaricom.et")) {
      const trx = url.searchParams.get("trxNo");
      if (trx) return { bank: "mpesa", reference: trx };
    }

    // CBE Birr: https://cbepay1.cbe.com.et/aureceipt?TID={REFERENCE}&PH={PAYER_PHONE}
    if (hostIs(host, "cbepay1.cbe.com.et", "cbepay2.cbe.com.et")) {
      const tid = url.searchParams.get("TID");
      if (tid) {
        const phone = url.searchParams.get("PH");
        return { bank: "cbebirr", reference: tid, ...(phone ? { phoneNumber: phone } : {}) };
      }
    }

    // eBirr white-label: https://receipt.ebirr.com/{tenant}/{token}
    // The tenant names the issuing bank. Only exactly the eBirr host and a
    // tenant from the canonical EBIRR_TENANTS set are accepted: the same set
    // parseEbirrReference validates against, so a link can never detect here
    // and then be rejected there. An unknown tenant is not guessed at.
    if (host === EBIRR_HOST) {
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length === 2) {
        const tenant = parts[0].toLowerCase();
        if (!EBIRR_TENANTS.has(tenant)) return null;
        const bank = EBIRR_ROUTING[tenant];
        // A tenant with no routing entry is not routable, never a guess.
        if (!bank) return null;
        // Keep tenant/token: the eBirr parsers rebuild the URL from it.
        return { bank, reference: `${tenant}/${parts[1]}` };
      }
    }

    // ZamZam: https://receipt.zamzambank.com.et/receipt/{id}
    // Exactly that host (no subdomains, no other ZamZam host). Only the id is
    // taken; the parser validates it (digits only) and fetches the JSON from
    // its own fixed host, so the pasted link is never fetched. A trailing
    // slash, a query or a fragment is ignored.
    if (host === "receipt.zamzambank.com.et") {
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length === 2 && parts[0].toLowerCase() === "receipt" && parts[1]) {
        return { bank: "zamzam", reference: parts[1] };
      }
    }

    // Bunna: https://online.bunnabanksc.com/receipt/#/{token} (shared link)
    //        https://online.bunnabanksc.com/#/receipt-v2/{token} (receipt QR)
    // The token is in the fragment. Exactly that host; only the token is
    // taken (the parser validates it and fetches from its own fixed URL), so
    // the pasted link is never fetched. Other paths on the host (internet
    // banking, feedback) are not receipts.
    if (host === BUNNA_HOST) {
      const path = url.pathname.replace(/\/+$/, "").toLowerCase();
      if (path === "" || path === "/receipt") {
        const token = bunnaTokenFromHash(url.hash);
        if (token) return { bank: "bunna", reference: token };
      }
    }

    // Wegagen: https://transinfo.wegagenbanksc.com.et:8183/?id={SHARE_ID}
    // The share id is 24 letters and digits (the printed 16-character
    // Reference No plus three more fields) and is the only lookup key; the
    // printed reference alone never answers. Exactly that host and exactly
    // that query, so a bare reference is left to reference detection and a
    // lookalike host is not accepted. The id is uppercased because the
    // endpoint answers with the full record only for capitals.
    if (host === "transinfo.wegagenbanksc.com.et") {
      const id = url.searchParams.get("id")?.trim();
      if (id && /^[A-Za-z0-9]{24}$/.test(id)) return { bank: "wegagen", reference: id.toUpperCase() };
    }

    // Siinqee Bank: https://receipts.siinqeebank.com:871/generate/{REFERENCE}
    // Exactly that host, on port 871 (or none). Only the reference is taken,
    // with its case kept (it can hold a lowercase letter); the parser
    // validates it and rebuilds the URL on the fixed host and port.
    if (host === SIINQEE_LINK_HOST && SIINQEE_LINK_PORTS.has(url.port)) {
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length === 2 && parts[0].toLowerCase() === "generate" && parts[1]) {
        // A link copied out of an SMS can carry the sentence's full stop.
        return { bank: "siinqee", reference: parts[1].replace(/[.,;:!?]+$/, "") };
      }
    }

    // Hijra: https://receipt.hijradigital.com/pdf?refNo={REFNO}
    // Rammis: https://invoice.rammisbank.et/pdf?refNo={REFNO}
    // The link in the receipt QR. Exactly those hosts and that path; only the
    // numeric refNo is taken, and the parser rebuilds the URL on its fixed host.
    if (host === "receipt.hijradigital.com" || host === "invoice.rammisbank.et") {
      const refNo = url.searchParams.get("refNo")?.trim();
      if (url.pathname.replace(/\/+$/, "").toLowerCase() === "/pdf" && refNo && /^\d{1,12}$/.test(refNo)) {
        return { bank: host === "receipt.hijradigital.com" ? "hijra" : "rammis", reference: refNo };
      }
    }

    // Abay: https://abaymobile.com.et/info/{TOKEN} and the same token under
    // /download-pdf/, /download-png/ and /vat/. Only the token is taken.
    if (host === "abaymobile.com.et") {
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length === 2 && /^(?:info|download-pdf|download-png|vat)$/i.test(parts[0]) && /^[A-Za-z0-9]{27}$/.test(parts[1])) {
        return { bank: "abay", reference: parts[1].toUpperCase() };
      }
    }

    // Berhan: https://transactioninfo.berhanonline.et/ereceipt/{ID}.pdf
    // Exactly that host and path; only the id is taken (letters and digits),
    // and the parser rebuilds the URL on its fixed host. The printed
    // "Reference no" is a different number and is not a lookup key.
    if (host === "transactioninfo.berhanonline.et") {
      const parts = url.pathname.split("/").filter(Boolean);
      const m = parts.length === 2 && parts[0].toLowerCase() === "ereceipt" ? /^([A-Za-z0-9]{10,32})\.pdf$/i.exec(parts[1]) : null;
      if (m) return { bank: "berhan", reference: m[1] };
    }

    // Amhara: https://receipt.amharabank.com.et/?trx={FT ref} (the receipt
    // page) and the same ?trx= link on transaction.amharabank.com.et. Only
    // the FT reference is taken; the parser rebuilds the URL on its fixed host.
    if (host === "receipt.amharabank.com.et" || host === "transaction.amharabank.com.et") {
      const trx = url.searchParams.get("trx")?.trim().toUpperCase();
      if (url.pathname === "/" && trx && /^FT\d{5}[A-Z0-9]{5}$/.test(trx)) {
        return { bank: "amhara", reference: trx };
      }
    }

    // eBirr transaction info: https://transactioninfo.ebirr.com/{tenant}-Ebirr/receipt/{digits}
    if (host === EBIRR_LOCAL_HOST) return parseEbirrLocalLink(url);

    return null;
  } catch {
    return null;
  }
}

/**
 * Check if a string is an http(s):// URL (exactly two slashes after the scheme).
 */
export function isUrl(input: string): boolean {
  return /^https?:\/\/[^/\\]/i.test(input.trim());
}

/**
 * True for anything that carries a scheme or URL syntax, including the tricks
 * WHATWG URL parsing quietly repairs: "http:/host", "http:host",
 * "http:\\host", "//host", "javascript:...". Such input must either be a
 * proper link that detectBankFromUrl recognises, or be rejected. It must never
 * be treated as a plain reference.
 */
export function looksLikeUrl(input: string): boolean {
  const t = input.trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith("//") || t.includes("\\");
}
