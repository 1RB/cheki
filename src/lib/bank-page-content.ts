/**
 * The extra sections and FAQs on /banks/[code], beyond what the manifest
 * gives every bank page (required information, reference format, the how-to
 * steps, the endpoint, use cases, the API call).
 *
 * The bank page is the one URL for every bank-specific search: "verify a CBE
 * receipt", "check a CBE payment", "fake CBE receipt", "CBE receipt format".
 * The pages that used to compete for those searches (/verify/verify-X-receipt-
 * online, /verify/check-X-payment-online, /verify/fake-X-receipt-detection,
 * /verify/X-receipt-format-explained, /guides/how-to-verify-X-receipt) now
 * 301 here (next.config.ts, src/lib/seo-redirects.ts), and their distinct
 * content lives in this file.
 */
import { accountDigitsFor, extraFieldNeeds, primaryFormat } from "./manifest/formats";
import type { Bank } from "./banks";
import { NO_SIGNUP_SENTENCE, competitorPrices } from "./guides-facts";
import { BANK_HEADING } from "./seo-redirects";
import { withArticle } from "./indefinite-article";
import { swiftFaq } from "./swift";
import manifestData from "./manifest/banks.json";
import type { BankManifestEntry } from "./core/types";
import { ORGANIZATION_ID, SITE, WEBSITE_ID } from "./site-schema";

export interface BankFaq {
  q: string;
  a: string;
}

export interface BankSection {
  /** Stable id for the h2, when other pages or redirects link to it. */
  id?: string;
  heading: string;
  body?: string;
  bullets?: string[];
  /** Numbered steps, rendered as an ordered list. */
  steps?: string[];
  /** One internal link under the section. */
  link?: { href: string; text: string };
}

/** The one page for "telebirr code", "cbe birr code", "ebirr code" (src/lib/guides.ts). */
const USSD_GUIDE = "/guides/ethiopian-mobile-money-ussd-codes";

// ─── Helpers ──────────────────────────────────────────────────────

/** What a receipt is served as, for copy ("JSON response", "PDF document inside a JSON response"). */
export function receiptTypeLabel(b: Pick<Bank, "responseType">): string {
  if (b.responseType === "pdf") return "PDF document";
  if (b.responseType === "pdf-in-json") return "PDF document inside a JSON response (base64)";
  if (b.responseType === "json") return "JSON response";
  return "HTML page";
}

/** How the bank's current format is asked for ("receipt ID or receipt link", "FT Ref", "transaction number"). */
function refNoun(b: Bank): string {
  const label = primaryFormat(b)?.inputs[0]?.label;
  if (!label) return "transaction reference number";
  return /^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label;
}

/**
 * What a confirmed check shows, for copy. Most banks return both parties;
 * ZamZam's record names only its own account holder (the other side only
 * sometimes), so its copy must not promise a sender and a receiver.
 */
const SHOWN_OVERRIDE: Record<string, string> = {
  zamzam: "the amount, the date and the ZamZam account holder (account number masked)",
};
function whatItShows(b: Bank): string {
  return SHOWN_OVERRIDE[b.code] ?? "the sender name, receiver name, amount, and date";
}

/**
 * How to hand cheki a receipt, for copy: the QR code or the receipt link
 * first, a typed reference only as the fallback, with whatever else the bank
 * needs (account digits, payer phone). Never implies a bare number is enough
 * when the bank needs more. Link-only banks (Awash, eBirr) get the link and
 * nothing else; Siinqee's link comes first, its SMS reference second.
 */
export function howToSubmit(b: Bank): string {
  const primary = primaryFormat(b);
  const first = primary?.inputs[0]?.name;
  if (first === "link") {
    // A link-first format that also takes the typed reference (Siinqee: the
    // "Ref:" in the SMS is the lookup key) names it as the fallback.
    const typed = primary?.inputs.find((i) => i.name === "reference");
    if (!typed) return "Paste the full receipt link into cheki";
    const label = /^[A-Z][a-z]/.test(typed.label) ? typed.label.charAt(0).toLowerCase() + typed.label.slice(1) : typed.label;
    return `Paste the full receipt link into cheki. If you only have the ${label}, select ${b.name} and type it exactly as printed`;
  }
  const lead = "Scan the receipt's QR code or paste the receipt link into cheki";
  const ref = refNoun(b);
  const { needsAccount, needsPhone } = extraFieldNeeds(primary, b);
  if (needsAccount) {
    const digits = accountDigitsFor(primary, b);
    return `${lead}. If you only have the ${ref}, select ${b.name} and add the last ${digits} digits of the account on the receipt`;
  }
  if (needsPhone) return `${lead}. If you only have the ${ref}, select ${b.name} and add the payer's phone number`;
  if (first === "reference") return `${lead}. If you only have the ${ref}, select ${b.name} and type it`;
  return lead;
}

/**
 * Telebirr and M-Pesa (geoBlocked) block cloud servers, cheki.et's included,
 * so the hosted checker opens their official receipt page instead of checking
 * it. Their copy must not say cheki confirms them until a local relay exists.
 */
export function linkOutLine(short: string): string {
  return `${short} blocks cloud servers, so cheki opens the official receipt page for you to check the amount and receiver yourself. Direct checks return once a local relay is live.`;
}
const LINK_OUT_CHECK = "On that page, check that the amount, the receiver's name and the date are the ones you expected.";

/**
 * The line under "What you need to verify X receipt": where the inputs come
 * from, and whether an account number is needed. It replaces the "What
 * information you need" section the check-payment page brought, which listed
 * the same inputs a second time. Only live banks have a checker to feed.
 */
export function requiredInfoIntro(b: Bank): string | null {
  if (b.status !== "live") return null;
  const primary = primaryFormat(b);
  const { needsAccount, needsPhone } = extraFieldNeeds(primary, b);
  if (needsAccount) return `Ask the sender for the ${refNoun(b)} and the account digits from their receipt: ${b.shortName}'s receipt record needs both.`;
  if (needsPhone) return `Ask the sender for the receipt QR code or link, which carries the ${refNoun(b)} and the payer's phone number. Without it, you need both: ${b.shortName} only answers for the pair.`;
  return `Ask the sender for the ${refNoun(b)} from their receipt. No account number is needed.`;
}

/**
 * The request body the "Verifying X via API" section shows for the bank's
 * current format: the reference, plus the account digits or the payer phone
 * when the format needs them (a CBE Birr example without the phone could
 * never work).
 */
export function apiExampleBody(b: Bank): string {
  const primary = primaryFormat(b);
  const { needsAccount, needsPhone } = extraFieldNeeds(primary, b);
  const ref = primary?.inputs[0]?.example ?? b.referenceExample;
  return `{ "bank": "${b.code}", "reference": "${ref}"${needsAccount ? `, "accountNumber": "1000XXXXXXX"` : ""}${needsPhone ? `, "phoneNumber": "2519XXXXXXXX"` : ""} }`;
}

/** The headings the bank page renders itself; extra sections never repeat them. */
export function builtInHeadings(b: Bank): string[] {
  return [
    BANK_HEADING.requiredInfo.text(b.shortName),
    "Reference number format",
    BANK_HEADING.howToVerify.text(b.shortName),
    `How ${b.shortName} receipt verification works`,
    `Who uses ${b.shortName} verification`,
    `Verifying ${b.shortName} via API`,
    ...(b.swift ? [`${b.shortName} SWIFT code`] : []),
  ];
}

// ─── Verify pages written by hand (CBE, Telebirr, BOA, M-Pesa) ────

const VERIFY_BY_HAND: Record<string, { sections: BankSection[]; faq: BankFaq[] }> = {
  cbe: {
    faq: [
      { q: "How do I verify a CBE receipt?", a: "Paste the receipt link from the CBE app (mbreciept.cbe.com.et/...) or its Receipt ID, and click Verify. cheki reads the receipt from CBE's own record and shows the sender, receiver, amount and date in a few seconds." },
      { q: "Do I need the account number to verify CBE?", a: "Not for new receipts: the Receipt ID or receipt link is enough. Only an older receipt that shows just an FT reference needs the last 8 digits of the receiving account, and CBE's older receipt service does not always answer." },
      { q: "Is CBE receipt verification free?", a: `Yes. cheki is free. ${NO_SIGNUP_SENTENCE} ${competitorPrices(["check.et"])} cheki reads the same public CBE record with no account, no API key and open source code you can self-host.` },
      { q: "Can I verify CBE receipts in bulk?", a: "Yes. Use the POST /api/verify/batch endpoint to verify up to 20 CBE receipts in a single API call. Perfect for end-of-day reconciliation." },
    ],
    sections: [
      {
        heading: "Older CBE receipts (FT reference)",
        body: "Before the share links, CBE receipts were PDFs at apps.cbe.com.et:100, looked up by the FT reference plus the last 8 digits of the receiving account. cheki still accepts that older format, but most receipts now carry a Receipt ID, and the older host is often unreachable, so ask for the receipt link when you can.",
      },
    ],
  },
  telebirr: {
    faq: [
      { q: "How do I verify a Telebirr receipt?", a: `Paste the transaction number into cheki, or scan the Payment QR Code on the receipt. ${linkOutLine("Telebirr")} ${LINK_OUT_CHECK}` },
      { q: "Why doesn't cheki.et check Telebirr receipts itself?", a: "Telebirr's receipt page (transactioninfo.ethiotelecom.et) only answers Ethiopian networks and blocks cloud servers, cheki.et's included. So cheki.et opens the official receipt page for you instead of checking it. A cheki server self-hosted on an Ethiopian network checks Telebirr directly." },
      { q: "Do I need an account number for Telebirr?", a: "No. Telebirr only requires the transaction reference number. The receipt is returned as an HTML page with payer name, receiver name, amount, and date." },
      { q: "Is Telebirr receipt verification free?", a: `Yes. cheki is free for Telebirr too. ${NO_SIGNUP_SENTENCE} ${competitorPrices(["check.et"])} cheki needs no account or API key, and its code is open source (MIT).` },
    ],
    sections: [
      {
        // The one place the page explains the block: the page drops its own
        // geo-blocked note under "How Telebirr receipt verification works"
        // when this section is there (hasGeoSection).
        id: BANK_HEADING.geoBlocking.id,
        heading: BANK_HEADING.geoBlocking.text("Telebirr"),
        body: `Telebirr's receipt page (transactioninfo.ethiotelecom.et) only answers Ethiopian networks. ${linkOutLine("Telebirr")} The page opens on a phone or computer on an Ethiopian network. A result read from that page is never shown as verified. To check Telebirr directly today, self-host cheki on an Ethiopian network.`,
      },
    ],
  },
  boa: {
    faq: [
      { q: "How do I verify a Bank of Abyssinia receipt?", a: "Scan the QR code on the receipt, or paste the BOA slip link, and click Verify. cheki reads the reference and the account digits from either and asks BOA's own record. As a fallback, select Bank of Abyssinia, type the reference and enter the last 5 digits of the account on the receipt." },
      { q: "Do I need an account number for BOA?", a: "Not to type, if you scan the QR code or paste a slip link that carries the 5 account digits after the reference. Otherwise, yes: BOA needs the reference plus the last 5 digits of the account on the receipt. That is not always the receiving account (a fee receipt with no receiver uses the source account)." },
      { q: "Does BOA use an API or PDF?", a: "Bank of Abyssinia's online slip endpoint at cs.bankofabyssinia.com returns JSON, so cheki reads structured fields directly with no PDF to parse." },
      { q: "What if BOA's API returns 'Invalid reference number'?", a: "That is BOA saying it has no receipt for that reference under those account digits, so the payment is not confirmed. Check the reference, and try the other account on the receipt: BOA files some slips under the payer's account. A scanned QR code does this for you. If BOA still has no record, do not hand anything over until the payment is confirmed another way." },
    ],
    sections: [
      {
        heading: "BOA receipt QR codes",
        body: "The QR code on a BOA receipt is an AES-256-CBC encrypted payload that carries the reference and both account numbers (some apps mask part of one). The key ships in BOA's public receipt web app, so anyone can make a QR that decrypts cleanly, and a decoded QR is never proof. cheki decrypts it server-side only to ask BOA for the receipt: under the receiving account first and, if BOA has no record there and the QR carries a full source account, once more under that. A QR whose amount disagrees with BOA's record fails. If BOA has no record, the receipt is not confirmed. If BOA cannot be reached, the result is marked as decoded only, not verified. Whether BOA's endpoint returns transfers to other banks is not yet confirmed.",
        link: { href: "/guides/boa-qr-code-receipts", text: "BOA QR codes: what decryption does and doesn't prove" },
      },
    ],
  },
  mpesa: {
    faq: [
      { q: "How do I verify an M-Pesa Ethiopia receipt?", a: `Paste the transaction number into cheki. ${linkOutLine("M-Pesa")} ${LINK_OUT_CHECK}` },
      { q: "Why doesn't cheki.et check M-Pesa receipts itself?", a: "M-Pesa's receipt API (m-pesabusiness.safaricom.et) only answers Ethiopian networks and blocks cloud servers, cheki.et's included. So cheki.et gives you the official receipt link to open on your own phone instead of checking it. A cheki server self-hosted on an Ethiopian network checks M-Pesa directly." },
      { q: "Do I need an account number for M-Pesa?", a: "No. M-Pesa only requires the transaction number (trxNo). The API returns the receipt as a PDF (inside a JSON response) with the payer, receiver, amount and date. M-Pesa support is in beta until a real receipt confirms cheki's parser." },
    ],
    sections: [
      {
        id: BANK_HEADING.geoBlocking.id,
        heading: BANK_HEADING.geoBlocking.text("M-Pesa"),
        body: `Like Telebirr, M-Pesa's receipt API only answers Ethiopian networks. ${linkOutLine("M-Pesa")} The link answers with the receipt as a PDF inside JSON rather than a readable page, so paste what it shows back into cheki (or use the bookmarklet) and cheki reads the PDF for you, marked as not confirmed. cheki does not try to get around the block. To check M-Pesa directly today, self-host cheki on an Ethiopian network.`,
      },
    ],
  },
};

// ─── Verify pages built from the manifest (banks without a hand-written one) ──

/**
 * "Do I need an account number?" from the bank's current format, not the
 * legacy requiresAccount flag alone: a link-first bank (Zemen, Abay, KAAFI)
 * needs nothing typed, even when its typed fallback needs account digits.
 */
function accountAnswer(b: Bank): string {
  const primary = primaryFormat(b);
  const { needsAccount, needsPhone } = extraFieldNeeds(primary, b);
  if (needsAccount) {
    const digits = accountDigitsFor(primary, b);
    return `Yes. ${b.shortName}'s receipt record is looked up by the ${refNoun(b)} plus the last ${digits} digits of the account on the receipt. Without the account digits, ${b.shortName} returns no receipt.`;
  }
  if (needsPhone) return `No account number, but ${b.shortName} needs the payer's phone number (09XXXXXXXX or 2519XXXXXXXX) with the ${refNoun(b)}, unless you send the receipt QR code or link, which carries both.`;
  if (primary?.inputs[0]?.name === "link") {
    const after = b.geoBlocked
      ? "cheki.et gives you the official receipt link back, since the bank blocks cloud servers."
      : `cheki reads the receipt from ${b.shortName}'s own record and shows ${whatItShows(b)}.`;
    return `No. The ${refNoun(b)} carries everything ${b.shortName} needs, so paste the whole link or scan the receipt QR. ${after}`;
  }
  return `No. ${b.shortName} only needs the ${refNoun(b)}. The receipt comes back as ${withArticle(receiptTypeLabel(b))} and cheki shows ${whatItShows(b)}.`;
}

function generatedVerify(b: Bank): { sections: BankSection[]; faq: BankFaq[] } {
  return {
    faq: [
      {
        q: `How do I verify ${withArticle(b.shortName)} receipt?`,
        a: b.geoBlocked
          ? `${howToSubmit(b)}, and click Verify. ${b.shortName}'s receipt host blocks cloud servers, so cheki.et gives you the official receipt link to open on a phone on an Ethiopian network and compare the amount, the receiver and the date.`
          : `${howToSubmit(b)}, and click Verify. cheki fetches the receipt from ${b.shortName}'s public endpoint and shows you what ${b.shortName}'s record says.`,
      },
      {
        q: `Do I need an account number to verify ${b.shortName}?`,
        a: accountAnswer(b),
      },
      {
        q: b.geoBlocked ? `Why doesn't cheki.et check ${b.shortName} receipts itself?` : `Is ${b.shortName} receipt verification free?`,
        a: b.geoBlocked
          ? `${b.shortName}'s receipt endpoint only answers Ethiopian networks. ${linkOutLine(b.shortName)} A cheki server self-hosted on an Ethiopian network checks it directly.`
          : `Yes. cheki is free. ${NO_SIGNUP_SENTENCE} ${competitorPrices(["check.et"])} cheki reads the same public ${b.shortName} record with no account, no API key and open source code you can self-host.`,
      },
    ],
    // "What you need" is already on the page (What you need to verify X
    // receipt), so the generated pages bring only their FAQs.
    sections: [],
  };
}

// Every live bank without a hand-written verify page gets the generated one,
// so a bank added to the manifest (Zemen, KAAFI, Abay, Amhara, Hijra, Rammis)
// ships with the same "how do I verify / is it free" answers as the rest.

// ─── "Check a payment" (every live bank) ──────────────────────────

function checkPayment(b: Bank): { sections: BankSection[]; faq: BankFaq[] } {
  const ref = refNoun(b);
  return {
    faq: [
      {
        q: `How do I check if ${withArticle(b.shortName)} payment was successful?`,
        a: b.geoBlocked
          ? `Enter the ${ref} on cheki and open the official ${b.shortName} receipt page it gives you. ${LINK_OUT_CHECK} If ${b.shortName}'s page has no receipt for that number, the payment is not confirmed: do not hand anything over until it is.`
          : `${howToSubmit(b)}, and click Verify. If ${b.shortName}'s own record confirms the payment, cheki shows you ${whatItShows(b)}. If ${b.shortName} has no record, the payment is not confirmed: check the details, ask for the full receipt link again, and do not hand anything over until it checks out.`,
      },
      {
        q: `Can I check ${withArticle(b.shortName)} payment without the receipt?`,
        a: b.requiresAccount
          ? `You need the transaction reference number and the last ${b.accountDigits} digits of the account on the receipt. Both are shown on the receipt. Without them, there is no way to look up ${withArticle(b.shortName)} transaction through public endpoints.`
          : b.requiresPhone
          ? `You need the ${ref} and the payer's phone number, or the receipt QR code or link, which carries both. Without them, there is no way to look up ${withArticle(b.shortName)} transaction through public endpoints.`
          : `You need the ${ref}. This is shown on the receipt and in the ${b.shortName} app. Without it, there is no way to look up ${withArticle(b.shortName)} transaction through public endpoints.`,
      },
      {
        q: `Is checking ${b.shortName} payments free?`,
        a: b.geoBlocked
          ? `Yes. cheki is free for ${b.shortName} too. ${NO_SIGNUP_SENTENCE} ${competitorPrices(["check.et"])} cheki uses the same public ${b.shortName} endpoint.`
          : `Yes. cheki checks ${b.shortName} payments for free. ${NO_SIGNUP_SENTENCE} ${competitorPrices(["check.et"])} cheki uses the same public ${b.shortName} endpoint.`,
      },
    ],
    sections: [
      {
        heading: `Checking ${b.shortName} payment status`,
        body: b.geoBlocked
          ? `${b.name} publishes transaction data at ${b.endpointFormat}. When someone sends you a payment via ${b.shortName}, a receipt is generated at this URL. ${linkOutLine(b.shortName)} ${LINK_OUT_CHECK}`
          : `${b.name} publishes transaction data at ${b.endpointFormat}. When someone sends you a payment via ${b.shortName}, a receipt is generated at this URL. cheki fetches the receipt, parses it, and tells you whether ${b.shortName} has the record and what it shows: ${whatItShows(b)}.`,
      },
      // No "What information you need" section: it listed the inputs a second
      // time under "What you need to verify X receipt" (requiredInfoIntro).
      {
        heading: `Common ${b.shortName} payment verification scenarios`,
        // No bullets: they would repeat "Who uses X verification" (bank.useCases) word for word.
        body: `${b.shortName} payment verification is used by merchants, delivery services, and businesses across Ethiopia. Common scenarios include confirming a customer has actually paid before releasing goods, verifying a delivery payment before handing over a package, and reconciling end-of-day bank transfers.`,
      },
    ],
  };
}

// ─── From the bank how-to guides ──────────────────────────────────

const HOWTO_EXTRA: Record<string, { sections: BankSection[]; faq: BankFaq[] }> = {
  cbe: {
    // "mbreciept.cbe.com.et" is the CBE page's biggest query in Search
    // Console (December 2026), so the page says plainly what the site is.
    sections: [
      {
        id: "mbreciept",
        heading: "What is mbreciept.cbe.com.et?",
        body: "mbreciept.cbe.com.et (CBE spells it \"reciept\") is the Commercial Bank of Ethiopia's receipt site for mobile banking transfers. The CBE mobile banking app shares every receipt as mbreciept.cbe.com.et/ followed by a Receipt ID, and the receipt QR code holds the same link. Opening it shows CBE's own copy of that one receipt, from inside or outside Ethiopia. cheki reads the same record through CBE's mb.cbe.com.et service and shows the sender, receiver, amount and date.",
        bullets: [
          "Link format: https://mbreciept.cbe.com.et/ followed by the Receipt ID, e.g. https://mbreciept.cbe.com.et/fHCxExampleRcpt01",
          "Receipt IDs look like fHCx... on v1 receipts and v2-... on newer ones, about 18 to 24 characters",
          "One receipt per link: it is not a login, a balance or an account lookup",
          "Only a link on cbe.com.et is CBE's: check the address before you trust the page",
        ],
      },
      // "cbe birr code" (position 10.3, Search Console 28 days to 2026-12-04)
      // lands here; the code itself is answered on /banks/cbebirr and in the
      // USSD guide, so this only points there.
      {
        id: "cbe-birr-code",
        heading: "Looking for the CBE Birr code?",
        body: "CBE Birr, CBE's mobile money wallet, opens with *847#. It is a separate service from CBE mobile banking, with its own receipts: a CBE Birr receipt is checked with its receipt number and the payer's phone on cheki's CBE Birr page. A USSD code opens your own wallet; it is not proof that someone paid you.",
        link: { href: USSD_GUIDE, text: "CBE Birr, Telebirr and eBirr USSD codes, each from the provider's own site" },
      },
    ],
    faq: [
      { q: "Can I verify CBE receipts from outside Ethiopia?", a: "Yes. CBE's receipt service answers from anywhere, so the check works abroad too. Unlike Telebirr and M-Pesa, CBE is not geo-blocked." },
      { q: "Is mbreciept.cbe.com.et CBE's real receipt site?", a: "Yes. mbreciept.cbe.com.et (spelled \"reciept\") is the address the CBE mobile banking app puts in every shared receipt link and receipt QR code. Paste the whole link into cheki to check it against CBE's record. A link on any domain that does not end in cbe.com.et is not CBE's, however close the spelling." },
      // Gap analysis, December 2026: the pages ranking for "cbe transaction
      // check" and "verify cbe receipt" answer these; the facts are cheki's
      // own (src/lib/manifest/endpoints.ts, the OCR route, the Receipt ID).
      { q: "How do I check a CBE transaction online?", a: "Ask the sender for the CBE receipt link or QR code (or its Receipt ID) and paste or scan it into cheki. CBE publishes every transaction's receipt at mbreciept.cbe.com.et/ followed by the Receipt ID, and cheki reads that record and shows the sender, receiver, amount and date. A transaction check and a receipt check are the same lookup." },
      { q: "What does a CBE Receipt ID look like?", a: "It is the last part of the mbreciept.cbe.com.et link the CBE app shares: an opaque string of letters and digits, fHCx... on v1 receipts and v2-... on newer ones, about 18 to 24 characters long. It is not the FT reference and cannot be worked out from one." },
      { q: "Can I check a CBE account number online?", a: "Not with cheki. cheki checks receipts, not accounts: it cannot tell you who owns a CBE account number, whether it exists or what its balance is, and the accounts on a checked receipt are masked as CBE's record has them. The only time cheki asks for account digits is an older receipt with just an FT reference, which needs the last 8 digits of the receiving account to find that one receipt. To confirm an account itself, ask CBE (its call center is 951)." },
      { q: "Can I check a CBE FT number online?", a: "Yes, for an older receipt: select CBE, enter the FT reference (FT plus 10 letters and digits, e.g. FT26SAMPLE01) and the last 8 digits of the receiving account. That uses CBE's older receipt service, which often does not answer, so ask for the mbreciept.cbe.com.et link or QR when you can: a current receipt needs nothing else." },
      { q: "Can I check a CBE receipt from a screenshot?", a: "Yes, when the screenshot shows the receipt QR or the reference. Upload it on cheki or scan the receipt with your phone's camera: cheki reads the QR (the mbreciept.cbe.com.et link) or the reference out of the image and checks that against CBE's record. The screenshot itself proves nothing: the result is verified only when CBE's record confirms it." },
    ],
  },
  // Searchers who land on the eBirr page often want the dial code, not a
  // receipt check (GSC 2026-10: "ebirr code" at position 9, no clicks). Codes
  // are each partner's own: Nib (nibbanksc.com agency-banking FAQ), Coopbank
  // (coopbankoromia.com.et/coopay-ebirr), KAAFI (ebirr.com FAQ), Wegagen
  // (launch coverage, January 2025). Ahadu's code is unconfirmed, so it is
  // not stated.
  ebirr: {
    sections: [
      {
        id: "ebirr-codes",
        heading: "eBirr USSD codes by bank",
        body: "eBirr runs under each partner's own brand, and each brand has its own dial code. The codes open the wallet on any phone, without internet. To check a payment someone sent you, use the receipt link instead, as described below: a code or an SMS is not proof of payment.",
        bullets: [
          "Nib E-Birr (Nib International Bank): *617# for customers, *635# for agents, merchants and resellers",
          "COOPay-Ebirr (Cooperative Bank of Oromia): *841#",
          "Kaafi Ebirr (KAAFI Microfinance): *602#",
          "Wegagen Ebirr (Wegagen Bank): *602#, announced at its launch in January 2025",
          "Ahadu Ebirr (Ahadu Bank): use the Ahadu Bank app or ask the bank for the current code",
        ],
        link: { href: USSD_GUIDE, text: "eBirr, Telebirr and CBE Birr USSD codes, each from the provider's own site" },
      },
    ],
    faq: [
      { q: "What is the eBirr USSD code?", a: "It depends on the bank behind your wallet: *617# for Nib E-Birr (*635# for Nib agents and merchants), *841# for COOPay-Ebirr and *602# for Kaafi Ebirr and Wegagen Ebirr. The code opens your wallet; to confirm a payment you received, check its receipt link with cheki." },
      { q: "What is receipt.ebirr.com?", a: "It is the address eBirr uses for shared receipts: receipt.ebirr.com/ followed by the partner's tenant code (nib, wegagen, ahadu, kaafimf) and a token. Paste the whole link into cheki and it reads the receipt from eBirr and checks the amount, names and date." },
    ],
  },
  telebirr: {
    sections: [
      // "transactioninfo.ethiotelecom.et" and "telebirr receipt" are the
      // Telebirr page's biggest queries in Search Console (December 2026).
      {
        id: "transactioninfo",
        heading: "What is transactioninfo.ethiotelecom.et?",
        body: "transactioninfo.ethiotelecom.et is Ethio Telecom's official receipt site for Telebirr. Every Telebirr transaction has its receipt at transactioninfo.ethiotelecom.et/receipt/ followed by its transaction number, which is the link in the confirmation SMS. The page is public, in English and Amharic, and shows the payer, the credited party, the amount with its fees, the status and the date. It only opens on Ethiopian networks, so it may not load abroad; cheki.et cannot read it from its cloud servers and opens it for you instead.",
        bullets: [
          "Link format: https://transactioninfo.ethiotelecom.et/receipt/ followed by the transaction number, e.g. https://transactioninfo.ethiotelecom.et/receipt/DET0SAMPLE",
          "One receipt per transaction number: it is not a login, a balance or a transaction history",
          "To print it or keep a PDF, open it and use the browser's Print or Share option (Save as PDF)",
          "Only a link on transactioninfo.ethiotelecom.et is Telebirr's receipt page: check the address before you trust it",
        ],
      },
      {
        heading: "Telebirr transaction number prefixes",
        body: "A Telebirr transaction number is 10 letters and digits that start with a 2-3 letter prefix. It is sent by SMS to both the payer and the receiver after each transaction, and it is shown on the in-app receipt.",
        bullets: [
          "DET: person-to-person transfer (the most common)",
          "CHQ: cheque-related transaction",
          "DAB: bank account transfer",
          "DEL: merchant payment",
          "ADQ: other transaction types",
        ],
      },
      {
        heading: "Verify from the Telebirr receipt QR code",
        body: "The receipt in the Telebirr app shows a Payment QR Code. It holds the transaction number and nothing else cheki uses: no amount and no names. Anyone who knows a transaction number can make a valid QR for it, so the QR is never proof on its own: a receipt is verified only when Telebirr's own receipt page confirms it.",
        steps: [
          "Ask the customer for a screenshot of the Telebirr receipt, or have them show it on their phone.",
          "On cheki, upload or paste the screenshot, scan the QR with the camera, or paste the QR text into the receipt field. cheki reads the transaction number in your browser and selects Telebirr.",
          "cheki treats that number exactly as if you had typed it. Telebirr blocks cloud servers, so cheki opens Telebirr's official receipt page for it: check the amount, the receiver's name and the date there.",
        ],
        link: { href: "/guides/telebirr-receipt-qr-code", text: "Telebirr receipt QR codes: what they hold and how to decode them" },
      },
      {
        heading: "Verify a payment in the Telebirr app",
        body: "Telebirr has its own check, which reads Ethio Telecom's records directly and works even when outside services are geo-blocked.",
        steps: [
          "Open the Telebirr app and log in.",
          "Tap Accounts, at the bottom right.",
          "Scroll to the bottom of the list and tap Verify Payment.",
          "Enter the transaction number or scan the QR code from the receipt.",
          "Telebirr shows the payment details from its own system.",
        ],
      },
      // "telebirr code" (position 9.1, Search Console 28 days to 2026-12-04).
      // Code from Ethio Telecom's getting-started page, as in the USSD guide.
      {
        id: "telebirr-code",
        heading: "Telebirr USSD code: *127#",
        body: "Telebirr opens with *127# on any phone, without internet (balance check: *127*5#), according to Ethio Telecom's getting-started page. The code opens your own wallet; it does not prove that someone paid you. To check a payment, use the transaction number or the receipt QR as described above.",
        link: { href: USSD_GUIDE, text: "Telebirr, CBE Birr, M-Pesa and eBirr USSD codes, each from the provider's own site" },
      },
    ],
    // Gap analysis, December 2026: "telebirr transaction id", "telebirr
    // transaction check" and "verify telebirr payment" pages answer these.
    faq: [
      { q: "Where do I find the Telebirr transaction ID?", a: "The transaction ID (transaction number) is in the confirmation SMS Telebirr sends to both the payer and the receiver after every transaction, on the receipt in the telebirr app, and at the end of the receipt link (transactioninfo.ethiotelecom.et/receipt/ followed by the number). It is 10 letters and digits starting with a 2-3 letter prefix such as DET." },
      { q: "How do I check a Telebirr transaction?", a: `Enter the transaction number on cheki, or scan the Payment QR Code on the receipt. ${linkOutLine("Telebirr")} ${LINK_OUT_CHECK} The receiver can also use Verify Payment in the telebirr app (Accounts, then Verify Payment at the bottom of the list), which reads Ethio Telecom's records directly.` },
      { q: "What is transactioninfo.ethiotelecom.et?", a: "It is Ethio Telecom's official Telebirr receipt site: transactioninfo.ethiotelecom.et/receipt/ followed by a transaction number opens that transaction's receipt, with the payer, the credited party, the amount, the status and the date. It is the link in every Telebirr confirmation SMS, and it only opens on Ethiopian networks." },
      { q: "How do I print a Telebirr receipt?", a: "Open the receipt page (transactioninfo.ethiotelecom.et/receipt/ followed by the transaction number, the link in the SMS) on an Ethiopian network, then use the browser's Print option: pick a printer, or Save as PDF to keep a file. The printout is a copy; the page is the receipt." },
      { q: "Can I see my Telebirr transaction history online?", a: "Not on a public page. transactioninfo.ethiotelecom.et shows one receipt per transaction number, not a history. Your history is in the telebirr app. cheki checks one transaction number at a time and cannot list anyone's transactions." },
      { q: "What is the Telebirr USSD code?", a: "*127#, according to Ethio Telecom's getting-started page; the balance check is *127*5#. The code opens your own Telebirr wallet. It is not proof that someone paid you: check the transaction number on Telebirr's official receipt page, which cheki opens for you." },
      { q: "Why doesn't my Telebirr transaction number open a receipt?", a: "Check that you have all 10 letters and digits, starting with the 2-3 letter prefix: a number copied from a cropped screenshot can be cut short, so ask for the SMS or the receipt link instead. Telebirr's receipt page also only opens on an Ethiopian network. If the official page still shows no receipt for the full number, the payment is not confirmed: do not hand anything over until it is." },
    ],
  },
  // Kaafi Ebirr's code, from the same ebirr.com FAQ as the eBirr page's list.
  kaafi: {
    sections: [
      {
        id: "kaafi-ebirr-code",
        heading: "Kaafi Ebirr USSD code: *602#",
        body: "Kaafi Ebirr (KAAFI Microfinance's eBirr wallet) opens with *602# on any phone, without internet. The code opens your own wallet; it does not prove a payment someone sent you. To check a payment, paste its receipt.ebirr.com/kaafimf/... link into cheki, as described below.",
        link: { href: USSD_GUIDE, text: "Every Ethiopian mobile money USSD code: Kaafi Ebirr, other eBirr wallets, Telebirr, CBE Birr" },
      },
    ],
    faq: [
      { q: "What is the Kaafi Ebirr USSD code?", a: "*602#. Dial it on any phone to open Kaafi Ebirr, without internet. To confirm a payment you received, check its receipt.ebirr.com/kaafimf/... link with cheki: a code, an SMS or a screenshot is not proof of payment." },
    ],
  },
  // CBE Birr's code: combanketh.et/cbe-birr/ ("CBE Birr (*847#)") and the
  // combanketh.et/en/faq/ self-registration answer (dial *847#), fetched
  // 2026-12-06. CBE's call center, 951, is on the same pages.
  cbebirr: {
    sections: [
      {
        id: "cbebirr-code",
        heading: "CBE Birr USSD code: *847#",
        body: "CBE Birr, the Commercial Bank of Ethiopia's mobile money wallet, opens with *847# (CBE's own page names the service \"CBE Birr (*847#)\"), and CBE's FAQ uses the same code for self-registration. The code opens your own wallet; it does not prove a payment someone sent you. To check a payment, use the receipt QR or link (cbepay1.cbe.com.et/aureceipt?...) with cheki, as described below. For help with the wallet itself, CBE's call center is 951.",
        link: { href: USSD_GUIDE, text: "CBE Birr, Telebirr and eBirr USSD codes, each from the provider's own site" },
      },
    ],
    faq: [
      { q: "What is the CBE Birr USSD code?", a: "*847#, according to the Commercial Bank of Ethiopia's own CBE Birr page. It opens your CBE Birr wallet. To confirm a payment you received, check the receipt QR or link (cbepay1.cbe.com.et/aureceipt?TID=...&PH=...) with cheki: a code, an SMS or a screenshot is not proof of payment." },
      { q: "What is cbepay1.cbe.com.et?", a: "It is the CBE Birr receipt host: cbepay1.cbe.com.et/aureceipt?TID={receipt number}&PH={payer phone} answers with the receipt PDF, and the QR on a CBE Birr receipt is that same link. cheki recognises CBE Birr receipt links on cbepay1.cbe.com.et and cbepay2.cbe.com.et and checks them against CBE Birr's record." },
    ],
  },
  boa: {
    sections: [],
    faq: [
      { q: "Can I verify inter-bank BOA transfers without the QR code?", a: "cheki asks BOA the same way for every BOA receipt: from the QR code, a slip link, or a typed reference with the last 5 digits of an account on the receipt. The QR is easiest, because cheki tries both accounts it names. We have not confirmed whether BOA's endpoint returns transfers to other banks. If BOA has no record, cheki shows that the receipt was not confirmed: check the incoming transfer on the receiving account before you hand anything over." },
    ],
  },
};

// ─── Getting or downloading the receipt (PDF) ─────────────────────
//
// Answers "how do I get / download my receipt", which people search for as
// often as "verify". Only what the banks' own pages and cheki's manifest
// confirm: Telebirr's receipt is an HTML page at transactioninfo.ethiotelecom.et
// (receipt number in every confirmation SMS, ethiotelecom.et/telebirr), CBE's
// is the mbreciept.cbe.com.et link the app shares (src/lib/manifest/endpoints.ts).
// Neither bank documents an in-app PDF button, so the app step is phrased as
// "if it offers one" and the PDF comes from the browser's own Save as PDF.

const RECEIPT_DOWNLOAD: Record<string, { section: (b: Bank) => BankSection; faq: BankFaq[] }> = {
  telebirr: {
    section: (b) => ({
      id: BANK_HEADING.download.id,
      heading: BANK_HEADING.download.text(b.shortName),
      body: "Telebirr's official receipt is a web page, not a PDF file: transactioninfo.ethiotelecom.et/receipt/ followed by the transaction number. A PDF is a copy you save from that page.",
      steps: [
        "Find the transaction number. Telebirr sends it in the confirmation SMS after every transaction, and it is on the transaction in the telebirr app's history.",
        "Open the receipt: tap the link in the SMS, or open transactioninfo.ethiotelecom.et/receipt/ followed by the transaction number in a browser. The page only opens on an Ethiopian network.",
        "To print it or keep a PDF, use the browser's Print or Share option: pick a printer, or choose Save as PDF. In the telebirr app, use the transaction's share option if it offers one.",
        "When you send proof of payment, send the transaction number or the link, not only the PDF: a PDF or screenshot can be edited, Telebirr's record cannot.",
      ],
    }),
    faq: [
      { q: "How do I download a Telebirr receipt as a PDF?", a: "Open the receipt page from the SMS link (transactioninfo.ethiotelecom.et/receipt/ followed by the transaction number) on an Ethiopian network, then use the browser's Share or Print option and choose Save as PDF. Telebirr has no separate PDF download site: the web page is the official receipt." },
      { q: "How do I get a Telebirr receipt from a transaction number?", a: "Add the transaction number to the end of transactioninfo.ethiotelecom.et/receipt/ and open it on an Ethiopian network, or paste the number into cheki, which opens that same page for you. Then check that the receiver and the amount are the ones you expected: anyone who has the number can open the receipt." },
    ],
  },
  cbe: {
    section: (b) => ({
      id: BANK_HEADING.download.id,
      heading: BANK_HEADING.download.text(b.shortName),
      body: "Current CBE receipts are shared as a link: mbreciept.cbe.com.et/ followed by the Receipt ID. The CBE mobile banking app creates it when you share a transaction's receipt, and the QR code on the receipt holds the same link.",
      steps: [
        "In the CBE mobile banking app, open the transaction and share its receipt. The shared link is mbreciept.cbe.com.et/ followed by the Receipt ID.",
        "Open the link in any browser to see the receipt on CBE's own site. It opens from outside Ethiopia too.",
        "To keep a PDF, use the browser's Share or Print option and choose Save as PDF, or the app's download option if it offers one.",
        "When you send proof of payment, send the link or the Receipt ID, not only the PDF: a PDF or screenshot can be edited, CBE's record cannot.",
      ],
    }),
    faq: [
      { q: "How do I download a CBE receipt as a PDF?", a: "Share the transaction's receipt from the CBE mobile banking app to get its link (mbreciept.cbe.com.et/ followed by the Receipt ID), open the link in a browser, and use the browser's Share or Print option to save it as a PDF. The link itself is the receipt CBE keeps; the PDF is your copy." },
      { q: "Can I get a CBE receipt from the FT reference?", a: "Not a current one. The Receipt ID cannot be worked out from an FT reference, so ask the sender to share the receipt link from the CBE app. Older receipts can still be looked up by the FT reference plus the last 8 digits of the receiving account, but CBE's older receipt service often does not answer." },
    ],
  },
  // The banks below, from each one's manifest entry (notes, formats,
  // evidence): where the receipt link comes from, whether the bank already
  // serves a PDF, and what a PDF copy is worth. No app menus are invented;
  // an app step stays "if it offers one".
  dashen: linkDownload({
    body: "Dashen's receipt is a web page on its own site: receipts.dashenbanksc.com/receipt/ followed by the 16-character FT Ref. The old Dashen Super App PDF links (receipt.dashensuperapp.com) no longer open; cheki still reads the FT Ref out of them.",
    get: "Find the FT Ref on the Dashen receipt or app screen (shown as Transaction Reference on the web receipt), not the longer Transaction Ref.",
    open: "Open receipts.dashenbanksc.com/receipt/ followed by the FT Ref in a browser to see the receipt on Dashen's own site.",
    proof: "the FT Ref",
    faq: [
      { q: "How do I download a Dashen receipt as a PDF?", a: "Open receipts.dashenbanksc.com/receipt/ followed by the 16-character FT Ref in a browser, then use the browser's Share or Print option and choose Save as PDF. The old receipt.dashensuperapp.com PDF links answer 502 since October 2026, so they no longer give you a PDF." },
      { q: "Can I get a Dashen receipt from the FT Ref?", a: "Yes. The FT Ref is the whole lookup key: receipts.dashenbanksc.com/receipt/ followed by it is the receipt, for within-Dashen and other-bank transfers. The longer Transaction Ref (WDTI..., OBTI...) answers 'Transaction not found'. Anyone with the FT Ref can open the receipt, so check that the receiver and the amount are the ones you expected." },
    ],
  }),
  awash: linkDownload({
    body: "Awash's receipt is a web page: the share link awashpay.awashbank.com:8225/-{token} that Awash sends by SMS after every transaction, and that the Awash app can share. The Transaction ID alone cannot open it, because the second part of the link is issued by Awash's server.",
    get: "Find the SMS Awash sent after the transaction (it starts 'Dear Customer') and copy the link to awashpay.awashbank.com:8225, or share the receipt from the Awash app.",
    open: "Open the link in a browser to see the receipt on Awash's own site.",
    proof: "the full share link",
    faq: [
      { q: "How do I download an Awash receipt as a PDF?", a: "Open the share link from the Awash SMS (awashpay.awashbank.com:8225/-...) in a browser, then use the browser's Share or Print option and choose Save as PDF. Awash serves the receipt as a web page; the PDF is your copy of it." },
    ],
  }),
  zemen: pdfDownload({
    body: "Zemen's receipt already is a PDF: a bilingual VAT invoice at share.zemenbank.com/ft/{token}/pdf, where the token is the last 8 digits of the payer's account followed by the 16-character Reference No. The QR on the receipt holds the same link.",
    get: "Get the share link: scan the QR on the receipt, or ask the payer for the share link. With the Reference No and the payer account's last 8 digits, the link is share.zemenbank.com/ft/ followed by the 8 digits, the Reference No and /pdf.",
    open: "Open the link in a browser: Zemen answers with the receipt PDF from its own host, so you can save that file directly. The Reference No alone, or the full 10-digit account, answers 'Transaction not found'.",
    proof: "the share link",
    faq: [
      { q: "How do I download a Zemen receipt as a PDF?", a: "Open the share link (share.zemenbank.com/ft/{token}/pdf, also in the receipt QR) in a browser: Zemen serves the receipt as a PDF, so you save it directly. The token is the payer account's last 8 digits followed by the 16-character Reference No; the Reference No alone answers not found." },
    ],
  }),
  cbebirr: pdfDownload({
    body: "CBE Birr's receipt already is a PDF (VAT Invoice/ Customer Receipt) at cbepay1.cbe.com.et/aureceipt?TID={receipt number}&PH={payer phone}. The QR at the bottom right of the receipt is that same link.",
    get: "Find the receipt link in the CBE Birr SMS, or scan the QR on the receipt. With only the receipt number (TID) and the payer's phone, the link is cbepay1.cbe.com.et/aureceipt?TID= the receipt number, then &PH= the phone as 251XXXXXXXXX.",
    open: "Open the link in a browser: CBE Birr answers with the receipt PDF, so you can save that file directly. An empty 'Auto Receipt' page means the receipt number and the phone do not match: check both.",
    proof: "the receipt link (privately: it carries the payer's phone number)",
    faq: [
      { q: "How do I download a CBE Birr receipt as a PDF?", a: "Open the receipt link (cbepay1.cbe.com.et/aureceipt?TID=...&PH=..., also the QR on the receipt) in a browser: CBE Birr answers with a one-page PDF you can save directly. The link needs both the receipt number and the payer's phone; a pair that does not match opens an empty 'Auto Receipt' page instead." },
    ],
  }),
  siinqee: linkDownload({
    body: "Siinqee's receipt is a page at receipts.siinqeebank.com:871/generate/ followed by the reference the SMS prints after \"Ref:\", and the SMS carries the link. Another verifier reports that each receipt link opens only about five times, so keep a copy the first time you open it.",
    get: "Find the Siinqee SMS for the transaction and copy the receipt link, or the reference after \"Ref:\" exactly as printed (letter case matters).",
    open: "Open the link in a browser to see the receipt on Siinqee's own site. If Siinqee serves it as a PDF, save that file.",
    proof: "the receipt link or the reference",
    faq: [
      { q: "How do I download a Siinqee Bank receipt as a PDF?", a: "Open the receipt link from the Siinqee SMS (receipts.siinqeebank.com:871/generate/...) in a browser and save it with the browser's Share or Print option (Save as PDF), or keep the file if Siinqee serves a PDF. Another verifier reports that each link opens only about five times, so save it the first time." },
    ],
  }),
  ebirr: linkDownload({
    body: "eBirr's receipt is a web page at receipt.ebirr.com/{tenant}/{token}, one address for every partner wallet (Nib, Wegagen, Ahadu, KAAFI and Coopbank). Links on transactioninfo.ebirr.com only open on Ethiopian networks.",
    get: "Share the transaction from the eBirr wallet app to get its receipt.ebirr.com link, or ask the payer for it.",
    open: "Open the link in a browser to see the receipt on eBirr's own site. A transactioninfo.ebirr.com link opens only on a phone on an Ethiopian network.",
    proof: "the receipt link",
    faq: [
      { q: "How do I download an eBirr receipt as a PDF?", a: "Open the receipt link (receipt.ebirr.com/{tenant}/{token}) in a browser, then use the browser's Share or Print option and choose Save as PDF. eBirr serves the receipt as a web page; the PDF is your copy of it." },
    ],
  }),
  kaafi: linkDownload({
    body: "KAAFI's receipt is eBirr's bilingual receipt page at receipt.ebirr.com/kaafimf/{token}. The page prints a 12-digit receipt number but never the token, so the link is the only way back to the receipt.",
    get: "Share the receipt from the Kaafi Ebirr app to get a receipt.ebirr.com/kaafimf/... link, or ask the payer for it.",
    open: "Open the link in a browser to see the receipt on eBirr's site.",
    proof: "the receipt link",
    faq: [
      { q: "How do I download a KAAFI receipt as a PDF?", a: "Open the receipt link (receipt.ebirr.com/kaafimf/...) in a browser, then use the browser's Share or Print option and choose Save as PDF. The receipt number printed on the page cannot open it again, so keep the link too." },
    ],
  }),
  wegagen: linkDownload({
    body: "Wegagen shares a receipt as a link: transinfo.wegagenbanksc.com.et:8183/?id= followed by the 24-character share id. It opens Wegagen's own receipt page, which also prints a QR with the same link. The 16-character Reference No printed on the receipt cannot open it on its own.",
    get: "Share the receipt to get its transinfo.wegagenbanksc.com.et:8183/?id=... link, or ask the payer for it.",
    open: "Open the link in a browser to see the receipt on Wegagen's own site. Wegagen's service answers intermittently, so try again if it does not load.",
    proof: "the share link",
    faq: [
      { q: "How do I download a Wegagen receipt as a PDF?", a: "Open the share link (transinfo.wegagenbanksc.com.et:8183/?id=...) in a browser, then use the browser's Share or Print option and choose Save as PDF. The Reference No printed on the receipt is only the first 16 characters of the share id, so keep the link." },
    ],
  }),
  abay: linkDownload({
    body: "Abay's share link (abaymobile.com.et/info/{token}) opens the receipt page on Abay's own site. Abay's host also has /download-pdf/, /download-png/ and /vat/ pages beside /info/ for the same token; cheki only reads the /info/ page.",
    get: "Ask the payer for the share link from Abay (abaymobile.com.et/info/...). The Reference No printed on the receipt does not open it on its own.",
    open: "Open the link in a browser to see the receipt on Abay's own site.",
    pdf: "For a PDF, use the page's download option if it offers one (the same token under /download-pdf/ instead of /info/), or the browser's Share or Print option and Save as PDF.",
    proof: "the share link",
    faq: [
      { q: "How do I download an Abay Bank receipt as a PDF?", a: "Open the share link (abaymobile.com.et/info/...) in a browser. Abay's host has a /download-pdf/ page beside /info/ for the same token, so use the page's download option if it offers one; otherwise use the browser's Share or Print option and choose Save as PDF." },
    ],
  }),
  amhara: linkDownload({
    body: "Amhara's receipt link is receipt.amharabank.com.et/?trx= followed by the 12-character FT reference. It opens a page whose data comes from Amhara's own transaction service.",
    get: "Ask the payer for the receipt link or the QR on the receipt. With only the FT reference (FT, 5 digits, then 5 letters and digits), the link is receipt.amharabank.com.et/?trx= followed by it.",
    open: "Open the link in a browser to see the receipt on Amhara's own site.",
    proof: "the receipt link or the FT reference",
    faq: [
      { q: "How do I download an Amhara Bank receipt as a PDF?", a: "Open receipt.amharabank.com.et/?trx= followed by the FT reference in a browser, then use the browser's Share or Print option and choose Save as PDF. The page is Amhara's own receipt; the PDF is your copy of it." },
    ],
  }),
  bunna: linkDownload({
    body: "Bunna's receipt link is online.bunnabanksc.com/receipt/#/{token}, and the QR on the receipt points at the same token (online.bunnabanksc.com/#/receipt-v2/{token}). The transaction number printed on the receipt cannot open it.",
    get: "Ask the payer for the receipt link, or scan the QR on the receipt.",
    open: "Open the link in a browser to see the receipt on Bunna's own site.",
    proof: "the receipt link",
    faq: [
      { q: "How do I download a Bunna Bank receipt as a PDF?", a: "Open the receipt link (online.bunnabanksc.com/receipt/#/...) in a browser, then use the browser's Share or Print option and choose Save as PDF. The token in the link is the only way back to the receipt, so keep the link too." },
    ],
  }),
  zamzam: linkDownload({
    body: "ZamZam's receipt link is receipt.zamzambank.com.et/receipt/ followed by a numeric receipt id. The transaction reference printed on the receipt cannot open it.",
    get: "Share the receipt from the ZamZam app to get its receipt.zamzambank.com.et/receipt/... link, or ask the payer for it.",
    open: "Open the link in a browser to see the receipt on ZamZam's own site.",
    proof: "the receipt link",
    faq: [
      { q: "How do I download a ZamZam Bank receipt as a PDF?", a: "Open the receipt link (receipt.zamzambank.com.et/receipt/...) in a browser, then use the browser's Share or Print option and choose Save as PDF. The receipt id at the end of the link is what finds it again." },
    ],
  }),
  hijra: pdfDownload({
    body: "Hijra's receipt already is a PDF: the QR printed on the receipt links to receipt.hijradigital.com/pdf?refNo={number}, which answers with the PDF. The refNo is not printed on the PDF itself, so keep the link. Hijra's receipt host was serving an expired TLS certificate when checked on 2026-12-02, so a browser may warn about it.",
    get: "Scan the QR printed on the receipt to get its receipt.hijradigital.com/pdf?refNo=... link, or ask the payer for it.",
    open: "Open the link in a browser: Hijra answers with the receipt PDF, so you can save that file directly. An unknown refNo answers 404.",
    proof: "the QR link",
    faq: [
      { q: "How do I download a Hijra Bank receipt as a PDF?", a: "Open the link inside the receipt QR (receipt.hijradigital.com/pdf?refNo=...) in a browser: Hijra serves the receipt as a PDF, so you save it directly. The PDF does not print the refNo, so keep the link with it." },
    ],
  }),
  rammis: pdfDownload({
    body: "Rammis' receipt already is a PDF: the QR on the receipt links to invoice.rammisbank.et/pdf?refNo={number}, and newer receipts print that number as TNX-REF. Rammis' receipt host was serving an expired TLS certificate when checked on 2026-12-02, so a browser may warn about it.",
    get: "Scan the QR printed on the receipt, or on a newer receipt take the TNX-REF: the link is invoice.rammisbank.et/pdf?refNo= followed by it.",
    open: "Open the link in a browser: Rammis answers with the receipt PDF, so you can save that file directly. An unknown refNo answers 404.",
    proof: "the QR link or the TNX-REF",
    faq: [
      { q: "How do I download a Rammis Bank receipt as a PDF?", a: "Open the link inside the receipt QR (invoice.rammisbank.et/pdf?refNo=...) in a browser, or build it from the TNX-REF on a newer receipt: Rammis serves the receipt as a PDF, so you save it directly." },
    ],
  }),
};

interface DownloadSpec {
  body: string;
  /** Where the link or number comes from. */
  get: string;
  /** Opening it. */
  open: string;
  /** Keeping a PDF; defaults to the browser's Save as PDF. */
  pdf?: string;
  /** What to send as proof instead of only the PDF. */
  proof: string;
  faq: BankFaq[];
}

function proofStep(b: Bank, proof: string): string {
  return `When you send proof of payment, send ${proof}, not only the PDF: a PDF or screenshot can be edited, ${b.shortName}'s record cannot.`;
}

/** A bank whose receipt is a web page: the PDF is a copy saved from it. */
function linkDownload(spec: DownloadSpec): { section: (b: Bank) => BankSection; faq: BankFaq[] } {
  return {
    section: (b) => ({
      id: BANK_HEADING.download.id,
      heading: BANK_HEADING.download.text(b.shortName),
      body: spec.body,
      steps: [spec.get, spec.open, spec.pdf ?? "To keep a PDF, use the browser's Share or Print option and choose Save as PDF, or the app's share option if it offers one.", proofStep(b, spec.proof)],
    }),
    faq: spec.faq,
  };
}

/** A bank that serves the receipt as a PDF itself. */
function pdfDownload(spec: Omit<DownloadSpec, "pdf">): { section: (b: Bank) => BankSection; faq: BankFaq[] } {
  return {
    section: (b) => ({
      id: BANK_HEADING.download.id,
      heading: BANK_HEADING.download.text(b.shortName),
      body: spec.body,
      steps: [spec.get, spec.open, proofStep(b, spec.proof)],
    }),
    faq: spec.faq,
  };
}

/** Every bank with download steps: the codes, for tests and the page. */
export const BANKS_WITH_DOWNLOAD = Object.keys(RECEIPT_DOWNLOAD);

// ─── Receipt format (the five banks that had a format page) ───────

const RECEIPT_FORMAT: Record<string, { body: (b: Bank) => string; fields: string[]; faq: string }> = {
  cbe: {
    body: () =>
      "Current CBE receipts are JSON. The Receipt ID from the mbreciept.cbe.com.et link or QR code is looked up at mb.cbe.com.et, which answers with structured fields and masked account numbers, so there is no PDF to parse. Older receipts were PDF documents at apps.cbe.com.et:100, found by the FT reference plus the last 8 digits of the receiving account.",
    fields: [
      "Transaction reference (FT number)",
      "Transferred amount in ETB",
      "Payer name and account (masked on current receipts)",
      "Receiver name and account (masked on current receipts)",
      "Payment date and time",
      "Payment details or reason; older PDF receipts also show the branch",
    ],
    faq: "Current CBE receipts are JSON, read by Receipt ID from mb.cbe.com.et with masked account numbers. Older receipts were PDFs at apps.cbe.com.et:100, looked up by FT reference plus the last 8 digits of the receiving account; cheki still accepts that legacy format.",
  },
  telebirr: {
    body: (b) =>
      `Telebirr receipts are HTML pages at ${b.endpointFormat}, in English and Amharic. A cheki server on an Ethiopian network reads the fields out of the page and returns the same JSON shape as every other bank. cheki.et cannot reach the page, so it opens it for you instead.`,
    fields: [
      "Payer name",
      "Payer Telebirr number",
      "Credited party name (the receiver)",
      "Credited party account number",
      "Transaction status",
      "Settled amount, service fee, VAT and total paid amount in ETB, and the amount in words",
      "Invoice (receipt) number and payment date and time",
      "Payment mode, payment reason and payment channel",
    ],
    faq: "Telebirr publishes each receipt as a bilingual HTML page at transactioninfo.ethiotelecom.et/receipt/{transaction number}, with the payer, the credited party, the amount and the date. The endpoint only answers Ethiopian networks.",
  },
  boa: {
    body: (b) =>
      `BOA answers with JSON from ${b.endpointFormat}: the reference followed by the last 5 digits of the account on the receipt. The QR code on a BOA receipt is something else: an AES-encrypted copy of the same fields, which anyone holding the public key can produce, so cheki still asks BOA before it calls a receipt verified.`,
    fields: [
      "Source account name (the sender)",
      "Source account",
      "Receiver's name",
      "Receiver's account",
      "Transferred amount and currency",
      "Transaction date",
      "Transaction reference",
    ],
    faq: "BOA returns JSON from its online slip API at cs.bankofabyssinia.com, looked up by the reference plus the last 5 digits of the account on the receipt. The receipt QR code is an AES-encrypted copy of the fields, not a link.",
  },
  mpesa: {
    body: (b) =>
      `M-Pesa Ethiopia answers ${b.endpointFormat} with a small JSON envelope, {responseCode, responseDescription, base64Data}, whose base64Data is the receipt PDF. A cheki server on an Ethiopian network checks the base64, caps the decoded PDF at 5 MB, extracts its text and maps the labelled fields; cheki.et cannot reach the API, so it gives you the receipt link instead.${b.beta ? " This shape is inferred from other open-source verifiers and is in beta until a real receipt confirms it." : ""}`,
    fields: [
      "Transaction ID and receipt number",
      "Payer name and number",
      "Receiver name and number",
      "Settled amount",
      "Service fee, VAT and total",
      "Payment date",
    ],
    faq: "M-Pesa Ethiopia returns JSON that carries the receipt as a base64-encoded PDF, looked up by transaction number at m-pesabusiness.safaricom.et. M-Pesa support is in beta until a real receipt confirms the layout.",
  },
  dashen: {
    body: (b) =>
      `Dashen receipts are HTML pages at ${b.endpointFormat}, looked up by the 16-character FT Ref (not the longer Transaction Ref). cheki reads the fields from Dashen's own page and returns the same JSON shape as every other bank.`,
    fields: ["Sender name", "Receiver name", "Amount in ETB", "Transaction date", "FT Ref (shown as Transaction Reference on the web receipt)"],
    faq: "Dashen publishes each receipt as an HTML page at receipts.dashenbanksc.com, looked up by the 16-character FT Ref from the Dashen app.",
  },
  zemen: {
    body: (b) =>
      `Zemen receipts are bilingual VAT invoice PDFs at ${b.endpointFormat}. The 24-character share token is the last 8 digits of the payer's account followed by the 16-character Reference No, and the receipt QR holds the same link. The Reference No alone answers not found. cheki fetches the PDF from Zemen's own host, reads its fields and returns the same JSON shape as every other bank.`,
    fields: ["Reference No (16 letters and digits)", "Payer name and account", "Receiver name and account", "Amount in ETB, in figures and in words", "Transaction date", "Payment reason"],
    faq: "Zemen publishes each receipt as a bilingual VAT invoice PDF at share.zemenbank.com/ft/{token}/pdf, where the token is the payer account's last 8 digits followed by the 16-character Reference No. The receipt QR carries the same link.",
  },
  kaafi: {
    body: (b) =>
      `KAAFI Microfinance receipts are eBirr's bilingual receipt page at ${b.endpointFormat}, under the kaafimf tenant, with a 22-character token. The page never prints the token (it shows a 12-digit receipt number), so the link is the lookup key. An unknown token still answers HTTP 200 with eBirr's "Not Found Page", which cheki reports as not found. Wallet numbers are masked before anything is shown.`,
    fields: ["Receipt number", "Sender name and wallet number (masked by cheki)", "Receiver name and wallet number (masked by cheki)", "Amount in ETB, in figures and in words", "Charges", "Transaction date and status"],
    faq: "KAAFI Microfinance receipts are eBirr HTML pages at receipt.ebirr.com/kaafimf/{token}, a 22-character token. The page prints a receipt number and both wallet numbers, which cheki masks.",
  },
  abay: {
    body: (b) =>
      `Abay receipts are HTML pages at ${b.endpointFormat}. The 27-character token is the 16-character Reference No followed by 11 digits, so the Reference No printed on the receipt does not work on its own: paste the whole share link. An unknown token answers HTTP 404. cheki checks that the page's Reference No matches the link before it calls the receipt verified.`,
    fields: ["Reference No (16 characters, e.g. 000FTRM250000001)", "Payer name and account (masked by Abay)", "Receiver name and account (masked by Abay)", "Amount in ETB", "Transaction date", "Payment reason"],
    faq: "Abay Bank publishes each receipt as an HTML page at abaymobile.com.et/info/{token}, a 27-character token made of the Reference No and 11 more digits. The Reference No alone returns not found.",
  },
  amhara: {
    body: (b) =>
      `Amhara Bank's receipt link (receipt.amharabank.com.et/?trx={FT reference}) opens a page that reads its data as JSON from ${b.endpointFormat}. cheki asks that service directly, with no credential, and masks the full account numbers it returns. The 12-character FT reference (FT, the year, the day of the year, then 5 letters and digits) has the same shape as an older CBE FT reference, so a typed reference needs Amhara Bank chosen.`,
    fields: ["FT reference (12 characters, e.g. FT26001SAMPL)", "Payer name and account (masked by cheki)", "Receiver name and account (masked by cheki)", "Amount in ETB", "Transaction date and time", "Transaction description (for example IPS Outgoing Txn)"],
    faq: "Amhara Bank receipts are JSON from transaction.amharabank.com.et/{FT reference}, behind the receipt.amharabank.com.et/?trx= link. The record carries full account numbers, which cheki masks.",
  },
  hijra: {
    body: (b) =>
      `Hijra receipts are PDFs at ${b.endpointFormat}. The QR printed on the receipt is that link, and the refNo (7 digits on the receipts seen so far) is not printed on the PDF itself. An unknown refNo answers HTTP 404 with an empty body. cheki fetches the PDF from Hijra's own host and reads its fields; account numbers are already masked by Hijra.`,
    fields: ["Sender name and account (masked by Hijra)", "Receiver name and account (masked by Hijra)", "Amount in ETB", "Transaction date", "Payment reason"],
    faq: "Hijra Bank receipts are PDFs at receipt.hijradigital.com/pdf?refNo={number}, the link inside the receipt QR. An unknown refNo returns a 404.",
  },
  rammis: {
    body: (b) =>
      `Rammis receipts are PDFs at ${b.endpointFormat}, on the same receipt template as Hijra Bank. The QR on the receipt is that link; newer receipts (from December 2025) also print the refNo as TNX-REF, and cheki checks that the two match. An unknown refNo answers HTTP 404. Newer receipts print full account numbers, which cheki masks.`,
    fields: ["TNX-REF (on newer receipts)", "Sender name and account (masked)", "Receiver name and account (masked)", "Amount in ETB", "Transaction date", "Payment reason"],
    faq: "Rammis Bank receipts are PDFs at invoice.rammisbank.et/pdf?refNo={number}, the link in the receipt QR. Newer receipts print the same number as TNX-REF.",
  },
  // The seven below: from the manifest (notes, formats, evidence), llms.txt
  // and the fields each parser actually reads (src/lib/parsers/{code}.ts).
  awash: {
    body: (b) =>
      `Awash receipts are HTML pages at ${b.endpointFormat}. The share token has two parts: the Transaction ID written in base 36, then a second segment issued by Awash's server, so cheki needs the whole link from the SMS and never builds one. An unknown token answers HTTP 200 with a "Receipt not found" page. cheki reads the labelled fields from Awash's own page and returns the same JSON shape as every other bank.`,
    fields: [
      "Transaction ID (YYMMDDHHMM plus a 5-digit sequence on receipts from 2026)",
      "Sender name and account",
      "Receiver name and account (beneficiary, merchant and till number, or phone number, depending on the transaction type)",
      "Amount in ETB",
      "Transaction date and time",
      "Transaction type, reason and branch",
    ],
    faq: "Awash publishes each receipt as an HTML page at awashpay.awashbank.com:8225/-{token}, where the token is the Transaction ID in base 36 followed by a segment Awash's server issues. The share link comes in the SMS Awash sends after every transaction.",
  },
  cbebirr: {
    body: (b) =>
      `CBE Birr receipts are one-page PDFs titled "VAT Invoice/ Customer Receipt", served at ${b.endpointFormat}. The receipt number (TID) and the payer's phone must match: a pair that does not match, or an unknown receipt number, answers HTTP 200 with an empty "Auto Receipt" page, which cheki reports as could not confirm, never as fake. The QR at the bottom right of the receipt is that same link. Phone numbers are printed in full on the PDF; cheki masks them. The time has no offset and is Addis Ababa time.`,
    fields: [
      "Receipt number and order ID",
      "Debit account: the payer's phone and name (phone masked by cheki)",
      "Credit account and receiver name (a wallet number masked by cheki, or a masked bank account)",
      "Amount, service charge, VAT and total paid amount, and the amount in words",
      "Transaction date and time (Addis Ababa time)",
      "Transaction status, payment reason and payment channel",
    ],
    faq: "CBE Birr returns each receipt as a one-page PDF (VAT Invoice/ Customer Receipt) from cbepay1.cbe.com.et/aureceipt, looked up by the receipt number plus the payer's phone. The receipt QR holds the same link.",
  },
  siinqee: {
    body: (b) =>
      `Siinqee receipts are pages at ${b.endpointFormat}, keyed by the 16-character reference the SMS prints after "Ref:". The page reads "Customer Receipt" and "Transaction is successful!". cheki reads it as HTML, or as a PDF if Siinqee serves one, and calls it verified only with that line and the exact, case-sensitive reference asked for. Another verifier reports that each receipt link opens about five times, so cheki fetches once per check and never retries. Accounts arrive masked by Siinqee.`,
    fields: [
      "Reference No (16 characters, letter case matters)",
      "Payer name and account (masked by Siinqee)",
      "Receiver name and account (masked by Siinqee)",
      "Transferred amount, charge, VAT and total amount",
      "Transaction date and currency",
      "Transaction description",
    ],
    faq: "Siinqee Bank publishes each receipt as a page at receipts.siinqeebank.com:871/generate/{reference}, keyed by the case-sensitive reference after \"Ref:\" in the SMS. cheki reads it as HTML or PDF; account numbers are masked by Siinqee.",
  },
  ebirr: {
    body: (b) =>
      `eBirr receipts are HTML pages at ${b.endpointFormat}: the tenant names the partner (nib, wegagen, ahadu, kaafimf or coopay) and the token names the receipt. An unknown token still answers HTTP 200 with eBirr's "Not Found Page", which cheki reports as not found. cheki reads both eBirr layouts, the label-and-value table and the bilingual receipt page. Links on transactioninfo.ebirr.com only open on Ethiopian networks, so cheki hands them back to open on a phone.`,
    fields: ["Reference or transaction ID", "Sender name and account", "Receiver name and account", "Amount in ETB", "Transaction date", "Transaction status"],
    faq: "eBirr publishes shared receipts as HTML pages at receipt.ebirr.com/{tenant}/{token}, one host for every partner bank. An unknown token returns eBirr's Not Found Page.",
  },
  wegagen: {
    body: (b) =>
      `Wegagen shares a receipt as a link (transinfo.wegagenbanksc.com.et:8183/?id=...) that opens its own receipt page. The data behind it is JSON from ${b.endpointFormat}, keyed by the 24-character share id: the 16-character Reference No, the first 4 digits of the account the record is filed under, the debit/credit flag and the transaction code. An unknown id answers HTTP 200 with "Transaction not found in Daily or History". cheki checks that the record's Reference No starts the share id and masks every account with Wegagen's own rule. The record carries no transaction status.`,
    fields: [
      "Reference No (16 characters, the start of the share id)",
      "Sender name and account (masked)",
      "Receiver name and account (masked)",
      "Amount and currency",
      "Transaction date (Addis Ababa)",
      "Payment method (for example Account To Account Transfer)",
    ],
    faq: "Wegagen returns JSON from transinfo.wegagenbanksc.com.et:8011/sms_wega/txn/{share id}, behind the :8183/?id= share link. The 24-character share id starts with the 16-character Reference No printed on the receipt.",
  },
  bunna: {
    body: (b) =>
      `Bunna's receipt link (online.bunnabanksc.com/receipt/#/{token}) opens a web app whose data is JSON from ${b.endpointFormat}. The token is opaque base64 (44 characters on the receipts seen so far) and sits after the # in the link; cheki never decodes or derives one. Bunna answers HTTP 200 either way: SUCCESS with the receipt, or FAILURE ("Something went wrong!") for an unknown or malformed token, which cheki reports as not confirmed. Bunna masks the account numbers itself and gives the date without a time.`,
    fields: [
      "Transaction ID",
      "Payer (debit account) name and account (masked by Bunna)",
      "Receiver (credit account) name and account (masked by Bunna)",
      "Amount and currency",
      "Transaction date (no time)",
      "Type of service, when Bunna fills it",
    ],
    faq: "Bunna Bank receipts are JSON from online.bunnabanksc.com/st_backend/api/v1/advice?data={token}, behind the online.bunnabanksc.com/receipt/#/ link and the receipt QR. Account numbers are masked by Bunna.",
  },
  zamzam: {
    body: (b) =>
      `ZamZam's receipt link (receipt.zamzambank.com.et/receipt/{id}) opens a web app whose data is JSON from ${b.endpointFormat}, keyed by the numeric receipt id at the end of the link (8 digits on the receipts seen so far), not the transaction reference printed on the receipt. An unknown id answers HTTP 200 with the body null. The record names one ZamZam account holder, and only sometimes the other side: cheki infers whether the holder paid or received from the record's debit/credit flag, and masks the full account number to the first digit and the last 4.`,
    fields: [
      "Transaction reference",
      "ZamZam account holder's name and account (masked by cheki)",
      "The other side's name, when ZamZam gives it",
      "Amount and currency",
      "Transaction date (no time)",
      "Transaction description (for example TELE BIRR OUT GOING)",
    ],
    faq: "ZamZam Bank receipts are JSON from receipt-backend.zamzambank.com.et/api/v1/invoice/{receipt id}, behind the receipt.zamzambank.com.et/receipt/ link. The record names the ZamZam account holder; cheki masks the account number.",
  },
};

// ─── Fake apps (CBE, Telebirr) ────────────────────────────────────
//
// "fake telebirr app download", "fake cbe app", "cbe clone app" and "cbe
// receipt generator pdf" are searched (Search Console, December 2026). The
// page answers the intent honestly: from the fraud guide (fake receipts that
// mimic the real app; SMS sender names are not authenticated), with the one
// check that settles it. It never names, links or describes a tool.

const FAKE_APP: Record<string, { section: BankSection; faq: BankFaq }> = {
  telebirr: {
    section: {
      id: "fake-app",
      heading: "Fake Telebirr apps, receipts and SMS",
      body: "Fake receipts are made to mimic the real telebirr app, and a text message can be sent under Telebirr's own sender name with a made-up transaction number: SMS sender names are not authenticated on most networks, so the fake lands in the same thread as real Telebirr messages. A success screen, a screenshot, a PDF or an SMS is never proof of payment.",
      bullets: [
        "Check every payment on Telebirr's official receipt page: transactioninfo.ethiotelecom.et/receipt/ followed by the transaction number (cheki opens it for you)",
        "Or, as the receiver, use Verify Payment in the telebirr app (Accounts, then Verify Payment)",
        "Compare the receiver, the amount and the date with what you expected before you hand anything over",
        "cheki does not offer, link to or describe any app that makes receipts: using one to fake a payment is fraud",
      ],
      link: { href: "/guides/payment-fraud-ethiopia#telebirr-sms-spoofing", text: "Fake Telebirr receipts and SMS spoofing" },
    },
    faq: { q: "Is there a fake Telebirr app?", a: "Fake receipts are made to look like the real telebirr app, and fake SMS can arrive under Telebirr's sender name. Neither is proof. Open Telebirr's official receipt page for the transaction number (transactioninfo.ethiotelecom.et/receipt/...), or use Verify Payment in the telebirr app, and check the receiver, the amount and the date there. cheki never offers an app that makes receipts." },
  },
  cbe: {
    section: {
      id: "fake-app",
      heading: "Fake CBE apps and receipt generators",
      body: "A cloned CBE app or a \"receipt generator\" draws a receipt or a success screen that looks like CBE's: fake receipts are made to mimic the real banking app, so the design proves nothing. A real CBE receipt is a record at mbreciept.cbe.com.et that cheki can read. A generated PDF or screenshot has no CBE record behind it, so when CBE does not know the Receipt ID, the payment is not confirmed.",
      bullets: [
        "Ask for the mbreciept.cbe.com.et link or the receipt QR, not a screenshot or a PDF",
        "Check it with cheki: the result is verified only when CBE's own record confirms it",
        "Compare the receiver, the amount and the date with what you expected",
        "cheki does not offer, link to or describe any app that makes receipts: using one to fake a payment is fraud",
      ],
      link: { href: "/guides/payment-fraud-ethiopia", text: "How to check if a receipt is fake: every fraud tactic and how to catch it" },
    },
    faq: { q: "Is there a fake CBE app or receipt generator?", a: "Cloned apps and receipt generators make screens and PDFs that look like CBE's, so a receipt's design proves nothing. Ask for the mbreciept.cbe.com.et link or the receipt QR and check it with cheki: a payment is verified only when CBE's own record confirms it. cheki never offers an app that makes receipts." },
  },
};

// ─── Fake receipts ────────────────────────────────────────────────

// Every live bank carries the fake-receipt section: "fake {bank} receipt" is
// searched for every bank, not only the five that once had a fraud page
// (BANKS_WITH_TOPIC_PAGES, whose old URLs 301 to this section).

function fakeReceipt(b: Bank): { section: BankSection; faq: BankFaq[] } {
  const s = b.shortName;
  return {
    section: {
      id: BANK_HEADING.fake.id,
      heading: BANK_HEADING.fake.text(s),
      body: `A fake ${s} receipt is one of three things: a forged ${b.responseType === "pdf" || b.responseType === "pdf-in-json" ? "PDF" : "receipt page"} with a made-up reference, a real receipt with the amount, name or date edited, or a genuine receipt from an earlier payment. Looking at it is not enough: if ${s} has no record of the reference, the payment is not confirmed. ${b.geoBlocked ? `Open ${s}'s official receipt page from cheki and compare what it shows with what you were told; cheki.et cannot confirm ${s} receipts itself until a local relay is live, and a receipt is verified only when ${s} itself confirms it.` : `cheki asks ${b.name}'s own receipt record and calls a receipt verified only when ${s} confirms it; then compare what ${s} shows with what you were told.`} Before you even check, these are warning signs:`,
      bullets: [
        `The reference does not fit ${s}'s format (see Reference number format above)`,
        `The amount, sender or receiver on the screenshot differs from what ${s}'s record shows: the screenshot was edited`,
        "The receipt is days or weeks old: a genuine receipt being reused for a new payment",
        "The sender pushes you to hand over the goods before you can check, or avoids a phone call",
        "A blurry screenshot or photo that is hard to read",
      ],
      link: { href: "/guides/payment-fraud-ethiopia", text: "How to check if a receipt is fake: every fraud tactic and how to catch it" },
    },
    faq: [
      {
        q: `How do I know if ${withArticle(s)} receipt is fake?`,
        a: `Check it against ${s}'s own record. ${b.geoBlocked ? `Paste the ${refNoun(b)} into cheki and open the official receipt page it gives you` : howToSubmit(b)}. If ${s} has no record of it, it is not confirmed, so do not accept it. If the record exists but the amount, sender or date differs from what you were shown, the screenshot was edited or the receipt belongs to another payment.`,
      },
      {
        q: `Can someone edit ${withArticle(s)} receipt screenshot?`,
        a: `Yes, in seconds, with any photo editor. The edited screenshot can look real, but ${s}'s record still shows the original amount, names and date. Never accept a screenshot on its own.`,
      },
      {
        q: `What should I do if ${withArticle(s)} receipt is fake?`,
        a: `Do not release the goods. Ask the sender to complete the payment, keep the fake receipt as evidence, and report intentional fraud to ${b.name} and the Ethiopian police.`,
      },
      {
        q: `Can the same ${s} receipt be used twice?`,
        a: `Yes, and it is a common trick: a genuine ${s} receipt ${b.geoBlocked ? "still opens on the official page" : "still checks out"} every time, because the payment really happened, once. Keep a record of every reference you accept, refuse one you have already used, and check that the date is the payment you expected, not an older one.`,
      },
      {
        q: `What should I check after ${b.geoBlocked ? "opening" : "verifying"} ${withArticle(s)} receipt?`,
        a: b.code === "zamzam"
          ? `That the ZamZam account holder on the record, and the side they are on, are the ones you expected, that the amount matches and that the date is this payment's. A real receipt for someone else's payment, or an older one, is still not your payment.`
          : `That the receiver is you (your name and your account), that the amount is the one you expected and that the date is this payment's, not an older one. A real receipt that paid someone else, or an older payment, is still not your payment.`,
      },
    ],
  };
}

// ─── Questions every live bank page answers ──────────────────────

/** Hosts of the bank's current receipt links, as people see them (no port). */
function receiptHosts(b: Bank): string[] {
  const hosts = (b.formats ?? [])
    .filter((f) => f.status === "current")
    .flatMap((f) => f.linkHosts ?? [])
    .map((h) => h.replace(/:\d+$/, ""));
  return [...new Set(hosts)];
}

/**
 * How a geo-blocked bank's receipt link reads: Telebirr's is host/receipt/
 * plus the transaction number; others follow their format's link template
 * (Berhan: host/ereceipt/{id}.pdf).
 */
function geoLinkShape(b: Bank, host: string): string {
  const link = primaryFormat(b)?.link;
  if (b.code === "telebirr" || !link) return `${host}/receipt/ followed by the transaction number`;
  return link.replace(/^https:\/\//, "").replace("{ref}", "{id}");
}

const orList = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);

/**
 * Siinqee's receipt host has not been fetched from cheki's server yet (its
 * manifest evidence), so its page does not promise a check from abroad.
 */
const NOT_SERVER_CHECKED = new Set(["siinqee"]);

function everyBankFaq(b: Bank): BankFaq[] {
  const s = b.shortName;
  const out: BankFaq[] = [];
  if (!b.geoBlocked && !NOT_SERVER_CHECKED.has(b.code)) {
    out.push({
      q: `Can I verify ${s} receipts from outside Ethiopia?`,
      a: `Yes. The check runs on cheki.et's server, which is not in Ethiopia, and ${s}'s receipt service answers it: unlike Telebirr and M-Pesa, ${s} is not geo-blocked. You need the same ${refNoun(b)} as anywhere else.`,
    });
  }
  const hosts = receiptHosts(b);
  // CBE has its own hand-written version; M-Pesa's host is an API, not a page people are sent.
  if (hosts.length > 0 && b.code !== "cbe" && b.code !== "mpesa") {
    out.push({
      q: `Is ${hosts[0]} ${s}'s real receipt site?`,
      a: b.geoBlocked
        ? `Yes. ${hosts[0]} is the official receipt page for ${s}: ${geoLinkShape(b, hosts[0])}, the link in the ${s} SMS. cheki only recognises ${s} receipt links on that exact host, and opens that official page for you. A link on any other address, however close the spelling, is not ${withArticle(s)} receipt link cheki recognises: treat it as suspect.`
        : `Yes. ${orList(hosts)} ${hosts.length > 1 ? "are the addresses" : "is the address"} ${s}'s receipt links use. cheki only recognises ${s} receipt links on ${hosts.length > 1 ? "those exact hosts" : "that exact host"}: paste the whole link into cheki to check it against ${s}'s record. A link on any other address, however close the spelling, is not ${withArticle(s)} receipt link cheki recognises: treat it as suspect.`,
    });
  }
  if (!b.geoBlocked) {
    out.push({
      q: `What if ${s}'s receipt service is down?`,
      a: `cheki checks every bank's receipt endpoint once a day and shows the result on its status page (cheki.et/status), and the API's GET /api/health reports each bank's reachability. When ${s} cannot be reached, cheki says the bank is unreachable rather than calling the receipt fake: the payment is simply not confirmed yet, so check again later before you hand anything over.`,
    });
  }
  out.push({
    q: `Is cheki part of ${b.name}?`,
    a: b.geoBlocked
      ? `No. cheki is an independent, open-source (MIT) receipt checker. For ${s}, it opens the official receipt page ${s} publishes for each transaction, where you check the details yourself. For help with the app, an account or a missing payment, contact ${b.name}.`
      : `No. cheki is an independent, open-source (MIT) receipt checker. It reads the public receipt record ${b.name} publishes for each transaction, so what it shows is ${s}'s own record. For help with the app, an account or a missing payment, contact ${b.name}.`,
  });
  return out;
}

/** The PDF question every bank with download steps answers. */
function pdfProofFaq(b: Bank): BankFaq {
  const s = b.shortName;
  return {
    q: `Is ${withArticle(s)} receipt PDF proof of payment?`,
    a: b.geoBlocked
      ? `Not on its own. A PDF or screenshot can be edited, or sent again for another order. Open the official receipt page for the transaction number and check the amount, the receiver and the date there.`
      : `Not on its own. A PDF or screenshot can be edited, or sent again for another order. Check the ${refNoun(b)} with cheki: the payment is confirmed only when ${s}'s own record shows it, with the amount, receiver and date you expected.`,
  };
}

// ─── The page's lead, freshness and structured data ──────────────

/**
 * The first sentence under the H1: the direct answer to "{bank} receipt
 * check", naming cheki. Geo-blocked wallets get the link-out version.
 */
export function leadAnswer(b: Bank): string | null {
  if (b.status !== "live") return null;
  const s = b.shortName;
  if (b.code === "cbe") {
    // "cbe receipt check" ranks #1-2 (Search Console, December 2026): keep the head term first.
    return "CBE receipt check, free and online: paste the mbreciept.cbe.com.et link or Receipt ID above, or scan the receipt QR, and cheki asks CBE's own record and shows the sender, receiver, amount and date. No signup, no account number.";
  }
  if (b.code === "telebirr") {
    // "telebirr receipt" is the page's biggest query (3,920 impressions, position 6.4,
    // Search Console 28 days to 2026-12-04): the head term leads the first paragraph.
    return "Telebirr receipt check, free: enter the transaction number above or scan the receipt QR, and cheki opens Ethio Telecom's official receipt page so you can check the amount, the receiver and the date yourself. No signup, no app.";
  }
  if (b.geoBlocked) {
    return `Check ${withArticle(s)} receipt for free with cheki: enter the ${refNoun(b)} above${b.code === "telebirr" ? " or scan the receipt QR" : ""}, and cheki opens ${s}'s official receipt page so you can check the amount, the receiver and the date yourself. No signup.`;
  }
  if (b.code === "ebirr") {
    // "ebirr code" and "ebirr ussd" outnumber receipt searches (Search Console, December 2026).
    return "Check an eBirr receipt for free with cheki: paste the receipt.ebirr.com link above, and cheki asks eBirr's own record and shows the sender, receiver, amount and date. Looking for the eBirr USSD code? It depends on the bank: *617# for Nib E-Birr, *841# for COOPay-Ebirr, *602# for Kaafi Ebirr and Wegagen Ebirr (see eBirr USSD codes by bank below).";
  }
  const primary = primaryFormat(b);
  const { needsAccount, needsPhone } = extraFieldNeeds(primary, b);
  const extra = needsAccount ? ` with the last ${accountDigitsFor(primary, b)} digits of the account on the receipt` : needsPhone ? " with the payer's phone, or scan the receipt QR" : "";
  return `Check ${withArticle(s)} receipt for free with cheki: enter the ${refNoun(b)} above${extra}, and cheki asks ${b.name}'s own record and shows ${whatItShows(b)}. No signup.`;
}

/**
 * The official receipt host, stated right under the lead (server-rendered,
 * above the checker): the CBE and Telebirr pages' hostname queries
 * ("mbreciept.cbe.com.et", "transactioninfo.ethiotelecom.et") are among the
 * site's biggest in Search Console. `anchor` is the section further down
 * that explains the host in full.
 */
export interface OfficialHost {
  host: string;
  text: string;
  anchor: { id: string; text: string };
}

const OFFICIAL_HOSTS: Record<string, OfficialHost> = {
  telebirr: {
    host: "transactioninfo.ethiotelecom.et",
    text: "The official Telebirr receipt site is transactioninfo.ethiotelecom.et, run by Ethio Telecom: every receipt is at transactioninfo.ethiotelecom.et/receipt/ followed by the transaction number, the link in the Telebirr SMS. It only opens on Ethiopian networks. A receipt link on any other address is not a Telebirr receipt.",
    anchor: { id: "transactioninfo", text: "What is transactioninfo.ethiotelecom.et?" },
  },
  cbe: {
    host: "mbreciept.cbe.com.et",
    text: "The official CBE receipt site is mbreciept.cbe.com.et (CBE's own spelling, \"reciept\"): the CBE mobile banking app shares every receipt as mbreciept.cbe.com.et/ followed by the Receipt ID, and the receipt QR holds the same link. A link on any domain that does not end in cbe.com.et is not CBE's.",
    anchor: { id: "mbreciept", text: "What is mbreciept.cbe.com.et?" },
  },
};

export function officialHost(b: Pick<Bank, "code" | "status">): OfficialHost | null {
  return b.status === "live" ? OFFICIAL_HOSTS[b.code] ?? null : null;
}

/**
 * When the bank pages' copy was last reviewed. Bump it with a content pass;
 * a bank's own endpoint change (endpointHistory) moves its date later.
 */
export const BANK_PAGES_REVIEWED = "2026-12-07";

const HISTORY_DATES = new Map((manifestData as BankManifestEntry[]).map((e) => [e.id, (e.endpointHistory ?? []).map((h) => h.date)]));

export function bankPageUpdated(b: Pick<Bank, "code">): string {
  const dates = (HISTORY_DATES.get(b.code) ?? []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  return [BANK_PAGES_REVIEWED, ...dates].sort().at(-1)!;
}

/**
 * The page's JSON-LD, every block built from what the page shows: the
 * WebPage (H1, meta description, the visible "Updated" date), the FAQPage
 * (the visible FAQ list, one to one), the breadcrumb, and a HowTo from the
 * visible "How to verify X receipt, step by step" list.
 */
export function bankPageJsonLd(b: Bank, faq: BankFaq[]): Record<string, unknown>[] {
  const url = `${SITE}/banks/${b.code}`;
  const blocks: Record<string, unknown>[] = [
    {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "@id": url,
      url,
      name: `${b.shortName} Receipt Check`,
      description: b.seo.description,
      inLanguage: "en",
      dateModified: bankPageUpdated(b),
      isPartOf: { "@id": WEBSITE_ID },
      publisher: { "@id": ORGANIZATION_ID },
      about: { "@type": "Organization", name: b.name },
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE}/` },
        { "@type": "ListItem", position: 2, name: "Banks", item: `${SITE}/banks` },
        { "@type": "ListItem", position: 3, name: b.shortName, item: url },
      ],
    },
  ];
  if (b.status === "live" && b.howToVerify.length > 0) {
    blocks.push({
      "@context": "https://schema.org",
      "@type": "HowTo",
      name: BANK_HEADING.howToVerify.text(b.shortName),
      step: b.howToVerify.map((text, i) => ({ "@type": "HowToStep", position: i + 1, text })),
    });
  }
  return blocks;
}

// ─── Assembly ─────────────────────────────────────────────────────

const normQ = (q: string) => q.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The key two FAQs share when they ask the same thing in other words. The
 * folded pages each asked "is it free?", "do I need an account number?" and
 * "why does it fail?" in their own phrasing ("Does CBE charge for receipt
 * verification?", "Is CBE receipt verification free?", "Is checking CBE
 * payments free?"), so de-duplicating by wording alone left three answers to
 * one question on the page and in the FAQPage JSON-LD. The first one (the
 * manifest's, when it has one) is kept.
 */
export function faqTopic(q: string): string {
  if (/^(?:is|does)\b.*\b(?:free|charge)\b/i.test(q)) return "topic:free";
  if (/^(?:do i need|does .+ (?:verification )?require) (?:an|the) account number\b/i.test(q)) return "topic:account-number";
  if (/^why does .+ verification (?:sometimes )?fail\b/i.test(q) || /^why doesn't cheki(?:\.et)? check .+ receipts itself\b/i.test(q)) return "topic:fails";
  return normQ(q);
}

export interface BankPageContent {
  /** Sections after the built-in ones, in page order, never repeating a built-in heading. */
  sections: BankSection[];
  /** Every FAQ on the page, manifest first, one per question (faqTopic): the visible list and the FAQPage JSON-LD. */
  faq: BankFaq[];
}

/** True when the bank's extra sections explain geo-blocking, so the page does not say it twice. */
export function hasGeoSection(content: Pick<BankPageContent, "sections">): boolean {
  return content.sections.some((s) => s.id === BANK_HEADING.geoBlocking.id);
}

export function bankPageContent(b: Bank): BankPageContent {
  // The SWIFT code is reference info every bank page with a confirmed code
  // carries, live or not; it goes last so receipt questions lead.
  const swift: BankFaq[] = b.swift ? [swiftFaq(b.name, b.shortName, b.swift)] : [];
  if (b.status !== "live") return { sections: [], faq: [...b.faq, ...swift] };

  const verify = VERIFY_BY_HAND[b.code] ?? generatedVerify(b);
  const check = checkPayment(b);
  const howto = HOWTO_EXTRA[b.code] ?? { sections: [], faq: [] };
  const format = RECEIPT_FORMAT[b.code];
  const fake = fakeReceipt(b);
  const download = RECEIPT_DOWNLOAD[b.code];

  const formatSection: BankSection[] = format
    ? [{ id: BANK_HEADING.format.id, heading: BANK_HEADING.format.text(b.shortName), body: format.body(b), bullets: format.fields }]
    : [];
  const formatFaq: BankFaq[] = format ? [{ q: `What format does ${b.shortName} use for receipts?`, a: format.faq }] : [];

  const seen = new Set(builtInHeadings(b).map((h) => h.toLowerCase()));
  const fakeApp = FAKE_APP[b.code];
  const sections = [...howto.sections, ...(download ? [download.section(b)] : []), ...verify.sections, ...check.sections, ...formatSection, fake.section, ...(fakeApp ? [fakeApp.section] : [])].filter((sec) => {
    const key = sec.heading.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const seenQ = new Set<string>();
  const downloadFaq = download ? [...download.faq, pdfProofFaq(b)] : [];
  const faq = [...b.faq, ...verify.faq, ...howto.faq, ...downloadFaq, ...check.faq, ...formatFaq, ...fake.faq, ...(fakeApp ? [fakeApp.faq] : []), ...everyBankFaq(b), ...swift].filter((f) => {
    const key = faqTopic(f.q);
    if (seenQ.has(key)) return false;
    seenQ.add(key);
    return true;
  });

  return { sections, faq };
}
