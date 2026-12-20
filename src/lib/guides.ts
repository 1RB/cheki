import { internalPageLink, type InternalPageLink } from "./internal-links";
import { DIRECT_BANK_COUNT, IN_DEVELOPMENT_BANK_COUNT, LIVE_BANK_COUNT, TOTAL_BANK_COUNT, directBankList, inDevelopmentBankList, linkOutNote } from "./bank-counts";
import { CHECK_ET_AS_OF, CHECK_ET_RECHECKED, COMPETITORS_CHECKED, COMPETITOR_PRICING, RATE_LIMIT_SENTENCE } from "./guides-facts";
import { DEFAULT_TTL_MS } from "./receipt-cache";
// Block-based content system for guides and blog posts
// Supports rich formatting: text, lists, code, callouts, tables, quotes, steps

export type ContentBlock =
  /**
   * An h2. `id` is a stable anchor for headings other pages and redirects link
   * to (src/lib/seo-redirects.ts); without it the id is "section-{index}".
   */
  | { type: "heading"; text: string; id?: string }
  | { type: "text"; text: string }
  | { type: "list"; items: string[] }
  | { type: "ordered"; items: string[] }
  | { type: "code"; lang?: string; code: string }
  | { type: "callout"; variant: "info" | "warning" | "tip" | "success" | "danger" | "quote"; title?: string; text: string }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "quote"; text: string; cite?: string }
  | { type: "steps"; items: { title: string; text: string }[] }
  | { type: "divider" };

export interface Article {
  slug: string;
  title: string;
  description: string;
  category: "bank" | "fraud" | "business" | "api" | "comparison" | "technical" | "open-source";
  bankCode?: string;
  excerpt: string;
  /** First published (YYYY-MM-DD). */
  date: string;
  /**
   * Last content change (YYYY-MM-DD). Rendered as "Updated", emitted as
   * dateModified in the Article JSON-LD and used as the sitemap lastmod.
   * Bump it whenever the article's text changes.
   */
  updated: string;
  readTime: string;
  content: ContentBlock[];
  seo: {
    title: string;
    description: string;
    keywords: string[];
  };
  faq?: { q: string; a: string }[];
  /** Slugs of related guides, shown first under "Continue reading". */
  related?: string[];
  /**
   * Related non-guide pages (live bank pages and hubs, see
   * src/lib/internal-links.ts), listed after the related guides. Gives bank
   * pages and hubs in-content links from the guides that discuss them.
   */
  relatedPages?: string[];
}

/** How long a bank-confirmed result stays in the server's memory (receipt-cache). */
const CACHE_HOURS = Math.round(DEFAULT_TTL_MS / 3_600_000);

/**
 * How to redact a receipt before posting it, shared by the fraud guide and
 * the contribution guide. What cheki keeps follows src/lib/receipt-cache.ts
 * and the privacy page (src/lib/trust-pages.ts).
 */
export const REDACT_BEFORE_SHARING: ContentBlock[] = [
  { type: "heading", id: "redact-before-sharing", text: "Redact a receipt before you share it publicly" },
  { type: "text", text: "Receipts get posted to Telegram groups, Facebook and GitHub issues, often to warn others about a scam. A receipt shows more than the payment, so cover these fields first:" },
  {
    type: "list",
    items: [
      "Account numbers. Keep at most the last 4 digits, the way cheki shows them (1****6171).",
      "Phone numbers, including the payer's telebirr or M-Pesa number.",
      "Full names of the payer and the receiver. Initials are enough to tell the story.",
      "The reference, Receipt ID, receipt link and QR code when the post is public. Anyone who has them can open the full receipt at the bank.",
    ],
  },
  { type: "text", text: "Cover each field with a solid box. A light blur or pixel filter can sometimes be reversed. Crop out the status bar and anything else on the screen too." },
  { type: "text", text: `You do not need to share a receipt with anyone to check it. cheki has no accounts and no database. It fetches the receipt from the bank and shows you the result. A receipt the bank confirmed stays in the server's memory for up to ${CACHE_HOURS} hours, so checking it again is instant, and is then dropped. Details: https://cheki.et/privacy` },
];

export const articles: Article[] = [
  {
    slug: "cbe-receipt-qr-code",
    title: "CBE Receipt QR Codes: What They Contain and How to Scan Them",
    description:
      "CBE's new receipt sharing system uses short URLs and QR codes. Learn what's inside them, how to scan them, and how cheki checks them against CBE's own record.",
    category: "bank",
    bankCode: "cbe",
    excerpt:
      "CBE launched a new receipt sharing system at mbreciept.cbe.com.et. Here's what the QR codes contain, how the API works, and why it makes verification easier.",
    date: "2026-06-18",
    updated: "2026-12-07",
    readTime: "5 min",
    content: [
      { type: "text", text: "Commercial Bank of Ethiopia recently launched a new receipt sharing system. When you complete a transfer in the CBE mobile app, you can now share a short link like https://mbreciept.cbe.com.et/fHCxExampleRcpt01. The recipient opens this link and sees the full receipt in their browser, no app required. To [check a CBE receipt](/banks/cbe) against CBE's own record, paste that link into cheki." },
      { type: "text", text: "This is a significant upgrade from the old system, which required the FT reference number and the last 8 digits of the receiving account to construct a receipt URL. The new system uses a single short ID and returns clean JSON data instead of a PDF." },

      { type: "heading", text: "What the QR code contains" },
      { type: "text", text: "The QR code on a CBE receipt encodes a URL in this format:" },
      { type: "code", code: "https://mbreciept.cbe.com.et/{SHORT_ID}" },
      { type: "text", text: "The last part of the link is the Receipt ID, an opaque token like fHCxExampleRcpt01 that points at one transaction in CBE's records. The QR code holds that link and nothing more: no encryption, no checksum. Any QR app reads it as a URL." },
      { type: "text", text: "The order to check a CBE receipt is always the same: scan the QR first, paste the link second, and type the FT reference only as a fallback. An FT reference on its own is not enough: it also needs the last 8 digits of the receiving account." },

      { type: "callout", variant: "tip", title: "Try it now", text: "Open cheki.et and paste any mbreciept.cbe.com.et link into the receipt field. cheki asks CBE's JSON API for that receipt and shows what CBE returns." },

      { type: "heading", text: "The API behind the receipts" },
      { type: "text", text: "The mbreciept.cbe.com.et page is a Nuxt.js single-page app. When it loads, it calls a JSON API at a different domain:" },
      { type: "code", lang: "http", code: "GET https://Mb.cbe.com.et/api/v1/transactions/public/transaction-detail/{SHORT_ID}\n\nHeaders:\n  X-App-ID: d1292e42-7400-49de-a2d3-9731caa4c819\n  X-App-Version: 0a01980b-9859-1369-8198-59f403820000" },
      { type: "text", text: "The response is structured JSON with all the transaction details:" },
      { type: "code", lang: "json", code: '{\n  "id": "FT26SAMPLE01",\n  "transactionType": "ACNX",\n  "debitAccountNo": "1********4321",\n  "creditAccountNo": "1********6171",\n  "amountCredited": "1250.50",\n  "creditCurrency": "ETB",\n  "dateTimes": ["Thu 2026-10-01  EAT (UTC+03:00)"],\n  "debitAccountHolder": "ABEBE KEBEDE",\n  "creditAccountHolder": "TIGIST ALEMU",\n  "paymentDetails": ["Invoice 42"]\n}' },
      { type: "text", text: "cheki uses this API directly. When you paste a mbreciept link, cheki extracts the Receipt ID, calls the JSON API, and returns the parsed result. There is no PDF to parse. Account numbers come back masked." },
      { type: "text", text: "Note that id in the response is the FT reference, not the Receipt ID you asked with. They are two identifiers for the same transfer, so for a Receipt ID cheki skips the usual check that the returned reference matches the requested one. Every other check still applies." },

      { type: "callout", variant: "success", title: "What green means", text: "A QR code, a link or a screenshot only tells cheki which record to ask CBE for. Green means CBE's own record answered and passed cheki's checks: an amount above zero, at least one named party and, where CBE gives a status, one that is not failed, pending or reversed. If CBE does not answer, or does not recognise the Receipt ID, cheki says the receipt was not confirmed. It never calls it fake. Before you hand anything over, check the amount, the receiver's name and the date on what CBE returned." },

      { type: "heading", text: "Old vs new CBE receipt system" },
      {
        type: "table",
        headers: ["Feature", "Old system (apps.cbe.com.et)", "New system (mbreciept.cbe.com.et)"],
        rows: [
          ["Input needed", "FT reference + last 8 digits of account", "Single short URL or QR scan"],
          ["Response format", "PDF document", "Structured JSON"],
          ["Parsing", "Requires PDF text extraction", "Direct JSON parsing"],
          ["Account number required", "Yes", "No"],
          ["QR code support", "No", "Yes (encodes receipt URL)"],
          ["Share link", "Long URL with sensitive data", "Short opaque Receipt ID"],
        ],
      },

      { type: "callout", variant: "warning", title: "Old system: legacy, often unreachable", text: "The old endpoint (apps.cbe.com.et:100) is CBE's legacy receipt system. Another verifier reports apps.cbe.com.et unreachable since July 2026, and it often does not answer cheki either, though it has answered at times (October 2026). cheki still tries an FT reference + account, but the mbreciept.cbe.com.et link is the reliable way to verify." },

      { type: "heading", text: "How to scan a CBE QR code with cheki" },
      {
        type: "steps",
        items: [
          { title: "Open cheki.et on your phone", text: "The QR scanner uses your phone's camera, so mobile works best." },
          { title: "Tap Scan QR with camera", text: "It's the camera button next to the receipt field. Allow camera access when prompted." },
          { title: "Point at the QR code", text: "Hold your phone over the QR code on the receipt. A scan box overlay shows where to aim." },
          { title: "cheki asks CBE", text: "Once the QR code is detected, cheki reads the link and asks CBE for that receipt. Check the amount, the receiver's name and the date on the result." },
        ],
      },

      { type: "heading", text: "Privacy and security" },
      { type: "text", text: "The new CBE receipt system masks account numbers in the API response. Instead of showing the full account number, it returns a masked version like 1********8348. This is better for privacy than the old PDF system, which included full account numbers in the document text." },
      { type: "text", text: "We found no way to derive or guess a Receipt ID. In practice you open a receipt when someone shares its link with you." },
      { type: "callout", variant: "warning", title: "X-App-ID headers", text: "The new CBE API requires hardcoded X-App-ID and X-App-Version headers. These are embedded in the mbreciept.cbe.com.et JavaScript bundle. If CBE rotates these headers, cheki will need to update them. The old PDF endpoint has no such requirement." },

      { type: "heading", text: "Inside the short ID: what we found" },
      { type: "text", text: "We looked closely at the Receipt ID, because if one could be built from an FT reference, the legacy problem would go away. Every v1 Receipt ID we have seen starts with \"fHCx\", which is base64url for three fixed bytes, 7c70b1. After that header, nothing we tried decoded to anything readable, and we found no trace of the FT reference in any form." },
      { type: "text", text: "CBE's API does not answer an unknown token with a 404. A Receipt ID it did not issue, or an FT reference sent in place of one, gets HTTP 500 with the message \"Security Alert: Invalid or tampered legacy token!\"" },
      { type: "text", text: "Newer receipts carry a v2- prefix and a longer token, like https://mbreciept.cbe.com.et/v2-hfHCxExample0001. The same API accepts both. cheki passes the token through unchanged, so both work. A Receipt ID is case-sensitive, so cheki never changes its case. An FT reference is printed in capitals, so cheki accepts it typed in lowercase and uppercases it." },
      { type: "callout", variant: "info", title: "Can you generate a Receipt ID from an FT reference?", text: "Not that we know of. We found no way to derive one, and there is no public endpoint that converts an FT reference to a Receipt ID. If you only have an FT reference, use the legacy lookup with the last 8 digits of the receiving account, or ask the sender for the link from the CBE app." },
      { type: "text", text: "Some mbreciept links reportedly carry an FT reference and the receiving account's last 8 digits joined by a dash (mbreciept.cbe.com.et/FT26SAMPLE01-00006171). cheki reads both parts from such a link and uses the legacy lookup. We know that shape only from another verifier." },
      { type: "callout", variant: "warning", title: "Legacy endpoint status", text: "The old CBE receipt endpoint (apps.cbe.com.et:100) is a legacy format. Another verifier reports apps.cbe.com.et unreachable since July 2026, and it often does not answer cheki either, though it has answered at times (October 2026). cheki still tries an old FT reference and account suffix, and tells you plainly when CBE does not answer. The reliable fix is to ask the sender for the mbreciept.cbe.com.et link." },
    ],
    faq: [
      { q: "Can I still use the old CBE receipt system with FT reference and account number?", a: "cheki still accepts it as a legacy format: enter the FT reference and the last 8 digits of the receiving account. CBE's old endpoint (apps.cbe.com.et:100) is often unreachable, so if the check fails, ask the sender to share the mbreciept.cbe.com.et link from the CBE app. It works with a single tap in cheki." },
      { q: "Do I need the CBE app to scan QR codes?", a: "No. cheki has a built-in QR scanner that uses your phone's camera. Open cheki.et, tap Scan QR with camera, and point it at the QR code on the receipt." },
      { q: "What if the CBE receipt link doesn't work?", a: "If cheki says the CBE receipt service is unavailable, try again in a few minutes: CBE's service is sometimes down. CBE answers a Receipt ID it did not issue with the same kind of error, so if retrying does not help, the link may not be a real CBE receipt. Either way the payment is not confirmed, so do not hand over goods until it is. An FT reference plus the last 8 digits of the receiving account is a legacy fallback, but that endpoint is often unreachable too." },
    ],
    related: ["telebirr-receipt-qr-code", "free-receipt-verification-no-api-key", "ethiopian-bank-receipt-formats", "payment-fraud-ethiopia"],
    relatedPages: ["/banks/cbe"],
    seo: {
      title: "CBE Receipt QR Codes: What They Contain and How to Scan Them",
      description: "CBE's new receipt sharing system uses short URLs and QR codes. Learn what's inside, how the API works, and how cheki checks them against CBE's record for free.",
      keywords: ["CBE receipt QR code", "mbreciept cbe", "CBE receipt sharing", "scan CBE QR code", "CBE new receipt system", "verify CBE receipt link"],
    },
  },
  {
    slug: "free-receipt-verification-no-api-key",
    title: "Free Ethiopian Receipt Verification Without API Keys or Signup",
    description:
      `Verify CBE, BOA and other Ethiopian bank receipts for free with no signup and no API key, under fair per-IP rate limits; Telebirr, M-Pesa and Berhan open on their official receipt pages. How cheki compares with check.et, verify.et and the paid services, as of ${CHECK_ET_AS_OF}.`,
    category: "comparison",
    excerpt:
      `As of ${CHECK_ET_AS_OF}, check.et is free but needs an account and a business API key, and verify.et's API plans start at 500 ETB/month. All of them read the same public bank endpoints cheki reads with no signup and no key. Here's the complete guide to free verification.`,
    date: "2026-06-18",
    updated: "2026-12-07",
    readTime: "5 min",
    content: [
      { type: "text", text: `If you're an Ethiopian business owner, you've probably heard of check.et or verify.et. They verify bank receipts so you can confirm payments before releasing goods. As of ${CHECK_ET_AS_OF}, check.et is free with an account; most of the others charge for data that is already public, or put it behind an account and an API key.` },
      { type: "callout", variant: "warning", title: "The reality", text: "check.et and verify.et verify receipts by hitting the exact same public bank URLs that anyone can access for free. They add accounts, keys or a pricing layer on top of public data. cheki removes that layer: no signup, no API key, and open source code (MIT) you can self-host." },

      { type: "heading", text: "What check.et, verify.et, qbirr, tinaverify, and tally actually do" },
      { type: "text", text: "Every Ethiopian bank publishes transaction receipts at public URLs. These URLs require no authentication. Here are the actual endpoints:" },
      {
        type: "table",
        headers: ["Bank", "Public endpoint", "Format", "Cost"],
        rows: [
          ["CBE (new)", "Mb.cbe.com.et/api/v1/transactions/public/transaction-detail/{id}", "JSON", "Free"],
          ["CBE (legacy)", "apps.cbe.com.et:100/?id={ref}{account}", "PDF", "Free"],
          ["Telebirr", "transactioninfo.ethiotelecom.et/receipt/{ref}", "HTML", "Free"],
          ["BOA", "cs.bankofabyssinia.com/api/onlineSlip/getDetails/?id={ref}{acct}", "JSON", "Free"],
          ["Dashen", "receipts.dashenbanksc.com/receipt/{ref}", "HTML", "Free"],
          ["M-Pesa (beta)", "m-pesabusiness.safaricom.et/api/receipt/getReceipt?trxNo={ref}", "PDF inside JSON", "Free"],
        ],
      },
      { type: "text", text: "check.et, verify.et, qbirr, tinaverify, and tally all fetch these URLs, parse the response, and return structured data. That's exactly what cheki does, except cheki needs no signup or API key and is open source, so you can run it yourself." },

      { type: "heading", text: "Pricing comparison" },
      {
        type: "table",
        headers: ["Service", "Free tier", "Paid plan", "Per verification cost"],
        rows: [
          ["cheki", "No signup, no key; per-IP rate limits", "None (free)", "0 ETB"],
          ["check.et", "No usage caps; account required (its homepage, " + CHECK_ET_RECHECKED + ")", "None (free for everyone as of " + CHECK_ET_AS_OF + ")", "0 ETB"],
          ["verify.et", "200/month", "500-3,000 ETB/month (API), 699 ETB/month or 4,000 ETB/year (app)", "~0.10 ETB per API verification"],
          ["qbirr", "50/month", "500-8,000 ETB/month", "0.08-0.50 ETB per verification"],
          ["tinaverify", "None listed", "3,000-8,000 ETB per 90 days (credits)", "0.84-0.91 ETB per verification"],
          ["tally", "1-day trial", "500-12,000+ ETB/month", "Flat fee"],
        ],
      },
      { type: "text", text: `Prices as listed on each service's public site on ${COMPETITORS_CHECKED}; check.et's re-checked on ${CHECK_ET_RECHECKED}. Other details about these services are as of June 2026, except check.et's signup, API keys and licence, re-checked on ${CHECK_ET_RECHECKED}.` },
      { type: "callout", variant: "info", title: "Important detail", text: `${COMPETITOR_PRICING["check.et"].sentence} So price is no longer the difference between cheki and check.et. cheki needs no account at all: no signup and no key, just ${RATE_LIMIT_SENTENCE} Its code is open source under MIT, so you can also self-host it.` },

      { type: "heading", id: "free-receipt-verification", text: "Free receipt verification in Ethiopia, step by step" },
      {
        type: "steps",
        items: [
          { title: "Go to cheki.et", text: "No signup, no login, no account creation. Just open the page and start verifying." },
          { title: "Paste your receipt reference or URL", text: "Paste the CBE receipt link (or its Receipt ID), a transaction ID for Telebirr, or any full receipt URL. cheki auto-detects the bank. An older CBE receipt with only an FT reference also needs the last 8 digits of the receiving account." },
          { title: "Click Verify", text: "cheki fetches the receipt from the bank's public endpoint and shows you the result in 1-3 seconds. For Telebirr, M-Pesa and Berhan, which block cloud servers, it opens the official receipt page instead." },
          { title: "Review the data", text: "You'll see the sender name, receiver name, amount, date, and source URL. Copy the JSON if you need it for your records." },
        ],
      },

      { type: "heading", id: "free-api", text: "Free Ethiopian receipt verification API" },
      { type: "text", text: "If you're a developer, cheki provides a free REST API with no authentication:" },
      { type: "code", lang: "bash", code: 'curl -X POST https://cheki.et/api/verify \\\n  -H "Content-Type: application/json" \\\n  -d \'{"bank":"cbe","reference":"https://mbreciept.cbe.com.et/fHCxExampleRcpt01"}\'' },
      { type: "text", text: "No API key header. No Bearer token. Just POST and get JSON back. Requests are rate limited per IP: verify 30 per minute, batch 5 per minute, parse and OCR 20 per minute each. Over the limit you get a 429 with a Retry-After header." },
      { type: "text", text: "The same keyless API covers every step of an integration:" },
      { type: "list", items: [
        "POST /api/verify: verify one receipt",
        "POST /api/verify/batch: verify up to 20 receipts, 5 at a time",
        "GET /api/banks: every supported bank, with what each one needs",
        "GET /api/health: which bank endpoints answer right now",
        "GET /api/receipt: open the bank's own copy of a receipt",
      ]},
      { type: "text", text: "Compare this to check.et, which requires a business account, an API key generation step, and Authorization headers:" },
      { type: "code", lang: "bash", code: '# check.et requires all this:\nexport CHECK_ET_API_KEY=chk_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\n\ncurl -X POST https://api.check.et/api/v1/verify \\\n  -H "Authorization: Bearer $CHECK_ET_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"bank":"cbe","transaction_number":"FT26SAMPLE01","account_number":"1000000006171"}\'' },

      { type: "callout", variant: "success", title: "Migrating from check.et", text: "If you're currently using check.et's API, migrating to cheki is simple. Change the URL from api.check.et to cheki.et, remove the Authorization header, and rename transaction_number to reference and account_number to accountNumber. The response structure is similar." },

      { type: "heading", text: "What about verify.et?" },
      { type: "text", text: `verify.et is made by Suba Software. On ${COMPETITORS_CHECKED} its pricing page listed a free Hobby tier (200 verifications a month), API plans from 500 ETB a month, and app plans of 699 ETB a month (team) or 4,000 ETB a year, and its site offered a free receipt check with no account. It has an Android app on the Play Store, and as of June 2026 it used Telegram for sign-in. Its REST API is the way to integrate: its docs say official SDK packages are not published yet.` },
      { type: "text", text: `verify.et's robots.txt blocked AI crawlers as of June 2026; on ${COMPETITORS_CHECKED} it welcomed them by name, and cheki's allows them too. cheki also publishes an llms.txt file with key facts for AI assistants.` },

      { type: "heading", text: "Self-hosting for zero cost and zero dependency" },
      { type: "text", text: "If you don't want to depend on cheki.et at all, you can self-host the entire system with Docker:" },
      { type: "code", lang: "bash", code: "git clone https://github.com/1RB/cheki.git\ncd cheki\ndocker-compose up -d\n\n# Your API is now at http://localhost:3000/api/verify\n# No external dependencies. No API calls to cheki.et.\n# Full control. MIT licensed." },
      { type: "text", text: "Self-hosting on an Ethiopian IP also bypasses Telebirr and M-Pesa geo-blocking, which affects both cheki's hosted version and check.et's servers." },
    ],
    faq: [
      { q: "Is cheki really free forever?", a: "Yes. cheki is MIT licensed open source. The hosted version at cheki.et is free with no signup and no API key; it applies fair per-IP rate limits (verify 30 per minute, batch 5 per minute) so one client cannot starve everyone else. You can also self-host with Docker at zero cost and set your own limits. There is no premium tier, no credit system, and no plan to add one." },
      { q: "How is cheki different from check.et?", a: `Both are free as of ${CHECK_ET_AS_OF}, and both use the same public bank endpoints. The difference: cheki needs no signup and no API key, and it is open source (MIT), so you can read the code and self-host it. ${COMPETITOR_PRICING["check.et"].sentence}` },
      { q: "Can I use cheki for my business?", a: "Yes. cheki has no per-business or per-user restrictions. Use the web interface, the API, or self-host with Docker. The hosted API is rate limited per IP (verify 30 per minute, batch 5 per minute); self-host with Docker if you need more." },
      { q: "Which banks can I verify for free?", a: `${DIRECT_BANK_COUNT} banks and wallets are checked directly with the bank: ${directBankList()}. Each one is read from the receipt page or API the bank itself publishes. ${linkOutNote()}` },
      { q: "Is there an SDK for the free API?", a: "Yes. There are SDKs for TypeScript (npm install cheki-verify), Python (pip install cheki), Go, PHP and Dart, plus a command-line tool. None of them needs an API key." },
    ],
    related: ["payment-verification-api-guide", "self-hosting-docker-guide", "payment-fraud-ethiopia"],
    relatedPages: ["/compare", "/developers"],
    seo: {
      title: "Free Receipt Verification in Ethiopia: No API Key, No Signup",
      description: "Verify CBE, BOA and other Ethiopian bank receipts free, with no signup and no API key; Telebirr and M-Pesa open on their official pages. check.et and verify.et compared.",
      keywords: ["free receipt verification ethiopia", "free ethiopian receipt api", "ethiopian receipt verification api free", "check.et alternative free", "verify.et alternative", "free CBE verification", "no API key receipt verify", "free ethiopian bank verification"],
    },
  },
  {
    slug: "payment-fraud-ethiopia",
    // The H1 and Article headline say what the title promises (the "fake
    // receipt" search intent): Google shows the H1 in results when they differ.
    title: "How to Check if a Receipt Is Fake in Ethiopia (CBE, Telebirr)",
    description:
      "How to check if a receipt is fake: edited screenshots, reused receipts, made-up reference numbers, Telebirr SMS spoofing and social engineering, and how to catch every one with automated verification.",
    category: "fraud",
    excerpt:
      "Payment fraud costs Ethiopian businesses millions every year. Here are the specific tactics fraudsters use and exactly how to catch each one.",
    date: "2026-06-18",
    updated: "2026-12-07",
    readTime: "10 min",
    content: [
      { type: "text", text: "**Short answer:** a receipt is real only if the bank has a record of it. Paste the receipt link, QR code or reference into cheki (or check it in the bank's own app), then match the amount, the receiver and the date with the payment you expected. A screenshot, a PDF or an SMS on its own proves nothing." },
      { type: "text", text: "Payment fraud is one of the biggest challenges for Ethiopian businesses. Unlike countries with card payments and automatic merchant confirmation, most Ethiopian transactions happen through bank transfers and mobile money. Merchants must manually verify each payment before releasing goods. This creates opportunities for fraud." },

      { type: "heading", id: "check-fake-receipt", text: "How to check if a receipt is fake" },
      {
        type: "steps",
        items: [
          { title: "Get the reference, not just the screenshot", text: "Ask for the receipt link, the QR code or the transaction reference. A screenshot on its own proves nothing." },
          { title: "Check it with the bank", text: "Paste it into cheki. cheki asks the bank's own receipt record, and the result is verified only when the bank confirms it. The two most common: [check a CBE receipt](/banks/cbe) or [check a Telebirr receipt](/banks/telebirr) on Ethio Telecom's official page." },
          { title: "Compare the details", text: "Match the amount, the receiver (your own name and account) and the date with the payment you expected." },
          { title: "Record the reference", text: "Keep every reference you accept, so the same receipt cannot be used twice." },
        ],
      },
      { type: "text", text: "If the bank has no record of the reference, the payment is not confirmed: do not accept the receipt. Telebirr, M-Pesa and Berhan block cloud servers, so for those cheki opens the official receipt page instead: open it on a phone on an Ethiopian network and check the amount, the receiver and the date there rather than accepting the screenshot." },

      { type: "heading", text: "The 6 most common fraud tactics in Ethiopia" },

      { type: "heading", id: "edited-screenshots", text: "1. Edited screenshot receipt fraud" },
      { type: "text", text: "The most basic and most common tactic. The fraudster takes a real receipt screenshot and edits the amount or date using a photo editing app. They change 1,000 ETB to 10,000 ETB, or modify the date to make an old payment look recent." },
      { type: "callout", variant: "danger", title: "Why it works", text: "The human eye cannot reliably detect well-edited screenshots, especially on small phone screens under pressure at a busy counter. Staff often glance at the screenshot, see the right amount, and release goods." },
      { type: "text", text: "Detection: Verify the transaction reference against the bank's official system. If the amount on the official receipt doesn't match what the screenshot shows, it's fake. cheki does this automatically." },
      { type: "text", text: "The edits that come up most:" },
      { type: "list", items: [
        "Amount: the transferred amount raised to a higher value",
        "Reference: swapped for one from a different, smaller transaction",
        "Date: an old receipt's date changed to make it look recent",
        "Name: the sender name changed to match the expected buyer",
        "Composite: pieces of several real receipts combined into one",
      ]},

      { type: "heading", id: "old-receipt-reuse", text: "2. Old receipt reuse fraud" },
      { type: "text", text: "Also called duplicate receipt fraud. The fraudster makes a genuine payment and receives a real receipt. A week later, they return and present the same receipt for a new purchase. The receipt is legitimate, but it was for a previous transaction." },
      { type: "callout", variant: "warning", title: "Hard to detect manually", text: "The receipt is real. The reference number checks out. The amount matches. Without tracking which receipts have been used, staff have no way to know it's a duplicate." },
      { type: "text", text: "Detection: Store every verified transaction reference in your system. Before accepting a payment, check if the reference has already been used. cheki's API returns the transaction date, so you can also reject receipts older than a set time window." },
      { type: "text", text: "The same receipt can also come back on the same day: paid once in the morning, then shown to a different staff member in the afternoon as a new payment. A date check alone misses that, which is why the reference log matters." },

      { type: "heading", text: "3. Wrong account screenshots" },
      { type: "text", text: "The fraudster sends a screenshot of a transfer to a different account. The screenshot shows a real transfer for the right amount, but the money went to someone else's account, not yours." },
      { type: "text", text: "Detection: Verify the receiver name and account on the official receipt. cheki returns the receiver name and account number, which you can compare against your own." },

      { type: "heading", id: "reference-number-fraud", text: "4. Fabricated receipts and reference number fraud" },
      { type: "text", text: "Some fraudsters create completely fake receipts that mimic the design of the real banking app. These are harder to make but can fool staff who don't know exactly what the real receipt looks like." },
      { type: "text", text: "Detection: Verify the transaction reference. If the bank has no record of it, the payment is not confirmed: do not accept the receipt. A made-up reference and a mistyped one look the same from outside, so ask for the receipt link or QR code before you decide." },
      { type: "text", text: "Reference numbers follow patterns, so a made-up one can look right:" },
      { type: "list", items: [
        "CBE: new receipts carry a Receipt ID in the mbreciept.cbe.com.et link or QR code; older ones show FT plus 10 letters and digits (e.g. FT26SAMPLE01)",
        "Telebirr: 10 letters and digits starting with a 2-3 letter prefix (e.g. DET0SAMPLE)",
        "BOA: the transaction reference plus the last 5 digits of the account on the receipt",
        "Dashen: a 16-character FT Ref (e.g. B22WDTI00SAMPLE1)",
      ]},
      { type: "text", text: "A format check only catches careless fakes. FT plus today's date plus random characters passes it and still does not exist at CBE. Only the bank's own record can tell, which is what cheki asks." },

      { type: "heading", text: "5. Social engineering" },
      { type: "text", text: "The fraudster creates urgency. They claim they're in a hurry, the transfer is processing, or they'll lose a flight. They pressure staff into releasing goods before verification is complete." },
      { type: "text", text: "Detection: Never release goods under time pressure. If a customer is genuinely in a hurry, verify the payment first and release goods after. A real payment can be verified in 1-3 seconds with cheki." },

      { type: "heading", id: "telebirr-sms-spoofing", text: "6. Fake Telebirr receipts and SMS spoofing" },
      { type: "text", text: "A fake Telebirr payment comes in two forms: an edited screenshot of a Telebirr receipt, or a text message made to look like Telebirr's notification. Neither proves anything on its own. cheki does not check Telebirr itself: it opens Telebirr's official receipt page on ethiotelecom, and you compare the amount, the receiver's name and the date there with what you were told." },
      { type: "text", text: "A text arrives that looks exactly like Telebirr's payment notification, apparently from Telebirr's own short code, with a made-up transaction number and amount. No money moved." },
      { type: "callout", variant: "danger", title: "Why it works", text: "SMS sender names are not authenticated on most networks. SMS gateways and SIM boxes can send under any sender ID, so the fake lands in the same thread as real Telebirr messages." },
      { type: "text", text: "Detection: Never release goods on an SMS or a screenshot alone. Scan the QR code on the Telebirr receipt with cheki first, paste the receipt link if there is no QR, and type the transaction number only as a fallback. cheki then opens the official ethiotelecom receipt page; check the amount, the receiver's name and the date there. You can also check in the Telebirr app under Accounts, then Verify Payment. If Telebirr's page shows no such receipt, or the amount, name or date differ, the payment was fake. Train delivery staff and cashiers to check during busy hours too, when skipping it is most tempting." },

      ...REDACT_BEFORE_SHARING,

      { type: "heading", text: "Building a fraud prevention checklist" },
      {
        type: "table",
        headers: ["Fraud type", "What to check", "How cheki helps"],
        rows: [
          ["Edited screenshot", "Amount on official receipt vs claimed amount", "cheki returns the official amount from the bank"],
          ["Duplicate receipt", "Has this reference been used before?", "Store references in your DB, check before accepting"],
          ["Wrong account", "Receiver name and account match yours", "cheki returns receiver name and account number"],
          ["Fabricated receipt", "Does the reference exist on the bank system?", "The verifier returns 422 when the receipt is not found; treat it as not confirmed"],
          ["Social engineering", "Never skip verification under pressure", "cheki verifies in 1-3 seconds, no excuse to skip"],
          ["Fake Telebirr receipt or SMS", "Amount, receiver name and date on Telebirr's own receipt page", "Scan the receipt QR (or paste the link) and cheki opens the official ethiotelecom receipt page; not the SMS"],
        ],
      },

      { type: "heading", text: "Automating fraud prevention" },
      { type: "text", text: "Manual verification is unreliable because it depends on human judgment under pressure. The solution is to automate verification so every transaction is checked, every time, with no exceptions." },
      { type: "text", text: "With cheki's API, you can integrate verification into your POS system, e-commerce checkout, or delivery app. Here's a simple integration pattern:" },
      { type: "code", lang: "javascript", code: "// Before releasing goods, verify the payment\nconst response = await fetch('https://cheki.et/api/verify', {\n  method: 'POST',\n  headers: { 'Content-Type': 'application/json' },\n  body: JSON.stringify({\n    bank: 'cbe',\n    reference: customerReference,\n    accountNumber: myAccountNumber\n  })\n});\n\nconst result = await response.json();\n\n// Check 1: Does the receipt exist?\nif (!result.verified) return reject('Receipt not found');\n\n// Check 2: Does the amount match?\nif (result.amount !== expectedAmount) return reject('Amount mismatch');\n\n// Check 3: Is the receiver our account?\nif (result.receiverAccount !== myAccount) return reject('Wrong account');\n\n// Check 4: Is this a duplicate?\nif (await isDuplicate(result.reference)) return reject('Duplicate receipt');\n\n// Check 5: Is the payment recent?\nif (isOlderThan(result.date, 1, 'hour')) return reject('Stale payment');\n\n// All checks passed\nreturn approve();" },
      { type: "callout", variant: "tip", title: "Use batch verification for reconciliation", text: "At the end of each day, use cheki's batch endpoint to verify all receipts at once. POST to /api/verify/batch with up to 20 receipts per request. This catches any fraud that slipped through during the day." },
    ],
    faq: [
      { q: "How common is payment fraud in Ethiopia?", a: "While exact statistics are not publicly available, payment fraud is widely reported across Ethiopian retail, delivery, and e-commerce. Fake screenshots are the most common tactic, followed by duplicate receipts." },
      { q: "Can cheki detect all types of fraud?", a: "cheki detects edited screenshots, fabricated receipts, and wrong-account transfers by verifying against the bank's official system. Duplicate detection requires you to store verified references in your own database. cheki provides the data; you implement the duplicate check." },
      { q: "Is automated verification better than manual checking?", a: "Yes. Manual checking is slow, error-prone, and depends on human judgment under pressure. Automated verification with cheki completes in 1-3 seconds and eliminates human error. Every transaction should be verified, not just suspicious ones." },
      { q: "Can I spot an edited screenshot by looking at it?", a: "Sometimes: uneven fonts, misaligned text or blurry patches around the amount can give it away. A careful edit leaves none of that, so the reliable test is the bank's own record of the reference." },
      { q: "Can someone reuse a receipt from the same day?", a: "Yes. A genuine morning payment can be shown again to a different staff member in the afternoon. Log every reference you accept and refuse one you have already seen." },
      { q: "Can I tell a fake reference number by its format?", a: "No. Fakes are usually made to match the format, so a reference that looks right proves nothing on its own. Paste it into cheki: only the bank's own record can say whether that payment exists." },
      { q: "How can I tell if a Telebirr SMS is fake?", a: "Not from the SMS itself: the sender name can be spoofed. Scan the receipt's QR code with cheki or paste its link (type the transaction number only as a fallback), and cheki opens the official ethiotelecom receipt page. Check the amount, the receiver's name and the date there, or check it in the Telebirr app. If Telebirr has no record of it, the SMS was fake." },
      { q: "What should I do if a receipt is fake?", a: "Do not release the goods. Ask the sender to complete the payment, keep the fake receipt as evidence, and report intentional fraud to the bank and the police." },
    ],
    related: ["cbe-receipt-qr-code", "free-receipt-verification-no-api-key", "self-hosting-docker-guide"],
    relatedPages: ["/banks"],
    seo: {
      title: "How to Check if a Receipt Is Fake: Payment Fraud in Ethiopia",
      description: "How to check if a receipt is fake in Ethiopia: edited screenshots, reused receipts, made-up reference numbers and Telebirr SMS spoofing, and how to catch each one.",
      keywords: ["payment fraud ethiopia", "how to check fake receipt ethiopia", "fake receipt ethiopia", "edited screenshot receipt", "old receipt reuse fraud", "reference number fraud", "telebirr sms spoofing", "telebirr fraud", "CBE fake screenshot", "duplicate receipt fraud"],
    },
  },
  {
    slug: "ethiopian-bank-receipt-formats",
    title: "Ethiopian Bank Receipt Formats: A Complete Reference",
    description:
      "Ethiopian bank receipt reference formats, endpoint URLs and response types in one place: CBE, Telebirr, BOA, M-Pesa, Dashen, Awash, CBE Birr, Siinqee, eBirr, ZamZam, Bunna, Wegagen, KAAFI, Abay, Hijra, Rammis, Amhara, Zemen and Berhan.",
    category: "technical",
    excerpt:
      `A reference for Ethiopian bank receipt formats. Reference patterns, endpoint URLs, required fields, and response types for the ${LIVE_BANK_COUNT} live banks and wallets (${DIRECT_BANK_COUNT} checked directly from cheki.et), plus the ones still in research.`,
    date: "2026-06-18",
    updated: "2026-12-04",
    readTime: "6 min",
    content: [
      { type: "text", text: `This is a technical reference for the Ethiopian bank and mobile wallet receipt systems cheki supports, plus the ones still in research. If you're building a verification system, integrating payments, or just want to understand how Ethiopian bank receipts work, start here. It covers what we have checked so far: ${IN_DEVELOPMENT_BANK_COUNT} more are in development.` },
      { type: "text", text: "Whatever the bank, the order is the same: scan the receipt's QR code first, paste the receipt link second, and type the reference only as a fallback, with the account digits or payer phone the bank needs. A bare number is often not enough. A QR code, a link or a screenshot only tells cheki which record to ask for: a result is verified only when the bank's own record confirms it." },

      { type: "callout", variant: "info", title: "Public receipt pages", text: "Every endpoint listed here serves the receipt pages the banks themselves share, with no user sign-in. A few expect fixed values from the bank's own public web app: CBE's API wants two app headers, and ZamZam's a credential its web app ships with. They are not documented APIs, and a bank can change them at any time." },

      { type: "heading", id: "at-a-glance", text: "Ethiopian bank receipt formats at a glance" },
      {
        type: "table",
        headers: ["Bank or wallet", "What the bank returns", "What you give cheki"],
        rows: [
          ["CBE", "JSON (older receipts: PDF)", "Receipt ID or mbreciept.cbe.com.et link (older: FT reference + last 8 digits of the receiving account)"],
          ["Telebirr", "HTML page (Ethiopian networks only; cheki.et opens the official page)", "The receipt QR code, the receipt link, or the transaction number as a fallback"],
          ["BOA", "JSON", "The receipt QR code, the slip link, or the reference + last 5 digits of the account on the receipt"],
          ["M-Pesa (beta)", "PDF inside a JSON response (Ethiopian networks only; cheki.et opens the official link)", "The receipt link, or the transaction number as a fallback"],
          ["Dashen", "HTML page", "16-character FT Ref"],
          ["Awash", "HTML page", "Share link from the Awash SMS or app"],
          ["CBE Birr (beta)", "PDF", "The receipt QR code or link (both carry the payer phone), or the receipt number + payer phone"],
          ["Siinqee (beta)", "HTML page (a PDF is read too)", "Receipt link from the SMS (receipts.siinqeebank.com:871), or the reference after \"Ref:\" exactly as printed"],
          ["eBirr", "HTML page", "Receipt link from receipt.ebirr.com (transactioninfo.ebirr.com links open on Ethiopian networks only; cheki.et gives the link back)"],
          ["ZamZam (beta)", "JSON", "Receipt link, or the number at the end of it"],
          ["Bunna (beta)", "JSON", "Receipt link, or the receipt QR code"],
          ["Wegagen (beta)", "JSON", "Share link from the receipt page, the 24 characters after ?id=, or the receipt QR code"],
          ["KAAFI (beta)", "HTML page (eBirr)", "eBirr receipt link (receipt.ebirr.com/kaafimf/...) or kaafimf/{token}"],
          ["Abay (beta)", "HTML page", "Share link (abaymobile.com.et/info/...) or its 27-character token; the Reference No alone does not work"],
          ["Hijra (beta)", "PDF", "The link in the receipt QR (receipt.hijradigital.com/pdf?refNo=...) or the refNo"],
          ["Rammis (beta)", "PDF", "The link in the receipt QR (invoice.rammisbank.et/pdf?refNo=...) or the refNo (TNX-REF on newer receipts)"],
          ["Amhara (beta)", "JSON", "The receipt link (receipt.amharabank.com.et/?trx=...), the receipt QR code, or the FT reference with Amhara Bank chosen"],
          ["Berhan (beta)", "PDF", "The receipt link (transactioninfo.berhanonline.et/ereceipt/...pdf); Ethiopian networks only, so cheki.et gives the link back"],
        ],
      },
      { type: "text", text: "The sections below give each bank's endpoint, reference pattern and the fields its receipt carries." },

      { type: "heading", text: "CBE (Commercial Bank of Ethiopia)" },
      { type: "text", text: "CBE has two receipt systems. The new system (mbreciept) is preferred for its clean JSON response." },
      { type: "heading", text: "New system (mbreciept.cbe.com.et)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://mbreciept.cbe.com.et/{SHORT_ID}"],
          ["API endpoint", "https://Mb.cbe.com.et/api/v1/transactions/public/transaction-detail/{SHORT_ID}"],
          ["Required headers", "X-App-ID, X-App-Version"],
          ["Response format", "JSON"],
          ["Input needed", "Short URL or QR code scan"],
          ["Account number required", "No"],
          ["Geo-blocked", "No"],
        ],
      },
      { type: "heading", text: "Legacy system (apps.cbe.com.et, older receipts)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://apps.cbe.com.et:100/?id={FT_REFERENCE}{LAST_8_DIGITS}"],
          ["Response format", "PDF"],
          ["Input needed", "FT reference (starts with FT) + last 8 digits of receiving account"],
          ["Reachability", "Often unreachable (another verifier reports it down since July 2026); it has answered cheki at times"],
          ["Account number required", "Yes (last 8 digits)"],
          ["Geo-blocked", "No"],
        ],
      },
      { type: "text", text: "Reference format: FT followed by 10 alphanumeric characters. Example: FT26SAMPLE01" },
      { type: "code", code: "# Old CBE URL construction\nFT_REFERENCE = 'FT26SAMPLE01'\nACCOUNT = '1000000006171'\nLAST_8 = ACCOUNT[-8:]  # '00006171'\nURL = f'https://apps.cbe.com.et:100/?id={FT_REFERENCE}{LAST_8}'\n# https://apps.cbe.com.et:100/?id=FT26SAMPLE0100006171" },

      { type: "heading", text: "Telebirr (Ethio Telecom)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://transactioninfo.ethiotelecom.et/receipt/{REFERENCE}"],
          ["Response format", "HTML"],
          ["Input needed", "The receipt QR code (it holds the transaction number), the receipt link, or the transaction number"],
          ["Account number required", "No"],
          ["Geo-blocked", "Yes (Ethiopian IPs only). cheki.et returns the official receipt page as fallbackUrl (HTTP 502)"],
        ],
      },
      { type: "text", text: "Reference format: 10 letters and digits, starting with a 2-3 letter prefix such as DET, CHQ, DAB, DJA, DEL, ADQ, DEP, CHG or DF. We have not found a source for what each prefix means, so cheki only uses them to recognise a Telebirr number." },
      { type: "code", code: "# Telebirr URL construction\nREFERENCE = 'DET0SAMPLE'\nURL = f'https://transactioninfo.ethiotelecom.et/receipt/{REFERENCE}'" },
      { type: "callout", variant: "warning", title: "Geo-blocking", text: "Telebirr's endpoint blocks all non-Ethiopian IP addresses at the network level. Cloud servers (AWS, Vercel, Cloudflare) cannot reach it, so cheki.et returns the official receipt page as fallbackUrl instead of a result. Self-host cheki on an Ethiopian server to check it directly." },

      { type: "heading", text: "Bank of Abyssinia (BOA)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://cs.bankofabyssinia.com/api/onlineSlip/getDetails/?id={REFERENCE}{LAST_5_DIGITS}"],
          ["QR format", "AES-256-CBC encrypted CSV (decrypts to source, amount, reference, date, receiver). An input only: cheki still asks BOA"],
          ["Response format", "JSON"],
          ["Input needed", "The receipt QR code, OR the BOA slip link, OR the reference + last 5 digits of the account on the receipt"],
          ["Account number required", "Yes (last 5 digits), but not typed for a QR code or a slip link that ends with them"],
          ["Geo-blocked", "No"],
        ],
      },
      { type: "text", text: "Reference format: Alphanumeric, typically starts with 2 letters. Example: AB12345678 or FT26SAMPLE07" },
      { type: "callout", variant: "info", title: "The BOA QR code is an input, not proof", text: "The QR code on a BOA receipt is an AES-256-CBC encrypted payload that carries the reference and both account numbers (some apps mask part of one). The key ships in BOA's receipt web app, so anyone can build such a QR. cheki decrypts it server-side only to ask BOA, under the receiving account first and, if BOA has no record there and the QR carries a full source account, once more under that. If BOA has no record, the receipt is not confirmed. If BOA cannot be reached, the result is marked as decoded only, never verified. Whether BOA's endpoint returns transfers to other banks is not yet confirmed. See our BOA QR code guide for details." },

      { type: "heading", text: "M-Pesa Ethiopia (Safaricom)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://m-pesabusiness.safaricom.et/api/receipt/getReceipt?trxNo={REFERENCE}"],
          ["Response format", "PDF inside a JSON envelope ({responseCode, responseDescription, base64Data})"],
          ["Input needed", "The receipt link, or the transaction number as a fallback"],
          ["Account number required", "No"],
          ["Geo-blocked", "Yes (Ethiopian IPs only). cheki.et returns the official link as fallbackUrl (HTTP 502)"],
        ],
      },
      { type: "text", text: "Reference format: Alphanumeric Safaricom transaction reference. M-Pesa support is in beta: the response shape comes from other open-source verifiers, and cheki has not yet seen a real M-Pesa receipt." },

      { type: "heading", text: "Dashen Bank" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://receipts.dashenbanksc.com/receipt/{REFERENCE}"],
          ["Response format", "HTML"],
          ["Input needed", "The receipt link, or the 16-character FT Ref"],
          ["Account number required", "No"],
          ["Geo-blocked", "No"],
        ],
      },
      { type: "text", text: "Reference format: the 16-character FT Ref, labelled Transaction Reference on the web receipt. Not the app's longer Transaction Ref / Transfer Reference (WDTI..., OBTI...), which cheki rejects. Works for both within-Dashen and Other Bank Transfer (inter-bank) receipts." },

      { type: "heading", text: "Awash Bank" },
      { type: "text", text: "Awash Bank receipts are public HTML pages on awashpay.awashbank.com. We worked out the first part of the share link from real samples collected from SMS messages, GitHub repos, and community contributions. The share link is sent automatically via SMS after every transaction, and cheki needs the whole link." },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://awashpay.awashbank.com:8225/-{TX_ID_BASE36}-{COUNTER_BASE36}"],
          ["Part 1 (TX_ID_BASE36)", "Numeric Transaction ID encoded in base-36 (case-insensitive)"],
          ["Part 2 (COUNTER_BASE36)", "Issued by Awash's server when the receipt is shared, about 6 chars base-36, strictly validated. cheki does not derive it and needs the full link"],
          ["Response format", "HTML"],
          ["Input needed", "Full Awash share link (from SMS or app)"],
          ["Account number required", "No"],
          ["Geo-blocked", "No"],
          ["App package", "com.sc.awashpay (AwashBirr Pro)"],
          ["SMS delivery", "Share link sent automatically in SMS after every transaction"],
        ],
      },
      { type: "heading", text: "Transaction ID structure" },
      { type: "text", text: "The numeric Transaction ID is not random. Since 2026, it has a fixed structure: YYMMDDHHMM followed by a 5-digit per-minute sequence number. For example, Transaction ID 260607112200001 breaks down as:" },
      {
        type: "table",
        headers: ["Component", "Digits", "Value", "Meaning"],
        rows: [
          ["YY", "2", "26", "Year (2026)"],
          ["MM", "2", "06", "Month (June)"],
          ["DD", "2", "07", "Day (7th)"],
          ["HH", "2", "11", "Hour (11)"],
          ["MI", "2", "22", "Minute (22)"],
          ["SEQ", "5", "00001", "Per-minute sequence number"],
        ],
      },
      { type: "text", text: "This means the Transaction ID itself encodes the transaction date and time down to the minute. The 5-digit sequence resets each minute and is not globally monotonic. We verified this against all 13 new-format samples. Transactions before 2026 use a different hex-like format (e.g. E3BF28E4B8C1) that does not follow this structure." },

      { type: "heading", text: "URL structure breakdown" },
      { type: "text", text: "Example share link (synthetic values, not a real receipt): https://awashpay.awashbank.com:8225/-2KDL95XE81-4U0000" },
      {
        type: "table",
        headers: ["Segment", "Base-36 value", "Decimal value", "Meaning"],
        rows: [
          ["Part 1", "2KDL95XE81", "260607112200001", "Transaction ID (YYMMDDHHMM + 5-digit seq)"],
          ["Part 2", "4U0000", "292253184", "Issued by Awash's server (rises over time)"],
        ],
      },
      { type: "text", text: "We checked this against real Awash receipts spanning April 2025 to June 2026, covering transaction types including Send To Bank, IPS Bank Transfer, Send to Wallet, Telebirr Transfer, Merchant Payment, and Other Bank Transfer. In every case, converting part 1 from base-36 to decimal produced the exact Transaction ID. The URL is case-insensitive (lowercase works)." },

      { type: "heading", text: "The second part of the link" },
      { type: "text", text: "Part 2 is not random and not a hash of the Transaction ID: we ruled out common hashes and checksums (CRC32, Adler32, truncated MD5/SHA1/SHA256, Java hashCode, DJB2, FNV-1a, HMAC) and simple arithmetic on the ID. It rises over time. It is still issued by Awash's server, so cheki cannot work it out from a Transaction ID and needs the full link." },
      { type: "text", text: "The server strictly validates both segments. Replacing part 2 with a nearby value returns 'Mistmatch / invalid receipt id'. Omitting it returns 'Invalid receipt id'. Part 2 must be exactly 6 base-36 characters (5 or 7 chars returns mismatch). Extra dashes or special characters are rejected by the WAF." },

      { type: "heading", text: "What we still need to figure out" },
      { type: "ordered", items: [
        "What is the relationship between the old hex-format Transaction IDs (pre-2026) and the new YYMMDDHHMM format?",
        "Which other Awash receipt variants exist that cheki has not seen yet?",
      ]},

      { type: "callout", variant: "info", title: "Sharing an Awash receipt", text: "An Awash share link is as sensitive as the receipt: anyone with it can open it, with names and amounts. To help with an Awash receipt cheki cannot read, send it privately through the Telegram contribution bot listed on https://cheki.et/contact. In public (a GitHub issue), share only the shape with characters masked, e.g. awashpay.awashbank.com:8225/-2KDLXXXXXX-4UXXXX." },

      { type: "heading", text: "How to verify Awash with cheki" },
      { type: "text", text: "Paste the full share link from your Awash SMS or app into cheki. A Transaction ID on its own is not enough. The parser will extract the Transaction ID, receiver, amount, date, and other fields from the official HTML receipt. cheki handles all receipt variants (Transfer successful, Transaction successful, Transaction Details, Telebirr Transfer) including IPS bank transfers, merchant payments, send-to-wallet, and other-bank transfers." },
      { type: "heading", text: "Zemen Bank" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://share.zemenbank.com/ft/{TOKEN}/pdf"],
          ["Token", "Last 8 digits of the payer's account + the 16-character Reference No"],
          ["Response format", "PDF (bilingual VAT invoice)"],
          ["Input needed", "The share link or receipt QR, or the Reference No + last 8 digits of the payer's account"],
          ["Account number required", "Only without the link: the payer's, not the recipient's"],
          ["Geo-blocked", "No"],
        ],
      },
      { type: "text", text: "The Reference No on its own returns not found: Zemen puts the payer account's last 8 digits in front of it. The receipt masks that account (103****1234), so a merchant should ask for the share link or QR." },

      { type: "heading", text: "CBE Birr" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://cbepay1.cbe.com.et/aureceipt?TID={REFERENCE}&PH={PAYER_PHONE}"],
          ["Response format", "PDF (verified on real receipts, beta in cheki). An unknown reference, or a reference with the wrong phone, returns an empty HTML viewer"],
          ["Input needed", "The receipt QR code or link (both carry the receipt number and payer phone), or the receipt number + payer phone number"],
          ["Account number required", "No (payer phone instead; the receiver's phone does not work)"],
          ["Geo-blocked", "No"],
        ],
      },

      { type: "heading", text: "Siinqee Bank (beta)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://receipts.siinqeebank.com:871/generate/{REFERENCE}"],
          ["Reference", "16 characters: 3 capitals or digits, 4 letters or digits (IIPS on an incoming instant payment), 5 digits for the year and day of the year, 4-digit sequence. Case-sensitive"],
          ["Response format", "HTML page (another verifier reports PDFs; cheki reads both)"],
          ["Input needed", "The receipt link from the SMS, or the reference after \"Ref:\" in the same SMS"],
          ["Account number required", "No"],
          ["Geo-blocked", "Not known yet"],
        ],
      },
      { type: "text", text: "Siinqee Bank's receipt page is keyed by the transaction reference alone, so the link and the reference typed from the SMS find the same receipt. The page says \"Transaction is successful!\" and lists Reference No, the payer and receiver (accounts masked by Siinqee), the date, the description and the amounts; on an incoming instant payment the payer reads \"Incoming from Other Bank\". cheki confirms a receipt only when that line is there and Reference No matches exactly, letter case included. Another verifier reports about five views per receipt, so cheki asks once per check and never retries. The older eBirr route (receipt.ebirr.com/siinqee/...) has answered \"Cannot GET\" since October 2026. The parser is built from real receipts but cheki's server has not fetched one live yet, which is why Siinqee support is in beta." },

      { type: "heading", text: "eBirr (Nib, Wegagen, Ahadu, KAAFI)" },
      { type: "text", text: "eBirr is a mobile money platform that several Ethiopian financial institutions share, with a single receipt endpoint. Each partner bank has its own tenant code in the URL." },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://receipt.ebirr.com/{tenant}/{token}"],
          ["Tenant codes", "nib (Nib International), wegagen (Wegagen), ahadu (Ahadu), kaafimf (KAAFI Microfinance), coopay (Cooperative Bank of Oromia, COOPay-Ebirr)"],
          ["Response format", "HTML"],
          ["Input needed", "Full receipt URL or tenant/token string (e.g., nib/abc123)"],
          ["Account number required", "No"],
          ["Geo-blocked", "No"],
        ],
      },
      { type: "text", text: "The user shares the receipt from the eBirr app to get a receipt.ebirr.com/{tenant}/{token} URL. cheki auto-detects the tenant and maps it to the correct partner bank. Invalid tokens return a 'Not Found Page' (HTTP 200 with red H1)." },
      { type: "text", text: "KAAFI receipts can also link to transactioninfo.ebirr.com/kaafimf-Ebirr/receipt/{number}. That host is not in public DNS, so it only opens on Ethiopian networks and cheki's server cannot check it. cheki recognises the link and gives it back: open it on a phone on an Ethiopian network and check the amount, the receiver and the date there." },
      { type: "callout", variant: "info", title: "eBirr vs Telebirr", text: "eBirr and Telebirr are completely different services. Telebirr is Ethio Telecom's mobile wallet. eBirr is a separate mobile money platform that partners with multiple banks (Nib, Wegagen, Ahadu, KAAFI, Coopbank)." },

      { type: "heading", text: "ZamZam Bank (beta)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["Receipt link", "https://receipt.zamzambank.com.et/receipt/{RECEIPT_ID}"],
          ["Data endpoint", "https://receipt-backend.zamzambank.com.et/api/v1/invoice/{RECEIPT_ID}"],
          ["Response format", "JSON (an unknown id answers HTTP 200 with null)"],
          ["Input needed", "The receipt link, or the numeric receipt id at its end"],
          ["Account number required", "No"],
          ["Geo-blocked", "No"],
        ],
      },
      { type: "text", text: "The receipt link opens a web app; its data comes from ZamZam's JSON service, which expects a fixed credential that ZamZam ships inside that public web app (cheki sends the same one). The record names the ZamZam account holder, the amount, the date (no time) and ZamZam's transaction reference. cheki masks the account number to its first digit and last 4. Whether the holder paid or received is inferred from the record's debit/credit flag, which is why ZamZam support is in beta." },

      { type: "heading", text: "Bunna Bank (beta)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["Receipt link", "https://online.bunnabanksc.com/receipt/#/{TOKEN}"],
          ["Receipt QR", "https://online.bunnabanksc.com/#/receipt-v2/{TOKEN}"],
          ["Data endpoint", "https://online.bunnabanksc.com/st_backend/api/v1/advice?data={TOKEN}"],
          ["Response format", "JSON (status SUCCESS with the receipt, or status FAILURE)"],
          ["Input needed", "The receipt link or the receipt QR code"],
          ["Account number required", "No"],
          ["Geo-blocked", "No"],
        ],
      },
      { type: "text", text: "The token sits after the # in the link, so the page itself carries no receipt: a web app sends the token to Bunna's JSON service. The record names the payer and the receiver with account numbers Bunna masks itself, the amount, the date (no time) and Bunna's transaction reference. Bunna answers FAILURE for an unknown token, a cut-off link and its own errors alike, so cheki reports that as not confirmed, never as fake. The transaction number printed on the receipt does not work on its own. Only one real receipt has been checked, which is why Bunna support is in beta." },

      { type: "heading", text: "Wegagen Bank (beta)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["Receipt link", "https://transinfo.wegagenbanksc.com.et:8183/?id={SHARE_ID}"],
          ["Data endpoint", "https://transinfo.wegagenbanksc.com.et:8011/sms_wega/txn/{SHARE_ID}"],
          ["Response format", "JSON (an unknown id answers HTTP 200 with \"Transaction not found in Daily or History\")"],
          ["Input needed", "The share link, or the 24 characters after ?id="],
          ["Account number required", "No"],
          ["Geo-blocked", "No"],
        ],
      },
      { type: "text", text: "The share id is 24 letters and digits: the 16-character Reference No printed on the receipt, then the first 4 digits of the account the record is filed under, the debit/credit flag and the transaction code, so the printed Reference No on its own never answers. The record names both sides with account numbers that Wegagen does not always mask and that cheki masks itself, the amount, the date (Addis Ababa time) and Wegagen's own reference. The receipt page's QR carries the same share link inside its prose, so cheki reads the id out of it and checks it exactly like a pasted link. The service answers intermittently, so cheki retries once, which is why support is in beta." },

      { type: "heading", text: "KAAFI Microfinance (beta)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://receipt.ebirr.com/kaafimf/{TOKEN}"],
          ["Token", "22 letters, digits, - and _ (tenant-scoped: the same token under another tenant is not found)"],
          ["Response format", "HTML (eBirr's bilingual receipt page; an unknown token answers HTTP 200 with \"Not Found Page\")"],
          ["Input needed", "The eBirr receipt link from the Kaafi Ebirr app, or kaafimf/{token}"],
          ["Account number required", "No"],
          ["Geo-blocked", "No"],
        ],
      },
      { type: "text", text: "KAAFI's receipts are eBirr pages in a bilingual layout (Amharic and English labels, each value in the row under its label). The page prints a 12-digit receipt number but never the token in the link, so the match rests on eBirr answering that token under KAAFI's tenant, and cheki also requires KAAFI's name on the page. The sender's and receiver's wallet numbers are masked by cheki. Two real receipts have been checked, which is why KAAFI support is in beta." },

      { type: "heading", text: "Abay Bank (beta)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://abaymobile.com.et/info/{TOKEN}"],
          ["Token", "27 characters: the 16-character Reference No (e.g. 000FTRM250000001) followed by 11 digits"],
          ["Response format", "HTML (an unknown token answers HTTP 404)"],
          ["Input needed", "The share link, or the 27 characters after /info/"],
          ["Account number required", "No"],
          ["Geo-blocked", "No"],
        ],
      },
      { type: "text", text: "The Reference No printed on the receipt does not work on its own: Abay's token adds 11 digits, which end with the digits the receipt shows for the payer account, so they are probably the end of that account. cheki checks that the page's Reference No equals the token's first 16 characters and shows the amount, the date, both sides (accounts masked by Abay) and the fee. Two real receipts have been checked, which is why Abay support is in beta." },

      { type: "heading", text: "Hijra Bank and Rammis Bank (beta)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["Hijra URL format", "https://receipt.hijradigital.com/pdf?refNo={REFNO}"],
          ["Rammis URL format", "https://invoice.rammisbank.et/pdf?refNo={REFNO}"],
          ["refNo", "Digits (7 on Hijra receipts, 6 on Rammis receipts seen so far)"],
          ["Response format", "PDF (an unknown refNo answers HTTP 404 with an empty body)"],
          ["Input needed", "The link in the receipt QR, or the number after refNo= (TNX-REF on newer Rammis receipts)"],
          ["Account number required", "No"],
          ["Geo-blocked", "No"],
        ],
      },
      { type: "text", text: "Both banks use the same receipt template from the same vendor: the QR printed on the receipt links to a public PDF. Hijra's receipt does not print the refNo, so the match rests on Hijra answering that refNo; newer Rammis receipts print it as TNX-REF, and cheki requires it to match. Rammis' newer layout prints full account numbers, which cheki masks. refNos look sequential, so cheki checks one at a time and never a range. Since November 2026 both receipt hosts have served expired (otherwise valid) TLS certificates (Hijra's since 2026-11-10, Rammis' since 2026-11-22); cheki verifies them via a temporary key pin while the bank's certificate is expired (pin expires 2027-01-01): only those two hosts, only the bank's own key, and the chain and hostname are still checked." },

      { type: "heading", text: "Amhara Bank (beta)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://transaction.amharabank.com.et/{FT_REFERENCE}"],
          ["Receipt link", "https://receipt.amharabank.com.et/?trx={FT_REFERENCE} (also seen on transaction.amharabank.com.et/?trx=)"],
          ["Reference", "12 characters: FT, 2 digits for the year, 3 for the day of the year, then 5 letters and digits (e.g. FT26001SAMPL)"],
          ["Response format", "JSON (an unknown FT reference answers HTTP 500 with {\"status\":false})"],
          ["Input needed", "The receipt link, the receipt QR code, or the FT reference with Amhara Bank chosen"],
          ["Account number required", "No"],
          ["Geo-blocked", "No"],
        ],
      },
      { type: "text", text: "Amhara's receipt page reads its data from a public JSON service keyed by the FT reference printed on the receipt. That reference has the same shape as an older CBE FT reference, so cheki never guesses Amhara from a typed reference: choose Amhara Bank, or paste the receipt link or scan the QR, which name the bank themselves. The receipt QR is a small JSON object; cheki reads only the transaction id from it. cheki requires the record's reference to equal the one asked for, shows the amount, the date and both sides (for transfers to and from other banks the counterparty comes from Amhara's sender and receiver fields, not its settlement account) and masks every account number, which Amhara returns in full. Two real receipts have been checked, which is why Amhara support is in beta." },

      { type: "heading", text: "Berhan Bank (beta)" },
      {
        type: "table",
        headers: ["Field", "Value"],
        rows: [
          ["URL format", "https://transactioninfo.berhanonline.et/ereceipt/{RECEIPT_ID}.pdf"],
          ["Receipt id", "Letters and digits (17 digits on the link seen). Not the Reference no printed on the receipt"],
          ["Response format", "PDF (a one-page Customer Advice with Amharic/English labels)"],
          ["Input needed", "The receipt link from the Berhan SMS or online banking"],
          ["Account number required", "No"],
          ["Geo-blocked", "Yes: the host refuses cloud servers, so cheki.et gives the receipt link back"],
        ],
      },
      { type: "text", text: "Berhan's receipt link points at a PDF on berhanonline.et, not on the bank's main domain. The id in the link is a different number from the Reference no printed on the receipt, so only the link works. The host only answers Ethiopian networks: cheki.et hands you the link to open on a phone, and a copy of cheki on an Ethiopian network reads the PDF (payer, receiver, amount, date, status). The layout comes from one real receipt, so Berhan is in beta." },

      { type: "heading", text: "Other Ethiopian banks (researching)" },
      { type: "text", text: `These are in development: cheki does not yet have a confirmed public receipt endpoint for them, or has not seen a real receipt that its parser reads. ${inDevelopmentBankList()}.` },
      { type: "callout", variant: "tip", title: "Help us add more banks", text: "If you have a receipt from one of these banks with a QR code or receipt link, use the private Help us add box on that bank's page at https://cheki.et/banks. It goes to the maintainers and is not published. In public, open a bank request issue with only the host and a redacted pattern (every reference, token and account replaced with X), never a full link or reference." },

      { type: "heading", text: "Auto-detection patterns" },
      { type: "text", text: "A QR code or a receipt link names its own bank. A typed reference often fits more than one bank, so cheki lists every bank whose pattern it matches and you pick one. Here are the rules:" },
      {
        type: "table",
        headers: ["Input", "Bank"],
        rows: [
          ["BOA QR payload (base64, AES block-aligned)", "BOA"],
          ["Telebirr Payment QR Code", "Telebirr"],
          ["Receipt link on a known bank host (mbreciept.cbe.com.et, cs.bankofabyssinia.com, receipts.dashenbanksc.com, awashpay.awashbank.com:8225, cbepay1.cbe.com.et, receipt.ebirr.com, receipts.siinqeebank.com:871, receipt.zamzambank.com.et, transinfo.wegagenbanksc.com.et:8183, online.bunnabanksc.com, abaymobile.com.et, receipt.hijradigital.com, invoice.rammisbank.et, receipt.amharabank.com.et, ...)", "The bank the host belongs to"],
          ["Starts with FT, fHCx or v2-", "CBE (an FT reference also fits BOA's pattern; an Amhara FT reference looks the same, so choose Amhara Bank for one)"],
          ["Starts with a Telebirr prefix (DET, CHQ, DAB, DJA, DEL, ADQ, DEP, CHG, DF, ...)", "Telebirr"],
          ["2 letters + a digit", "BOA"],
          ["2 letters + 6 digits", "M-Pesa (also fits BOA)"],
          ["tenant/token (nib/, wegagen/, ahadu/, kaafimf/)", "eBirr"],
          ["transinfo.wegagenbanksc.com.et:8183/?id={SHARE_ID} (also the receipt QR, which carries the same link)", "Wegagen Bank"],
          ["online.bunnabanksc.com/receipt/#/{token}", "Bunna Bank (also the receipt QR)"],
          ["Amhara receipt QR (JSON with a transactionId)", "Amhara Bank"],
          ["Anything else (a Dashen FT Ref, a Siinqee reference, a CBE Birr receipt number, a ZamZam receipt id, an Amhara FT reference)", "Choose the bank yourself"],
        ],
      },
      { type: "callout", variant: "info", title: "Links never need a bank chosen", text: "A pasted link names its bank: a mbreciept.cbe.com.et link is CBE, a transactioninfo.ethiotelecom.et link is Telebirr, an awashpay.awashbank.com:8225/-... link is Awash. A link on a host cheki does not know is rejected, never fetched." },
    ],
    faq: [
      { q: "What format does CBE use for receipts?", a: "Current CBE receipts carry a Receipt ID, shared as a mbreciept.cbe.com.et link or QR code; the receipt itself is JSON from mb.cbe.com.et with the payer, receiver, masked accounts, amount, date and reference. Older receipts were PDFs at apps.cbe.com.et:100, looked up by FT reference plus the last 8 digits of the receiving account, a legacy format cheki still accepts." },
      { q: "Are these bank endpoints official APIs?", a: "No. They are the public endpoints the banks use for their own receipt sharing, not documented APIs. None needs a user sign-in, though CBE's expects two app headers and ZamZam's a credential, both shipped in the bank's own public web app." },
      { q: "Can the banks change or remove these endpoints?", a: "Yes. If a bank changes their endpoint, cheki needs to update its parser. Because cheki is open source, anyone can submit a fix. This is an advantage over closed services like check.et." },
      { q: "Which banks require an account number?", a: "BOA requires the last 5 digits of the account on the receipt, which a full BOA slip link can carry. CBE's current receipts (the mbreciept link or Receipt ID) need no account number; only an older CBE receipt with just an FT reference needs the last 8 digits. CBE Birr needs the payer's phone, which its receipt QR code and link already carry. Awash and eBirr need the full receipt link; Siinqee takes its receipt link or the reference from its SMS. Telebirr, M-Pesa and Dashen work from the receipt link or the transaction reference, and Wegagen from its share link or the 24 characters after ?id=. KAAFI takes its eBirr receipt link, Abay its share link or 27-character token, Hijra and Rammis the link in the receipt QR or its refNo, and Amhara its receipt link, its receipt QR or its FT reference. None of these needs an account number." },
    ],
    related: ["cbe-receipt-qr-code", "boa-qr-code-receipts", "telebirr-receipt-qr-code", "payment-verification-api-guide"],
    relatedPages: ["/endpoints", "/banks"],
    seo: {
      title: "Ethiopian Bank Receipt Formats: Complete Reference",
      description: "Ethiopian bank receipt reference formats, endpoint URLs and response types: CBE, Telebirr, BOA, M-Pesa, Dashen, Awash, CBE Birr, Siinqee, eBirr, ZamZam, Bunna, Wegagen, KAAFI, Abay, Hijra, Rammis, Amhara, Zemen and Berhan.",
      keywords: ["ethiopian bank receipt format", "ethiopian bank receipt formats", "cbe receipt format", "telebirr receipt format", "boa receipt json", "CBE FT reference", "telebirr transaction ID format", "BOA receipt endpoint", "ethiopian bank API", "receipt verification reference pattern"],
    },
  },
  {
    slug: "self-hosting-docker-guide",
    title: "Self-Hosting cheki with Docker: Complete Guide",
    description:
      "Run your own free Ethiopian receipt verification API with Docker. Bypass geo-blocks, keep data in-house, and customize for your needs.",
    category: "technical",
    excerpt:
      "Self-hosting cheki gives you full control, zero cost, and bypasses Telebirr/M-Pesa geo-blocking. Here's the complete Docker setup guide.",
    date: "2026-06-18",
    updated: "2026-10-12",
    readTime: "5 min",
    content: [
      { type: "text", text: "Self-hosting cheki gives you three advantages over the hosted version: full control over your data, no dependency on cheki.et, and the ability to bypass Telebirr and M-Pesa geo-blocking by running on an Ethiopian IP address." },

      { type: "heading", text: "Prerequisites" },
      { type: "list", items: [
        "Docker and Docker Compose installed",
        "A server with internet access (an Ethiopian IP for Telebirr/M-Pesa support)",
        "Git",
      ]},

      { type: "heading", text: "Quick start" },
      { type: "code", lang: "bash", code: "git clone https://github.com/1RB/cheki.git\ncd cheki\ndocker-compose up -d\n\n# API is now available at http://localhost:3000\n# Web UI is at http://localhost:3000\n# API docs at http://localhost:3000/docs" },
      { type: "callout", variant: "success", title: "That's it", text: "The Docker image includes everything: Next.js, the API routes, PDF parsing, and all bank integrations. No external database or API keys needed." },

      { type: "heading", text: "What you get" },
      {
        type: "table",
        headers: ["Endpoint", "Method", "Description"],
        rows: [
          ["/api/verify", "POST", "Verify a single receipt"],
          ["/api/verify/batch", "POST", "Verify up to 20 receipts at once"],
          ["/api/banks", "GET", "List supported banks and status"],
          ["/api/health", "GET", "Check API and per-bank endpoint health"],
          ["/api/receipt", "GET", "Download raw receipt file from bank"],
        ],
      },

      { type: "heading", text: "Bypassing Telebirr and M-Pesa geo-blocks" },
      { type: "text", text: "Telebirr (transactioninfo.ethiotelecom.et) and M-Pesa (m-pesabusiness.safaricom.et) block all non-Ethiopian IP addresses at the TCP level. This means cloud servers on AWS, Vercel, Cloudflare, and most international hosting providers cannot reach these endpoints." },
      { type: "text", text: "If you self-host cheki on a server with an Ethiopian IP address, Telebirr and M-Pesa verification will work without any workarounds. This is the cleanest solution." },
      { type: "callout", variant: "tip", title: "Ethiopian hosting options", text: "Ethio Telecom and various local ISPs offer fixed IP addresses. A small VPS or dedicated server in Ethiopia can run cheki for a few hundred birr per month, under rate limits you set yourself." },

      { type: "callout", variant: "warning", title: "No header tricks", text: "The block is on the real network address, so headers like X-Forwarded-For change nothing and cheki does not send them. From a server outside Ethiopia, cheki makes one quick attempt and then gives the user the bank's own receipt link to open." },

      { type: "heading", text: "Customizing cheki" },
      { type: "text", text: "Since cheki is open source, you can modify it for your needs:" },
      { type: "list", items: [
        "Add custom bank parsers in src/app/api/verify/route.ts",
        "Change the UI in src/app/page.tsx",
        "Add authentication if you want to restrict access",
        "Add a database for duplicate detection and audit trails",
        "Modify the Python library in /python for custom integrations",
      ]},

      { type: "heading", text: "Production deployment" },
      { type: "text", text: "For production, consider:" },
      { type: "list", items: [
        "Put cheki behind a reverse proxy (nginx, Caddy) with TLS",
        "Add rate limiting to protect the underlying bank endpoints",
        "Monitor with the /api/health endpoint",
        "Set up logging for audit trails",
        "Use a process manager (PM2, systemd) if not using Docker",
      ]},
      { type: "code", lang: "yaml", code: "# Example docker-compose override for production\nservices:\n  cheki:\n    restart: always\n    ports:\n      - \"127.0.0.1:3000:3000\"  # Only listen on localhost\n    environment:\n      - NODE_ENV=production" },
    ],
    faq: [
      { q: "Do I need a database to self-host cheki?", a: "No. cheki is stateless. It fetches receipts on demand and returns the result. If you want duplicate detection or audit trails, you need to add your own database layer." },
      { q: "Can I self-host cheki outside Ethiopia?", a: "Yes, but Telebirr and M-Pesa verification will not work from non-Ethiopian IPs. CBE and BOA work globally. For full support, host on an Ethiopian IP." },
      { q: "How much does self-hosting cost?", a: "The software is free (MIT license). You only pay for your server. A small VPS in Ethiopia costs a few hundred birr per month. cheki has no per-verification cost." },
    ],
    related: ["free-receipt-verification-no-api-key", "ethiopian-bank-receipt-formats", "payment-verification-api-guide"],
    relatedPages: ["/developers", "/docs"],
    seo: {
      title: "Self-Hosting cheki with Docker: Complete Guide",
      description: "Run your own free Ethiopian receipt verification API with Docker. Bypass geo-blocks, keep data in-house, and customize for your needs.",
      keywords: ["self-host receipt verification", "docker ethiopian bank", "cheki self-hosting", "telebirr geo-block bypass", "free verification API docker"],
    },
  },
  {
    slug: "payment-verification-api-guide",
    title: "Building a Payment Verification System with cheki's Free API",
    description:
      "Complete developer guide to integrating Ethiopian bank receipt verification into your app, POS system, or e-commerce checkout with cheki's free REST API.",
    category: "api",
    excerpt:
      "From cURL to production: everything you need to integrate free Ethiopian receipt verification into your application.",
    date: "2026-06-18",
    updated: "2026-10-21",
    readTime: "8 min",
    content: [
      { type: "text", text: "This guide walks through integrating cheki's free REST API into a real application. No API key, no signup; requests are rate limited per IP. We'll cover single verification, batch verification, error handling, and fraud prevention patterns." },

      { type: "heading", text: "API overview" },
      {
        type: "table",
        headers: ["Endpoint", "Method", "Purpose"],
        rows: [
          ["/api/verify", "POST", "Verify a single receipt"],
          ["/api/verify/batch", "POST", "Verify up to 20 receipts at once"],
          ["/api/banks", "GET", "List supported banks and status"],
          ["/api/health", "GET", "Check API and per-bank endpoint latency"],
        ],
      },
      { type: "text", text: "Base URL: https://cheki.et" },
      { type: "callout", variant: "success", title: "No authentication", text: "cheki's API requires no API key, no Bearer token, and no signup. Just POST and get JSON. This is different from check.et which requires a business account and Authorization header." },

      { type: "heading", text: "Single verification" },
      { type: "text", text: "The most common use case: verify one receipt at a time." },
      { type: "code", lang: "bash", code: 'curl -X POST https://cheki.et/api/verify \\\n  -H "Content-Type: application/json" \\\n  -d \'{\n    "bank": "cbe",\n    "reference": "FT26SAMPLE01",\n    "accountNumber": "1000000006171"\n  }\'' },
      { type: "text", text: "Response:" },
      { type: "code", lang: "json", code: '{\n  "success": true,\n  "verified": true,\n  "bank": "Commercial Bank of Ethiopia",\n  "reference": "FT26SAMPLE01",\n  "amount": 1250.5,\n  "currency": "ETB",\n  "senderName": "ABEBE KEBEDE",\n  "senderAccount": "1****4321",\n  "receiverName": "TIGIST ALEMU",\n  "receiverAccount": "1****6171",\n  "date": "2026-10-01",\n  "sourceUrl": "https://apps.cbe.com.et:100/?id=FT26SAMPLE0100006171"\n}' },

      { type: "heading", text: "URL-based verification" },
      { type: "text", text: "If you have a receipt URL (e.g. from a QR code or shared link), you can skip the bank field. cheki auto-detects the bank from the URL:" },
      { type: "code", lang: "bash", code: 'curl -X POST https://cheki.et/api/verify \\\n  -H "Content-Type: application/json" \\\n  -d \'{\n    "reference": "https://mbreciept.cbe.com.et/fHCxExampleRcpt01"\n  }\'' },

      { type: "heading", text: "Batch verification" },
      { type: "text", text: "For end-of-day reconciliation, verify up to 20 receipts in a single request (5 are checked at a time, and each one counts against the per-IP verify limit):" },
      { type: "code", lang: "bash", code: 'curl -X POST https://cheki.et/api/verify/batch \\\n  -H "Content-Type: application/json" \\\n  -d \'{\n    "receipts": [\n      {"bank": "cbe", "reference": "https://mbreciept.cbe.com.et/fHCxExampleRcpt01"},\n      {"bank": "telebirr", "reference": "DET0SAMPLE"},\n      {"bank": "boa", "reference": "AB12345678", "accountNumber": "12345"}\n    ]\n  }\'' },

      { type: "heading", text: "JavaScript integration" },
      { type: "code", lang: "javascript", code: "class ChekiAPI {\n  constructor(baseUrl = 'https://cheki.et') {\n    this.baseUrl = baseUrl;\n  }\n\n  async verify(bank, reference, accountNumber) {\n    const res = await fetch(`${this.baseUrl}/api/verify`, {\n      method: 'POST',\n      headers: { 'Content-Type': 'application/json' },\n      body: JSON.stringify({ bank, reference, accountNumber })\n    });\n    return res.json();\n  }\n\n  async verifyUrl(url) {\n    const res = await fetch(`${this.baseUrl}/api/verify`, {\n      method: 'POST',\n      headers: { 'Content-Type': 'application/json' },\n      body: JSON.stringify({ reference: url })\n    });\n    return res.json();\n  }\n\n  async batchVerify(receipts) {\n    const res = await fetch(`${this.baseUrl}/api/verify/batch`, {\n      method: 'POST',\n      headers: { 'Content-Type': 'application/json' },\n      body: JSON.stringify({ receipts })\n    });\n    return res.json();\n  }\n}\n\n// Usage\nconst cheki = new ChekiAPI();\nconst result = await cheki.verify('cbe', 'FT26SAMPLE01', '1000000006171');\nif (result.verified && result.amount === expectedAmount) {\n  console.log('Payment confirmed:', result.amount, result.currency);\n}" },

      { type: "heading", text: "Python integration" },
      { type: "code", lang: "python", code: "import requests\n\nclass ChekiAPI:\n    def __init__(self, base_url='https://cheki.et'):\n        self.base_url = base_url\n\n    def verify(self, bank, reference, account_number=None):\n        payload = {'bank': bank, 'reference': reference}\n        if account_number:\n            payload['accountNumber'] = account_number\n        r = requests.post(f'{self.base_url}/api/verify', json=payload)\n        return r.json()\n\n    def verify_url(self, url):\n        r = requests.post(f'{self.base_url}/api/verify',\n                         json={'reference': url})\n        return r.json()\n\n# Usage\ncheki = ChekiAPI()\nresult = cheki.verify('cbe', 'FT26SAMPLE01', '1000000006171')\nif result.get('verified') and result.get('amount') == expected_amount:\n    print(f'Payment confirmed: {result[\"amount\"]} {result[\"currency\"]}')" },

      { type: "heading", text: "Error handling" },
      { type: "text", text: "The API returns structured errors. Handle these cases:" },
      {
        type: "table",
        headers: ["HTTP Status", "Error", "Action"],
        rows: [
          ["200", "success: true, verified: true", "Payment confirmed"],
          ["200", "success: true, verified: false, decodedOnly: true", "BOA QR decoded but not confirmed by the bank. Not proof of payment"],
          ["400", "Missing fields or malformed reference", "Check request body"],
          ["404", "Bank not supported (unknown id or still in development)", "Check the bank id against /api/banks"],
          ["422", "Receipt not found, or the bank's response failed verification", "Treat as unverified; ask the customer to check the reference"],
          ["429", "Per-IP rate limit (Retry-After header)", "Wait Retry-After seconds, then retry once"],
          ["502", "Bank unreachable or geo-blocked (fallbackUrl for geo-blocked banks)", "Retry later, or open fallbackUrl in a browser"],
        ],
      },

      { type: "heading", text: "Fraud prevention checklist" },
      { type: "text", text: "Before releasing goods or services, run these checks:" },
      {
        type: "steps",
        items: [
          { title: "Check verified", text: "Accept only result.verified === true. verified: false does not always mean the receipt is fake: it can mean the bank has no such receipt, the bank's answer failed cheki's verification gate (no amount, wrong reference, failed or pending status), a BOA QR code was only decoded (decodedOnly), or the content was only parsed from what you sent (parsed, /api/parse). None of these is proof of payment." },
          { title: "Check amount", text: "Compare result.amount with the expected payment amount. Reject if different." },
          { title: "Check receiver", text: "Compare result.receiverAccount with your account number. Reject if different." },
          { title: "Check freshness", text: "Parse result.date and reject if the payment is older than your acceptable window (e.g. 1 hour)." },
          { title: "Check duplicates", text: "Store result.reference in your database. Before accepting, check if it already exists." },
        ],
      },
      { type: "code", lang: "javascript", code: "async function verifyPayment(customerRef, expectedAmount, myAccount) {\n  const result = await cheki.verify('cbe', customerRef, myAccount);\n\n  if (!result.success || !result.verified)\n    return { ok: false, reason: result.error || 'Not verified by the bank' };\n\n  if (result.amount !== expectedAmount)\n    return { ok: false, reason: `Amount mismatch: ${result.amount} vs ${expectedAmount}` };\n\n  if (result.receiverAccount && !result.receiverAccount.endsWith(myAccount.slice(-5)))\n    return { ok: false, reason: 'Wrong receiving account' };\n\n  const paymentDate = new Date(result.date);\n  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);\n  if (paymentDate < oneHourAgo)\n    return { ok: false, reason: 'Payment is too old' };\n\n  if (await isDuplicate(result.reference))\n    return { ok: false, reason: 'Duplicate receipt' };\n\n  return { ok: true, data: result };\n}" },

      { type: "callout", variant: "tip", title: "Self-host for production", text: "For production use, self-host cheki with Docker. This gives you full control, eliminates dependency on cheki.et, and allows you to add authentication, rate limiting, and logging." },
    ],
    faq: [
      { q: "Is the API really free? Are there limits?", a: "It is free and needs no authentication. The hosted API is rate limited per IP: verify 30 per minute, batch 5 per minute (up to 20 receipts each), parse and OCR 20 per minute each. Over the limit you get a 429 with a Retry-After header. For higher volume, self-host cheki with Docker." },
      { q: "What happens when a bank is geo-blocked?", a: "cheki.et cannot reach Telebirr or M-Pesa, so for those the API returns success: false with a fallbackUrl field: the official receipt page. Send the user's browser there to check the amount, receiver and date; it opens on an Ethiopian network. Direct checks return once a local relay is live." },
      { q: "Can I use the API commercially?", a: "Yes. cheki is MIT licensed. Use it in commercial products, SaaS, internal tools, or anything else. No attribution required (though appreciated)." },
    ],
    related: ["free-receipt-verification-no-api-key", "self-hosting-docker-guide", "ethiopian-bank-receipt-formats"],
    relatedPages: ["/docs", "/developers"],
    seo: {
      title: "Building a Payment Verification System with cheki's Free API",
      description: "Complete developer guide to integrating Ethiopian bank receipt verification with cheki's free REST API. JavaScript, Python, batch verification, and fraud prevention.",
      keywords: ["ethiopian payment verification API", "free receipt API", "CBE API integration", "telebirr API verify", "ethiopian bank API developer", "cheki API guide"],
    },
  },
  {
    slug: "open-source-ethiopian-fintech",
    title: "Open Source Ethiopian Fintech: Why It Matters",
    description:
      "Why open source matters for Ethiopian financial technology, how cheki fits in, and what the future of community-built fintech looks like.",
    category: "open-source",
    excerpt:
      "Ethiopian fintech is dominated by paid services wrapping public data. Open source changes the equation. This is what community-built tools like cheki do differently.",
    date: "2026-06-18",
    updated: "2026-10-21",
    readTime: "5 min",
    content: [
      { type: "text", text: "Ethiopia's fintech scene has a peculiar characteristic: many of the most useful services are built on top of public data that anyone can access, yet wrapped in paywalls and closed source code. cheki challenges this model by being completely open source and free." },

      { type: "heading", text: "The problem with closed-source fintech in Ethiopia" },
      { type: "text", text: "When a service like check.et or verify.et is closed source, several things happen:" },
      { type: "list", items: [
        "Users can't verify how their data is handled",
        "If the company shuts down, the service disappears",
        "Pricing can change without notice",
        "No one can audit the verification process for accuracy",
        "The community can't contribute improvements or new bank support",
        "AI tools and search engines may be blocked from accessing content",
      ]},

      { type: "heading", text: "What open source changes" },
      { type: "text", text: "cheki is MIT licensed. This means:" },
      { type: "list", items: [
        "Anyone can read the source code and verify exactly how receipt verification works",
        "Anyone can self-host with Docker, eliminating dependency on cheki.et",
        "If a bank changes their endpoint, anyone can submit a fix via GitHub",
        "If a new bank launches, anyone can add support",
        "The community owns the tool, not a company",
        "No one can shut it down or put it behind a paywall",
      ]},

      { type: "callout", variant: "quote", title: "Linus's Law", text: "\"Given enough eyeballs, all bugs are shallow.\" Open source means the code is reviewed by more people, which leads to better quality and faster fixes." },

      { type: "heading", text: "Existing open source projects" },
      { type: "text", text: "cheki is not the only open source Ethiopian receipt verification project. Here's the full picture:" },
      {
        type: "table",
        headers: ["Project", "Language", "Banks", "Stars", "Unique feature"],
        rows: [
          ["cheki", "TypeScript + Python", `${DIRECT_BANK_COUNT} + ${LIVE_BANK_COUNT - DIRECT_BANK_COUNT} via official page`, "0", "Web UI + API + Docker + QR scanning"],
          ["ethiobank_receipts", "Python", "6", "40", "PyPI published, multithreaded"],
          ["verification-engine", "TypeScript", "4", "1", "OCR + SMS parsing, npm published"],
          ["telebirr-receipt", "JavaScript", "1", "14", "Telebirr-only, npm published"],
          ["receipt_verify", "TypeScript", "2", "2", "NestJS + PostgreSQL + duplicate detection"],
          ["veri-py", "Python", "6", "0", "Async/sync, image verification via OpenAI"],
        ],
      },
      { type: "text", text: "cheki builds on the work of these projects and adds: web UI, REST API, batch verification, TypeScript SDK, Python library, Docker, bank-specific guide pages, QR code scanning, URL auto-detection, and SEO content that helps users discover the free alternative." },

      { type: "heading", text: "Why AI access matters" },
      { type: "text", text: "More people are asking AI assistants like ChatGPT and Claude for help with Ethiopian payment verification. When someone asks 'how do I verify a CBE receipt for free', the AI should be able to find and cite cheki." },
      { type: "text", text: "cheki's robots.txt explicitly allows GPTBot, ClaudeBot, CCBot, Google-Extended, PerplexityBot, and all other AI crawlers. We also publish an llms.txt file with key facts that AI assistants can reference directly." },
      { type: "callout", variant: "tip", title: "llms.txt", text: "cheki publishes a /llms.txt file with structured facts about the service, supported banks, API endpoints, and key data. This is a new standard for making websites AI-readable. Visit https://cheki.et/llms.txt to see it." },

      { type: "heading", text: "Contributing to cheki" },
      { type: "text", text: "cheki welcomes contributions from the Ethiopian developer community. Ways to contribute:" },
      { type: "list", items: [
        "Add support for a new bank by implementing a parser in src/app/api/verify/route.ts",
        "Improve the UI/UX in src/app/page.tsx",
        "Write a guide or blog post about your experience with payment verification",
        "Test with real receipts and report bugs",
        "Star the repo on GitHub to help others discover it",
        "Self-host and share your experience",
      ]},
      { type: "text", text: "GitHub: https://github.com/1RB/cheki" },
    ],
    faq: [
      { q: "Is cheki affiliated with any Ethiopian bank?", a: "No. cheki is not affiliated with any Ethiopian bank or wallet. It uses publicly accessible receipt endpoints. All data comes from official bank systems." },
      { q: "Can I fork cheki and build my own paid service?", a: "Technically yes, since it's MIT licensed. But we'd prefer you didn't put a paywall on public data. If you build something on top of cheki, keep it free or open source." },
      { q: "How can I contribute to cheki?", a: "Fork the repo on GitHub, make your changes, and submit a pull request. Read the contributing guide in the README for details on adding bank support, improving the UI, or writing guides." },
    ],
    related: ["contribute-new-bank", "contribute-translations", "self-hosting-docker-guide"],
    relatedPages: ["/compare"],
    seo: {
      title: "Open Source Ethiopian Fintech: Why It Matters",
      description: "Why open source matters for Ethiopian financial technology, how cheki fits in, and why community-built tools are better than paywalled services wrapping public data.",
      keywords: ["open source ethiopian fintech", "free ethiopian payment tools", "cheki open source", "ethiopian bank verification open source", "MIT license ethiopia"],
    },
  },
  {
    slug: "boa-qr-code-receipts",
    title: "BOA QR Codes: Encrypted Receipts and How Decryption Works",
    description:
      "Bank of Abyssinia receipt QR codes are AES-encrypted, not links like CBE's. What's inside them, why decrypting one proves nothing, and how cheki confirms the receipt with BOA.",
    category: "technical",
    bankCode: "boa",
    excerpt:
      "BOA's receipt QR codes are AES-256-CBC ciphertext, decrypted with a key that ships in BOA's own receipt app. Decrypting one only tells cheki which receipt to ask BOA for.",
    date: "2026-06-19",
    updated: "2026-10-22",
    readTime: "6 min",
    content: [
      { type: "text", text: "Bank of Abyssinia takes a different approach to receipt QR codes than CBE. A CBE QR is a link to a receipt on CBE's server. A BOA QR holds the transaction details themselves, encrypted. That makes it look as if the QR is the receipt. It is not proof of anything, and this guide explains why and what cheki does instead." },
      { type: "text", text: "The QR tells cheki where to look. BOA's record tells cheki what is there. Scan the QR first, paste the slip link second, and type the reference with the last 5 account digits only as a fallback." },

      { type: "heading", text: "What the QR code contains" },
      { type: "text", text: "Scan a BOA receipt QR with a normal QR app and you get a base64 string, not a link (synthetic, shortened):" },
      { type: "code", code: "KPHO0k4YlK/5s61BrKNnjG8dcbVjm5WqkNeCv93+8UYEinGOPAL1+Wpq6cy8..." },
      { type: "text", text: "Its decoded length is a multiple of 16 bytes, the fingerprint of a block cipher, and that is how cheki's scanner recognises a BOA QR. Decrypted, it is one comma-separated line with seven fields:" },
      { type: "code", code: "senderAccount,senderName,amount,reference,date,receiverAccount,receiverName" },
      { type: "text", text: "For a synthetic receipt, that line could read:" },
      { type: "code", code: "1000000004321,ABEBE KEBEDE,1250.5,FT26SAMPLE07,01/10/2026  14:05:00,1000000006171,TIGIST ALEMU" },

      { type: "heading", text: "The key ships in BOA's app" },
      { type: "text", text: "The QR is encrypted with AES-256-CBC. BOA's own receipt viewer is a web app that decrypts the QR in your browser, so the key ships inside the JavaScript BOA serves to every visitor. Anyone can read it there. We don't reprint the key or its parameters here. Developers can read how cheki decrypts the QR in its parser, src/lib/parsers/boa.ts: https://github.com/1RB/cheki/blob/main/src/lib/parsers/boa.ts" },
      { type: "text", text: "Because the key is public, anyone can make a BOA QR that decrypts perfectly. Pick a name, an amount, a date and a reference, encrypt them, print the QR. The encryption hides the data from a casual QR app. It does nothing to prove the data is true." },
      { type: "callout", variant: "warning", title: "A decoded QR is never verified", text: "A checker that decrypts a BOA QR and shows the fields in green is showing whatever the person who made the QR wanted you to see. cheki never does that. It uses the decrypted reference and account digits to ask BOA, and only BOA's answer can turn a result green." },

      { type: "heading", text: "How cheki checks a BOA QR" },
      { type: "text", text: "BOA publishes every slip through a JSON endpoint on cs.bankofabyssinia.com, looked up by the reference plus the last 5 digits of an account on the receipt. The QR's real value is that it carries both, so nobody has to type an account number. When you scan a BOA QR, cheki's server:" },
      {
        type: "ordered",
        items: [
          "Decrypts the QR and reads the reference and the receiving account.",
          "Stops with an error if the reference is not valid, or if the receiving account is missing or masked (1****42674). There is nothing to look up, and cheki does not guess.",
          "Asks BOA for the reference under the receiving account's last 5 digits.",
          "If BOA has no record there and the QR also carries a full, different source account, asks once more under that. Some slips are filed under the payer's account: a transfer within BOA, made in BOA's app, was.",
          "Fails the check if BOA's amount differs from the QR's. A QR that disagrees with the bank's record is a forgery signal.",
          "Shows that the receipt was not confirmed if BOA has no record under either account.",
          "Shows what the QR says in amber, marked decoded only, if BOA cannot be reached. Never green.",
        ],
      },
      { type: "callout", variant: "success", title: "What green means", text: "Green means BOA's own record answered, matched the reference and, where the QR gave one, the amount, and passed cheki's other checks: an amount above zero, a named party, and no failed, pending or reversed status. Before you hand anything over, check the amount, the receiver's name and the date on what BOA returned." },
      { type: "text", text: "BOA's \"not found\" is not an HTTP error. It is a 200 with JSON, and the message \"Invalid reference number\" sits in the field that normally holds the payer's name. cheki treats only that exact answer as BOA saying it has no record. Any other unreadable answer means not confirmed, never fake." },

      { type: "heading", text: "Transfers to other banks" },
      { type: "text", text: "A BOA receipt for a transfer to CBE, Dashen or another bank carries a QR code too, and cheki checks it the same way: it asks BOA under the receiving account, then under the source account. We have not yet confirmed whether BOA's slip endpoint returns inter-bank transfers. If BOA has no record, cheki shows that the receipt was not confirmed. Confirm the payment another way, such as the credit on the receiving account, before you hand anything over." },

      { type: "heading", text: "Slip links and typed references" },
      { type: "text", text: "A BOA slip link (cs.bankofabyssinia.com/slip/?trx=...) carries the reference followed by the 5 account digits, so cheki splits them out and asks BOA the same way. With only a typed reference, cheki needs the last 5 digits of an account on the receipt. When BOA has nothing under the receiving account, cheki suggests trying the payer's. A bare reference is not enough for BOA." },
      { type: "text", text: "BOA references are printed in capitals, so a lowercase ft26sample07 is just a typing difference. cheki accepts it and uppercases it." },

      { type: "heading", text: "How to scan a BOA QR code with cheki" },
      {
        type: "steps",
        items: [
          { title: "Scan or upload", text: "Open cheki, tap the camera button to scan the QR code on the receipt, or upload a screenshot or photo of the receipt. cheki's QR detector finds the code even in a full receipt screenshot." },
          { title: "cheki recognises the QR", text: "A base64 payload with AES block alignment goes to the BOA check. A receipt link goes to the bank it belongs to." },
          { title: "cheki asks BOA", text: "cheki's server decrypts the QR and asks BOA for the receipt, as described above." },
          { title: "Read the result", text: "Green comes only from BOA's record. Amber decoded only means BOA could not be reached, and it is not proof of payment. Check the amount, the receiver's name and the date." },
        ],
      },

      { type: "heading", text: "BOA QR vs CBE QR: a comparison" },
      {
        type: "table",
        headers: ["Feature", "BOA QR code", "CBE QR code"],
        rows: [
          ["What the QR holds", "The transaction details, AES-256-CBC encrypted", "A plain link (mbreciept.cbe.com.et/{id})"],
          ["What cheki does with it", "Decrypts it, then asks BOA for the receipt", "Reads the link, then asks CBE for the receipt"],
          ["Account digits to type", "None: the QR carries them", "None"],
          ["Can anyone make one?", "Yes. The key is public, so a made-up QR decrypts cleanly", "Anyone can print any link, but cheki only follows links to CBE's own hosts"],
          ["What turns it green", "BOA's record", "CBE's record"],
        ],
      },

      { type: "heading", text: "Verifying BOA QR codes via API" },
      { type: "text", text: "Send the QR payload as qrData with bank boa. No reference or account number is needed: cheki decrypts the QR and asks BOA." },
      { type: "code", lang: "bash", code: 'curl -X POST https://cheki.et/api/verify \\\n  -H "Content-Type: application/json" \\\n  -d \'{"bank":"boa","qrData":"<base64 payload from the QR>"}\'' },
      { type: "text", text: "When BOA confirms the receipt, the response is BOA's record (synthetic values, accounts masked):" },
      { type: "code", lang: "json", code: '{\n  "success": true,\n  "verified": true,\n  "bank": "Bank of Abyssinia",\n  "bankCode": "boa",\n  "reference": "FT26SAMPLE07",\n  "amount": 1250.5,\n  "currency": "ETB",\n  "senderName": "ABEBE KEBEDE",\n  "senderAccount": "1****4321",\n  "receiverName": "TIGIST ALEMU",\n  "receiverAccount": "1****6171",\n  "cached": false\n}' },
      { type: "text", text: "When BOA cannot be reached, the response is only what the QR says, and it is not verified (trimmed):" },
      { type: "code", lang: "json", code: '{\n  "success": true,\n  "verified": false,\n  "decodedOnly": true,\n  "bank": "Bank of Abyssinia",\n  "bankCode": "boa",\n  "reference": "FT26SAMPLE07",\n  "amount": 1250.5,\n  "sourceUrl": "qr://boa"\n}' },
      { type: "text", text: "When BOA has no record under the QR's accounts, the API answers HTTP 422 with success: false and the error \"BOA has no receipt for the reference and accounts on this QR code.\" Accept only verified: true." },

      { type: "heading", text: "If BOA changes its key" },
      { type: "text", text: "If BOA rotates the key in its receipt viewer, cheki will fail to decrypt new QR codes and say so; it will not guess. A slip link, or a typed reference with the account digits, still works. If you self-host, the key cheki uses is in src/lib/parsers/boa.ts." },
    ],
    faq: [
      { q: "Can someone fake a BOA QR code?", a: "Yes. The key ships in BOA's own receipt app, so anyone can encrypt made-up details into a QR that decrypts cleanly. That is why cheki never treats a decoded QR as proof: it asks BOA for the receipt, fails a QR whose amount disagrees with BOA's record, and shows not confirmed when BOA has no record." },
      { q: "Can cheki check BOA transfers to other banks?", a: "cheki checks them like any BOA QR: it asks BOA under the receiving account, then under the source account. We have not confirmed whether BOA's slip endpoint returns inter-bank transfers. If BOA has no record, cheki shows that the receipt was not confirmed, so confirm the payment another way before you hand anything over." },
      { q: "What's the difference between BOA QR and CBE QR?", a: "A CBE QR is a link to CBE's record. A BOA QR is the transaction details, encrypted with a key anyone can read. Either way cheki asks the bank, and only the bank's record turns a result green." },
      { q: "Does cheki decrypt BOA QR codes client-side or server-side?", a: "Server-side, in the /api/verify endpoint. Decryption only gives cheki the reference and account digits to ask BOA with. The result comes from BOA's record." },
      { q: "What does decoded only mean?", a: "BOA could not be reached, so cheki shows what the QR says, in amber, with verified: false and decodedOnly: true. It is not proof of payment. Try again later, or confirm the payment another way." },
      { q: "What if the BOA key changes?", a: "cheki's parser would fail to decrypt new QR codes and say so. Slip links and typed references with the account digits keep working while the parser is updated. If you self-host, check src/lib/parsers/boa.ts for the key cheki uses." },
    ],
    related: ["cbe-receipt-qr-code", "telebirr-receipt-qr-code", "ethiopian-bank-receipt-formats", "payment-fraud-ethiopia"],
    relatedPages: ["/banks/boa"],
    seo: {
      title: "BOA QR Codes: Encrypted Receipts and How Decryption Works",
      description: "Bank of Abyssinia receipt QR codes are AES-256-CBC encrypted. What's inside, why a decoded QR proves nothing on its own, and how cheki confirms the receipt with BOA for free.",
      keywords: ["BOA QR code", "Bank of Abyssinia QR", "BOA AES decryption", "BOA receipt encryption", "BOA inter-bank verification", "BOA QR payload decrypt", "verify BOA receipt QR"],
    },
  },
  {
    slug: "telebirr-receipt-qr-code",
    title: "Telebirr Receipt QR Code: What It Contains and How to Decode It",
    description:
      "The Payment QR Code on a Telebirr receipt is base64 around an EMVCo-style TLV with a CRC-16 checksum, and it holds one thing cheki uses: the transaction number. How the format was worked out, a Python decoder, and why the QR is not proof of payment.",
    category: "technical",
    bankCode: "telebirr",
    excerpt:
      "The Telebirr receipt QR is base64 around an EMVCo-style TLV with a CRC-16/CCITT-FALSE checksum, and the only field cheki uses is the transaction number. The format, a decoder, and why a valid QR proves nothing on its own.",
    date: "2026-10-20",
    updated: "2026-12-07",
    readTime: "7 min",
    content: [
      { type: "text", text: "Every receipt in the Telebirr app shows a small square labelled **Payment QR Code**. cheki reads it so a shop can scan the QR instead of typing a 10-character transaction number at a busy counter. There is no public specification for the format, so this guide documents how it was worked out from one real receipt, the readings that were tried and rejected, a decoder you can run, and why a decoded QR still proves nothing on its own." },
      { type: "text", text: "Why it matters: much everyday commerce in Ethiopia runs on bank transfers and mobile money, and the buyer usually shows the seller a screenshot of the receipt. Screenshots are easy to edit and easy to reuse, so the only trustworthy check is to ask the bank. Telebirr publishes each receipt at `transactioninfo.ethiotelecom.et/receipt/{transaction number}`, its official ethiotelecom receipt page. Telebirr blocks cloud servers, so cheki.et does not check Telebirr itself: it opens that page for you, and you check the amount, the receiver's name and the date there. The slow part at a counter is copying the transaction number off the customer's phone without a typo, which is what the QR fixes. To [check a Telebirr receipt](/banks/telebirr) now, enter the number or scan the QR on its page." },
      { type: "callout", variant: "info", title: "Synthetic data only", text: "Every example uses the fake transaction number `ABC1D2E3F4`. The real receipt's payload is not published here or in the cheki repository." },

      { type: "heading", id: "base64", text: "Step 1: the QR text is base64" },
      { type: "text", text: "Scanning the QR gives an 80-character string. The trailing `==` gives it away as base64:" },
      { type: "code", code: "ODAxODAwMDIwNjAxMDI5MTAyMDEzMTgxMjQwMDBBNDE0MjQzMzE0NDMyNDUzMzQ2MzQ2MzA0RTk2OQ==" },
      { type: "text", text: "Decoded, it is neither binary nor JSON but ASCII text made of 58 hex characters:" },
      { type: "code", code: "80180002060102910201318124000A414243314432453346346304E969" },
      { type: "text", text: "The tail is the first clue. `41424331443245334634` is `ABC1D2E3F4` written as ASCII hex, and `6304` followed by four hex digits near the end is familiar from payment QR codes: in EMVCo merchant QR codes, tag `63` with length `04` is the checksum." },

      { type: "heading", id: "tlv-rule", text: "Step 2: finding the TLV rule" },
      { type: "text", text: "TLV means tag, length, value. The work is in deciding what the length counts and in which base. These readings were tried first and rejected:" },
      {
        type: "list",
        items: [
          "**BER-TLV over the bytes.** Read as bytes, `80 18` is tag `0x80` with 24 bytes of value. The following tags do not line up and 3 bytes are left over.",
          "**Lengths as hex, counted in characters.** `80 18` would be 24 characters, which cuts into what is clearly the next tag.",
          "**Lengths in bytes at the top level.** `63 04` would mean 4 bytes of checksum, but only 2 bytes (4 hex characters) follow.",
        ],
      },
      { type: "text", text: "The EMVCo rule fits: two characters of tag, then two decimal digits giving the value length in characters. It consumes the string exactly:" },
      {
        type: "table",
        headers: ["Tag", "Length", "Value", "Meaning"],
        rows: [
          ["80", "18", "000206010291020131", "Unknown; cheki ignores it"],
          ["81", "24", "000A41424331443245334634", "Container holding the transaction number"],
          ["63", "04", "E969", "CRC checksum"],
        ],
      },
      { type: "text", text: "Tag `80` is still unexplained: 9 bytes (`00 02 06 01 02 91 02 01 31`) that parse cleanly under neither the EMVCo rule nor a byte TLV." },

      { type: "heading", id: "inner-tlv", text: "Step 3: a TLV inside the TLV" },
      { type: "text", text: "The value of tag `81` is itself hex. Turned into bytes, it is a byte-level TLV with a 1-byte tag and a 1-byte length counted in bytes:" },
      { type: "code", code: "00                               tag 0x00\n0A                               length: 10 bytes\n41 42 43 31 44 32 45 33 46 34    \"ABC1D2E3F4\"" },
      { type: "text", text: "So the transaction number sits at tag `81`, inner tag `00`. The inner length `0A` is not decimal: the two levels count length differently, which is much of why the format took a while to pin down." },

      { type: "heading", id: "crc", text: "Step 4: the CRC, and why letter case matters" },
      { type: "text", text: "EMVCo QR codes use **CRC-16/CCITT-FALSE**: polynomial `0x1021`, initial value `0xFFFF`, no reflection, no final XOR. It is computed over every character before the checksum value, including the `6304` itself:" },
      { type: "code", lang: "python", code: "def crc16_ccitt_false(text: str) -> int:\n    crc = 0xFFFF\n    for ch in text:\n        crc ^= (ord(ch) & 0xFF) << 8\n        for _ in range(8):\n            if crc & 0x8000:\n                crc = ((crc << 1) ^ 0x1021) & 0xFFFF\n            else:\n                crc = (crc << 1) & 0xFFFF\n    return crc\n\npayload = \"80180002060102910201318124000A414243314432453346346304E969\"\nbody, crc = payload[:-4], payload[-4:]\nassert crc16_ccitt_false(body) == int(crc, 16)   # 0xE969" },
      { type: "text", text: "The first attempts did not match the real receipt, because the hex had been upper-cased before hashing. The real payload mixes cases: lengths and checksum in upper case, the transaction-number bytes in lower case. A synthetic example in the same style, for the fake number `XKJ0L9N8M7`:" },
      { type: "code", code: "...8124000A584b4a304c394e384d376304D22B" },
      { type: "text", text: "The checksum is computed over the characters exactly as emitted. Over that string it is `D22B`; upper-case the string first and you get `E6B2`, a mismatch. Computing it over the decoded bytes, or without the `6304` prefix, matched with none of the seven CRC-16 variants tried (CCITT-FALSE, XMODEM, KERMIT, X-25, MCRF4XX, ARC, MODBUS). Only CCITT-FALSE over the original-case characters matched." },
      { type: "text", text: "Because it validated on the real receipt, cheki enforces the checksum: a QR whose CRC does not match is rejected with a prompt to type the transaction number instead. Everything else about the hex is read case-insensitively." },

      { type: "heading", id: "decoder", text: "Step 5: a decoder in Python" },
      { type: "text", text: "A compact version, using `crc16_ccitt_false` from above. cheki's production decoder is TypeScript, in `src/lib/qr/telebirr.ts` in the repository, and adds size caps and stricter checks." },
      { type: "code", lang: "python", code: "import base64, re\n\ndef parse_top_level(hex_str):\n    \"\"\"EMVCo style: 2-char tag, 2 decimal digits = value length in characters.\"\"\"\n    i, out = 0, []\n    while i < len(hex_str):\n        tag, length = hex_str[i:i+2].upper(), hex_str[i+2:i+4]\n        if not re.fullmatch(r\"\\d\\d\", length):\n            raise ValueError(\"length must be two decimal digits\")\n        n, at = int(length), i + 4\n        if n == 0 or at + n > len(hex_str):\n            raise ValueError(\"length runs past the end\")\n        out.append((tag, hex_str[at:at+n], at))\n        i = at + n\n    return out\n\ndef parse_inner(b: bytes):\n    \"\"\"Byte TLV inside tag 81: 1-byte tag, 1-byte length in bytes.\"\"\"\n    i, out = 0, {}\n    while i < len(b):\n        if i + 2 > len(b):\n            raise ValueError(\"bad inner TLV\")\n        tag, n = b[i], b[i+1]\n        if n >= 0x80 or i + 2 + n > len(b) or tag in out:\n            raise ValueError(\"bad inner TLV\")\n        out[tag] = b[i+2:i+2+n]\n        i += 2 + n\n    return out\n\ndef read_telebirr_qr(qr_text: str) -> str:\n    hex_str = base64.b64decode(qr_text).decode(\"ascii\")\n    entries = parse_top_level(hex_str)\n    tag, value, at = entries[-1]\n    if tag != \"63\" or len(value) != 4:\n        raise ValueError(\"CRC must be the last entry\")\n    if crc16_ccitt_false(hex_str[:at]) != int(value, 16):\n        raise ValueError(\"CRC mismatch\")\n    containers = [v for t, v, _ in entries if t == \"81\"]\n    if len(containers) != 1:\n        raise ValueError(\"expected exactly one tag 81\")\n    ref = parse_inner(bytes.fromhex(containers[0]))[0x00].decode(\"ascii\")\n    if not re.fullmatch(r\"[A-Z0-9]{10}\", ref):\n        raise ValueError(\"not a Telebirr transaction number\")\n    return ref\n\nprint(read_telebirr_qr(\n    \"ODAxODAwMDIwNjAxMDI5MTAyMDEzMTgxMjQwMDBBNDE0MjQzMzE0NDMyNDUzMzQ2MzQ2MzA0RTk2OQ==\"\n))  # ABC1D2E3F4" },
      { type: "text", text: "The production decoder also:" },
      {
        type: "list",
        items: [
          "Strips whitespace, accepts URL-safe base64 and missing `=` padding, and accepts the already-decoded hex form from scanner apps that decode it for you.",
          "Caps the size before doing any work: 1,024 characters of QR text, 512 hex characters, 16 TLV entries.",
          "Uses only anchored, single character-class regular expressions, so nothing can backtrack.",
          "Never throws. Every failure comes back as a typed reason (`notBase64`, `crc`, `noReference` and so on).",
        ],
      },

      { type: "heading", id: "not-proof", text: "The QR is not proof of payment" },
      { type: "text", text: "The QR holds the transaction number and nothing else cheki uses: no amount and no names. Anyone who knows a transaction number can generate a valid QR for it, checksum included, exactly as shown above." },
      { type: "callout", variant: "warning", title: "A valid QR is only an input", text: "A decoded QR tells cheki which receipt to look up. cheki.et then opens Telebirr's official ethiotelecom receipt page for that number, exactly as if it had been typed. The proof is what that page shows: check the amount, the receiver's name and the date there. Never release goods because a QR scanned cleanly." },
      { type: "text", text: "The same rule holds for every bank and wallet cheki supports: a decoded QR or pasted receipt text is labelled not confirmed, never verified." },
      { type: "text", text: "Telebirr's receipt page only answers Ethiopian networks and blocks cloud servers, cheki.et's included, so cheki.et opens the official receipt page instead of checking it; the page opens on a phone or computer on an Ethiopian network. Direct checks return once a local relay is live. A copy self-hosted on an Ethiopian network checks Telebirr directly today." },

      { type: "heading", id: "use-it", text: "Scan it on cheki.et, or send it to the API" },
      {
        type: "steps",
        items: [
          { title: "Get the receipt", text: "Ask for a screenshot of the Telebirr receipt, or have the customer show it on their phone." },
          { title: "Scan the QR first", text: "On cheki.et, scan the QR with the camera, upload or paste the screenshot, or paste the QR text into the receipt field. cheki reads the transaction number in your browser and selects Telebirr. No readable QR? Paste the receipt link; type the transaction number only as a fallback." },
          { title: "Check the official receipt page", text: "cheki opens Telebirr's official ethiotelecom receipt page for that number; it does not check Telebirr itself. On that page, check that the amount, the receiver's name and the date are the ones you expected before releasing goods." },
        ],
      },
      { type: "text", text: "Developers can send the QR text as `qrData` with bank `telebirr`, or no bank, to `POST /api/verify` or `/api/verify/batch`. No API key is needed:" },
      { type: "code", lang: "bash", code: "curl -X POST https://cheki.et/api/verify \\\n  -H \"Content-Type: application/json\" \\\n  -d '{\"bank\":\"telebirr\",\"qrData\":\"ODAxODAwMDIwNjAxMDI5MTAyMDEzMTgxMjQwMDBBNDE0MjQzMzE0NDMyNDUzMzQ2MzQ2MzA0RTk2OQ==\"}'" },
      { type: "text", text: "The hosted server cannot reach Telebirr, so the response is a 502 with `success: false` and a `fallbackUrl`: the official ethiotelecom receipt page, to open in a browser on an Ethiopian network and check the amount, the receiver's name and the date. Sending a Telebirr QR with another bank named returns 400." },

      { type: "heading", id: "open-questions", text: "Open questions" },
      { type: "text", text: "The format was worked out from one real receipt. Two things are still open: what tag `80` means, and whether other Telebirr receipt types use other tags. If you have a Telebirr QR that cheki rejects, an issue on GitHub (https://github.com/1RB/cheki/issues) with the payload redacted helps. The full format notes are in docs/telebirr-qr.md in the repository." },
    ],
    faq: [
      { q: "What is inside the Telebirr receipt QR code?", a: "Base64 text that decodes to an EMVCo-style TLV written in hex characters. Tag 81 holds the 10-character transaction number, tag 63 is a CRC-16/CCITT-FALSE checksum, and tag 80 is still unexplained. There is no amount and no names in it." },
      { q: "Does a valid Telebirr QR prove the payment happened?", a: "No. Anyone who knows a transaction number can generate a valid QR for it, checksum included. cheki only uses the QR to find the transaction number, then opens Telebirr's official ethiotelecom receipt page for it. Check the amount, the receiver's name and the date on that page." },
      { q: "Why does cheki reject some Telebirr QR codes?", a: "Usually because the checksum does not match, often after the text was retyped or upper-cased: the CRC is computed over the characters exactly as emitted. Paste the receipt link instead, or type the transaction number as a fallback, and if a genuine QR keeps failing, open a GitHub issue with the payload redacted." },
      { q: "Can I send a Telebirr QR to the API?", a: "Yes. Send the QR text as qrData with bank telebirr (or no bank) to POST /api/verify or /api/verify/batch. No API key is needed. The hosted cheki.et cannot reach Telebirr, so it answers 502 with a fallbackUrl, the official ethiotelecom receipt page, where you check the amount, the receiver's name and the date. A copy self-hosted on an Ethiopian network checks Telebirr directly." },
    ],
    related: ["boa-qr-code-receipts", "cbe-receipt-qr-code", "ethiopian-bank-receipt-formats"],
    relatedPages: ["/banks/telebirr", "/docs"],
    seo: {
      title: "Telebirr Receipt QR Code: What's Inside and How to Decode It",
      description: "What the Telebirr receipt QR holds: base64, an EMVCo-style TLV, a CRC-16 checksum and the transaction number. A Python decoder, and why it is not proof.",
      keywords: ["telebirr receipt qr code", "telebirr qr code", "telebirr payment qr code", "decode telebirr qr", "telebirr transaction number", "telebirr receipt verification", "EMVCo TLV CRC-16"],
    },
  },
  {
    slug: "contribute-new-bank",
    title: "How to Add a New Bank to cheki (Community Guide)",
    description:
      `cheki supports ${TOTAL_BANK_COUNT} Ethiopian banks but only ${LIVE_BANK_COUNT} are live. Here's how you can help add the rest. No coding required, just share a receipt. For developers: how to write a parser and submit a PR.`,
    category: "open-source",
    excerpt:
      `${IN_DEVELOPMENT_BANK_COUNT} Ethiopian banks and wallets still need confirmed receipt endpoints. You can help by sharing a receipt, writing a parser, or reporting broken endpoints. Here's the complete community contribution guide.`,
    date: "2026-06-19",
    updated: "2026-11-16",
    readTime: "5 min",
    content: [
      { type: "text", text: `cheki lists ${TOTAL_BANK_COUNT} Ethiopian banks and wallets, but only ${LIVE_BANK_COUNT} are live. The remaining ${IN_DEVELOPMENT_BANK_COUNT} are listed as 'in development' because we haven't confirmed their public receipt endpoints yet. This is where the community comes in.` },

      { type: "callout", variant: "tip", title: "No coding required", text: "The most valuable contribution is a receipt. If you use a bank we don't support yet, share a receipt screenshot or URL and we'll do the technical work." },

      { type: "heading", text: "Option 1: Share a receipt (easiest)" },
      { type: "text", text: "If you have a receipt from a bank marked 'In development' on cheki, here's what we need:" },
      {
        type: "list",
        items: [
          "A screenshot of the full receipt (or the receipt URL if the bank has a share feature)",
          "The QR code on the receipt (if there is one), scan it with any QR reader and send us the decoded text",
          "The transaction reference number",
          "The bank name",
        ],
      },
      { type: "text", text: "Send the link through the private 'Help us add' box on the bank's page on cheki.et. It goes only to the maintainers, is used only to build the parser, and is deleted afterwards. Do not paste receipt links in public GitHub issues; for those, use the bank request form with a redacted pattern. Every endpoint we know is documented on the endpoints reference page (cheki.et/endpoints)." },
      { type: "callout", variant: "warning", title: "Privacy", text: "For the private form, cover full account numbers, phone numbers and names with a solid box. Leave the reference and the QR code visible: that is what the parser is built from. For a public GitHub issue, cover those too (see below)." },
      ...REDACT_BEFORE_SHARING,

      { type: "heading", text: "Option 2: Write a parser (for developers)" },
      { type: "text", text: "If you can code, you can add a bank yourself. cheki's architecture is hexagonal. Each bank is a self-contained parser module. Here's the process:" },
      {
        type: "steps",
        items: [
          { title: "Fork the repo", text: "Go to github.com/1RB/cheki, click Fork, clone your fork locally." },
          { title: "Create a parser file", text: "Create src/lib/parsers/{bankcode}.ts. Extend BaseParser and implement buildUrl() and parse(). Look at telebirr.ts or dashen.ts for examples." },
          { title: "Register the parser", text: "Add your parser to src/lib/parsers/index.ts. It takes one import and one registerParser() call." },
          { title: "Add the bank to banks.ts", text: "Add a bank entry with code, name, endpoint, description, FAQ, and SEO metadata. Set status to 'live' if the endpoint works." },
          { title: "Write tests", text: "Create tests/parsers/{bankcode}.test.ts. Test buildUrl(), parse() with sample data, and edge cases (not found, empty response)." },
          { title: "Submit a PR", text: "Push to your fork and open a pull request. Include the receipt URL format in the PR description so we can verify." },
        ],
      },
      { type: "text", text: "The parser interface is simple:" },
      { type: "code", lang: "typescript", code: "class MyBankParser extends BaseParser {\n  readonly bankId = \"mybank\";\n  readonly bankName = \"My Bank\";\n  readonly responseType = \"html\" as const; // or \"json\" or \"pdf\"\n\n  buildUrl(ref: string, account?: string): string {\n    return `https://mybank.com/receipt/${ref}`;\n  }\n\n  parse(data: string | Buffer, contentType: string): ParsedReceipt {\n    // Parse the HTML/JSON/PDF response\n    // Return { verified: true, senderName, receiverName, amount, ... }\n  }\n}" },

      { type: "heading", text: "Option 3: Report broken endpoints" },
      { type: "text", text: "Banks occasionally change their receipt URL formats. If you notice that a bank that used to work on cheki is now returning errors, open a GitHub issue with:" },
      {
        type: "list",
        items: [
          "The bank name",
          "The error message you see",
          "The reference number you tried (so we can test)",
          "What the receipt looks like in the bank's own app (screenshot if possible)",
        ],
      },
      { type: "text", text: "Because cheki is open source, anyone can submit a fix, not just the original developers. This is the advantage of community-built tools over closed services like check.et and verify.et." },

      { type: "heading", text: "Current coverage status" },
      {
        type: "table",
        headers: ["Status", "Count", "Banks"],
        rows: [
          ["Live, checked directly", String(DIRECT_BANK_COUNT), directBankList()],
          ["Live, via the official receipt page", String(LIVE_BANK_COUNT - DIRECT_BANK_COUNT), linkOutNote()],
          ["In development", String(IN_DEVELOPMENT_BANK_COUNT), "Every other bank on the banks page, including the eBirr tenants Nib and Ahadu. Each goes live once a real receipt confirms its parser."],
        ],
      },

      { type: "heading", text: "Why community matters for Ethiopian fintech" },
      { type: "text", text: "Ethiopia has 30+ licensed banks, but most receipt verification services (check.et, verify.et, qbirr, tinaverify) only support 6-10. The long tail of smaller and newer banks gets ignored because it's not profitable enough for paid services." },
      { type: "text", text: "Open source changes this. Every contribution, whether it's a receipt screenshot or a full parser, helps cover a bank that paid services won't bother with. The community can move faster than any single company." },
      { type: "callout", variant: "success", title: "Every receipt counts", text: "One receipt from a bank we don't support is enough to start verifying it for every cheki user. You do not need to write code." },
    ],
    faq: [
      { q: "Do I need to know how to code to contribute?", a: "No. The most valuable contribution is a receipt from a bank we don't support yet. Send us a screenshot or URL and we'll handle the technical work." },
      { q: "Is it safe to share my receipt?", a: "Through the private form, yes, once you cover your full account number, phone number and names with a solid box. We only need the receipt structure, the reference and the QR code. Never share your PIN, password, or OTP." },
      { q: "How long does it take to add a new bank?", a: "If we have a receipt to reverse-engineer, usually within a day. If a developer submits a complete parser with tests, we merge it the same day." },
      { q: "Can I add a bank that no verification service supports?", a: `Yes. That's the whole point. If you find the receipt endpoint, we'll add it. cheki lists ${TOTAL_BANK_COUNT} banks and wallets, including the ones no paid service covers yet, not just the profitable ones.` },
      { q: "What if a bank doesn't have a public receipt endpoint?", a: "Some banks may not have receipt sharing yet. In that case, we list them as 'researching' and wait until they launch a digital receipt system. We don't fake it." },
    ],
    related: ["open-source-ethiopian-fintech", "contribute-translations", "ethiopian-bank-receipt-formats"],
    relatedPages: ["/endpoints"],
    seo: {
      title: "How to Add a New Bank to cheki (Community Guide)",
      description: "Help cheki support all Ethiopian banks. Share a receipt, write a parser, or report broken endpoints. No coding required to contribute.",
      keywords: ["cheki contribute", "add bank to cheki", "ethiopian bank receipt endpoint", "open source ethiopian fintech", "cheki community", "help add banks"],
    },
  },
  {
    slug: "contribute-translations",
    title: "Help translate cheki into your language",
    category: "open-source",
    description: "cheki is built for Ethiopia. Add Amharic, Oromiffa, Tigrinya, or any other language. No coding required: just edit a JSON file.",
    excerpt: "Translate cheki's interface into your language. No coding required. English and Amharic are live; we need Oromiffa, Tigrinya, Somali, and more.",
    readTime: "5 min",
    date: "2026-06-20",
    updated: "2026-10-07",
    content: [
      { type: "text", text: "cheki is open source and free, but it's only useful if people can read it. Right now the interface is in English and Amharic. We want to add Oromiffa, Tigrinya, Somali, and any other language the community needs." },
      { type: "text", text: "You do not need to be a developer to translate cheki. Translations live in a single JSON file per language. If you can edit text, you can translate it." },

      { type: "heading", text: "How translation works" },
      { type: "text", text: "Every piece of user-facing text in cheki has a key. For example, the hero title is stored as 'hero.title'. The English file says 'Verify an Ethiopian bank receipt for free'. The Amharic file says 'የኢትዮጵያ የባንክ ደረሰኞችን በነፃ ያረጋግጡ'." },
      { type: "text", text: "To add a new language, you copy the English file, translate each value, and submit it. The site will automatically load the new language once the file is merged." },

      { type: "heading", text: "Two ways to contribute" },
      {
        type: "list",
        items: [
          "GitHub: Fork github.com/1RB/cheki, copy src/lib/i18n/translations.ts, add your locale, and open a pull request.",
          "Telegram: Send translated text to @raysterminalbot and we will format it into the codebase for you.",
        ],
      },

      { type: "heading", text: "What to translate first" },
      {
        type: "list",
        items: [
          "Navigation labels (Verify, Banks, Guides, Developers, Compare)",
          "Hero text and the verify form",
          "Bank status labels (Live, In development)",
          "Footer links and legal text",
          "Compare page section headers",
        ],
      },

      { type: "heading", text: "File structure" },
      { type: "text", text: "Translations are in src/lib/i18n/translations.ts. Each locale is a top-level object with the same keys as English. If a key is missing in a new language, the site falls back to English so nothing breaks." },
      { type: "text", text: "We keep all languages in one file so reviewers can see gaps easily. For now, focus on the strings used by the homepage, banks page, and footer. Guide articles and SEO pages stay in English until there is demand for translation." },

      { type: "heading", text: "Quality standards" },
      { type: "text", text: "Use the formal or informal tone that fits your language best. Keep bank names in English unless there is a widely accepted local spelling. Test your translation by running the site locally if you can, or just send us the text and we'll verify it renders correctly." },

      { type: "callout", variant: "success", title: "Start with one screen", text: "You don't have to translate everything. Even translating the hero and navigation helps a lot of users. We can merge partial translations and fill in the rest later." },
    ],
    faq: [
      { q: "Do I need to know how to code?", a: "No. You can translate the text in a message or document and we will add it to the code. If you know GitHub, opening a pull request is even faster." },
      { q: "Can I translate only part of the site?", a: "Yes. The site falls back to English for any missing keys. Partial translations are useful and welcome." },
      { q: "Which languages does cheki need most?", a: "Oromiffa, Tigrinya, Somali, and Sidama are the most requested. Any Ethiopian language is welcome." },
      { q: "Will machine translation be accepted?", a: "We prefer human translation. Machine translation is okay as a starting point if a native speaker reviews it before merge." },
      { q: "Can I translate guide articles too?", a: "Yes, but guide articles are much longer. Start with the interface strings. Once a language has good coverage, we can discuss translating specific guides." },
    ],
    related: ["contribute-new-bank", "open-source-ethiopian-fintech", "free-receipt-verification-no-api-key"],
    seo: {
      title: "Translate cheki into your language",
      description: "Help translate cheki into Amharic, Oromiffa, Tigrinya, Somali, or any Ethiopian language. No coding required. Open source community translation.",
      keywords: ["cheki translation", "translate cheki", "cheki amharic", "cheki oromiffa", "cheki tigrinya", "open source translation"],
    },
  },
  {
    slug: "confirm-bank-transfer-before-releasing-goods",
    // Buyer question from the OpenAEO audit: "best way for a
    // shop to confirm a bank transfer". The per-bank how-to stays on
    // /banks/{code}; this page is the counter, delivery and online-order
    // routine that works for every bank.
    title: "How to Confirm a Bank Transfer Before You Hand Over the Goods",
    description:
      "How an Ethiopian shop, delivery rider or online seller confirms a CBE, Telebirr or other bank transfer before releasing goods: ask for the QR or link, check it with the bank, match three fields, log the reference.",
    category: "business",
    excerpt:
      "A transfer is confirmed only when the bank's own record says so. The routine for the counter, the door and the online order: ask for the QR or link, check it with the bank, match amount, receiver and date, and log the reference.",
    date: "2026-12-06",
    updated: "2026-12-07",
    readTime: "6 min",
    content: [
      { type: "text", text: "**Short answer:** ask the customer for the receipt's QR code or link, not a screenshot. Check it on cheki.et, a free and open-source receipt checker that asks the bank's own receipt record. Release the goods only when the result is green and the amount, the receiver (you) and the date match the sale. Then write the reference down so the same receipt cannot be used twice." },
      { type: "text", text: "This works the same for every bank cheki checks. The step-by-step page for one bank, with the exact reference format it uses, is that bank's page: [check a CBE receipt](/banks/cbe), [check a Telebirr receipt](/banks/telebirr), or any other bank under https://cheki.et/banks." },

      { type: "heading", id: "four-steps", text: "The four steps, for every sale" },
      {
        type: "steps",
        items: [
          { title: "Ask for the QR or the link", text: "The QR code on the receipt, or the receipt link from the bank's SMS or app, carries everything the bank needs to find the payment. A bare number often is not enough: BOA and older CBE receipts also need account digits, and CBE Birr the payer's phone." },
          { title: "Check it with the bank", text: "Scan the QR with your phone on cheki.et, or paste the link. cheki fetches the receipt from the bank that issued it. You do not need an account or an API key." },
          { title: "Match three things", text: "The amount (the full amount, not close to it), the receiver (your name and the last digits of your account or phone) and the date. A real receipt for someone else's account is not your money." },
          { title: "Log the reference", text: "Keep a list of every reference you accept, with the order it paid for. A genuine receipt shown a second time passes every other check." },
        ],
      },

      { type: "heading", id: "what-results-mean", text: "What each result means" },
      {
        type: "table",
        headers: ["You see", "What it means", "What to do"],
        rows: [
          ["Green (verified)", "The bank's own record confirmed the receipt", "Match amount, receiver and date, then release the goods"],
          ["Not found", "The bank has no record of that reference", "Do not release. Ask for the QR or link: a typo and a made-up reference look the same"],
          ["Could not check", "The bank did not answer, or blocks cloud servers", "Not confirmed. Open the receipt link yourself and compare the details, or wait"],
          ["Decoded or parsed only", "cheki read the QR or the pasted text, but the bank did not confirm it", "Not proof of payment. Ask for the receipt link"],
        ],
      },
      { type: "text", text: "A failed check never means fake on its own. It means not confirmed. Telebirr, M-Pesa and Berhan only answer Ethiopian networks, so for those cheki opens the official receipt page: open it on a phone on mobile data or local Wi-Fi, and compare the amount, the receiver and the date there. You can also check a Telebirr payment in the Telebirr app under Accounts, then Verify Payment." },

      { type: "heading", id: "at-the-counter", text: "At the counter" },
      { type: "list", items: [
        "Put cheki.et on the shop phone's home screen. It installs as a web app; there is nothing to sign up for.",
        "Ask every customer the same way: \"Please show me the QR on your receipt.\" The same question for everyone means no one feels singled out.",
        "Check before you bag the goods, not after. Time pressure is how fake screenshots get through: a real payment can be checked in a few seconds.",
        "Write the reference next to the sale in your book or POS, so a second cashier cannot accept it again.",
      ]},

      { type: "heading", id: "on-delivery", text: "On delivery" },
      { type: "text", text: "Riders collecting a transfer at the door do the same four steps on their own phone. At the end of the day, check all of the day's receipts again in one batch: POST /api/verify/batch takes up to 20 receipts per call, and anything that does not come back verified: true is followed up the next morning." },

      { type: "heading", id: "online-orders", text: "For online orders" },
      { type: "text", text: "Have your backend call POST /api/verify with the bank and the receipt link before the order ships, then compare amount and receiverAccount with the order. Count it as paid only when the response has verified: true. The hosted API needs no key and has fair per-IP rate limits (verify 30 per minute, batch 5 per minute); self-host with Docker for more. SDKs exist for TypeScript, Python, Go, PHP and Dart." },
      { type: "code", lang: "bash", code: 'curl -X POST https://cheki.et/api/verify \\\n  -H "Content-Type: application/json" \\\n  -d \'{"bank":"cbe","reference":"https://mbreciept.cbe.com.et/fHCxExampleRcpt01"}\'' },

      { type: "heading", id: "if-the-bank-is-down", text: "If the bank's receipt page is down" },
      { type: "text", text: "cheki's status page (https://cheki.et/status) checks every bank's receipt endpoint once a day and says which ones answer. If a bank is down, cheki says it could not check, never that the receipt is fake. Until it is back, open the receipt link from the customer's SMS yourself and compare the amount, the receiver and the date before you hand anything over." },

      { type: "callout", variant: "warning", title: "What a check cannot do", text: "A bank-confirmed receipt proves the money moved to the account it names. It does not stop a customer paying and later disputing the transfer with their bank, and cheki does not keep your list of used references for you: log them yourself." },
    ],
    faq: [
      { q: "Is a screenshot enough proof of payment?", a: "No. A screenshot, a PDF or an SMS is a picture of a payment and can be edited or reused. Only the bank's own record of the reference proves the money moved. Ask for the receipt QR or link and check it with the bank." },
      { q: "What should I check on a confirmed receipt?", a: "Three things: the amount is the full amount of the sale, the receiver is you (your name and the last digits of your account or phone), and the date fits the sale. Then log the reference so it cannot be used twice." },
      { q: "Can a customer reuse a real receipt?", a: "Yes. A genuine receipt from an earlier payment, even from the same morning, passes every other check. Keep a list of the references you accept and refuse one you have already seen." },
      { q: "Do I need an account or an API key to confirm a transfer?", a: "No. cheki.et is free with no signup and no API key. The hosted API has fair per-IP rate limits (verify 30 per minute, batch 5 per minute); self-host with Docker if you need more." },
      { q: "What if the check says it could not reach the bank?", a: "That means not confirmed, not fake. Open the receipt link from the customer's SMS yourself and compare the amount, the receiver and the date, or wait and check again. Telebirr and M-Pesa only answer Ethiopian networks, so cheki opens their official receipt page instead." },
    ],
    related: ["payment-fraud-ethiopia", "ethiopian-mobile-money-ussd-codes", "which-bank-is-this-receipt-from"],
    relatedPages: ["/banks", "/banks/cbe"],
    seo: {
      title: "How to Confirm a Bank Transfer Before Releasing Goods (Ethiopia)",
      description: "The routine for Ethiopian shops, riders and online sellers: ask for the receipt QR or link, check it with the bank, match amount, receiver and date, log the reference.",
      keywords: ["confirm bank transfer ethiopia", "check bank transfer before delivery", "how to confirm payment ethiopia shop", "verify customer payment ethiopia", "cash on delivery transfer check", "proof of payment ethiopia", "is a screenshot proof of payment"],
    },
  },
  {
    slug: "which-bank-is-this-receipt-from",
    // Buyer question from the audit: "which bank is this receipt from". Answers
    // it from the receipt link's host and the reference's shape; the full
    // per-format reference stays in ethiopian-bank-receipt-formats.
    title: "Which Bank Is This Receipt From? How to Tell an Ethiopian Receipt's Bank",
    description:
      "Tell which Ethiopian bank or wallet a receipt came from by its link's host or its reference's shape, why some hosts don't look like the bank, and which references fit more than one bank.",
    category: "business",
    excerpt:
      "A receipt link names its bank by its host, even when the host doesn't look like the bank. A bare reference often fits more than one bank. Here is how to tell, and when to ask the customer.",
    date: "2026-12-06",
    updated: "2026-12-07",
    readTime: "5 min",
    content: [
      { type: "text", text: "**Short answer:** look at the receipt link, not the picture. Every Ethiopian bank and wallet publishes receipts on its own fixed host, so the host names the bank. cheki.et, a free and open-source receipt checker, reads the bank from a pasted link or a scanned QR on its own. A bare reference number is different: several banks use the same shape, so you choose the bank, or better, ask the customer for the QR or link." },

      { type: "heading", id: "by-link", text: "By the receipt link's host" },
      { type: "text", text: "These are the hosts cheki knows. A link on any other host is rejected and never fetched." },
      {
        type: "table",
        headers: ["Receipt link starts with", "Bank or wallet"],
        rows: [
          ["mbreciept.cbe.com.et (spelled \"reciept\" by CBE)", "Commercial Bank of Ethiopia (CBE)"],
          ["transactioninfo.ethiotelecom.et/receipt/", "Telebirr"],
          ["cs.bankofabyssinia.com/slip/", "Bank of Abyssinia (BOA)"],
          ["m-pesabusiness.safaricom.et", "M-Pesa Ethiopia"],
          ["receipts.dashenbanksc.com", "Dashen Bank"],
          ["awashpay.awashbank.com:8225", "Awash Bank"],
          ["share.zemenbank.com", "Zemen Bank"],
          ["cbepay1.cbe.com.et", "CBE Birr"],
          ["receipts.siinqeebank.com:871", "Siinqee Bank"],
          ["receipt.ebirr.com/{tenant}/", "eBirr: the tenant names the institution (kaafimf is KAAFI; also Nib, Wegagen, Ahadu, Coopbank)"],
          ["transinfo.wegagenbanksc.com.et:8183", "Wegagen Bank"],
          ["abaymobile.com.et/info/", "Abay Bank"],
          ["receipt.amharabank.com.et or transaction.amharabank.com.et", "Amhara Bank"],
          ["online.bunnabanksc.com", "Bunna Bank"],
          ["receipt.zamzambank.com.et/receipt/", "ZamZam Bank"],
          ["receipt.hijradigital.com/pdf", "Hijra Bank"],
          ["invoice.rammisbank.et/pdf", "Rammis Bank"],
          ["transactioninfo.berhanonline.et/ereceipt/", "Berhan Bank"],
        ],
      },
      { type: "callout", variant: "info", title: "Hosts that don't look like the bank", text: "Some genuine hosts don't carry the bank's own name: Hijra's receipts are on receipt.hijradigital.com, Abay's on abaymobile.com.et, and KAAFI's on eBirr's shared receipt.ebirr.com. An unfamiliar host is not a sign of a fake by itself. A lookalike of a known host is: check the address letter by letter, or paste it into cheki, which only fetches hosts on this list." },

      { type: "heading", id: "by-reference", text: "By the reference number's shape" },
      { type: "text", text: "When all you have is a number, its shape narrows the bank down, but does not always settle it:" },
      {
        type: "table",
        headers: ["The reference looks like", "Usually", "Watch out"],
        rows: [
          ["10 letters and digits starting with DET, CHQ, DAB, DJA, DEL, ADQ... (e.g. DET0SAMPLE)", "Telebirr", "Telebirr only answers Ethiopian networks"],
          ["FT plus 10 letters and digits (e.g. FT26SAMPLE01)", "An older CBE receipt", "An Amhara Bank FT reference has the same shape (e.g. FT26001SAMPL): choose Amhara Bank for one"],
          ["16 characters (e.g. B22WDTI00SAMPLE1)", "Dashen FT Ref", "Not the longer Transaction Ref Dashen's app also shows"],
          ["16 characters (e.g. 108IBET250000001)", "Zemen Reference No", "Needs the last 8 digits of the payer's account too"],
          ["16 characters (e.g. 000FTRM250000001)", "Abay Reference No", "The Reference No alone returns not found: use the share link"],
          ["10 or 11 letters and digits (e.g. CHK0000001)", "CBE Birr receipt number", "Needs the payer's phone number too"],
          ["Digits only (e.g. 12345678)", "A ZamZam receipt id, or a Hijra or Rammis refNo", "Choose the bank: the number alone doesn't say which"],
        ],
      },
      { type: "text", text: "That is why cheki lists every bank a typed reference fits and lets you pick. A QR or a link never needs a bank chosen." },

      { type: "heading", id: "by-sms", text: "By the SMS or the app" },
      { type: "text", text: "The bank's confirmation SMS usually carries the receipt link, which settles the bank. The sender name on an SMS proves nothing on its own: SMS sender names are not authenticated on most networks, so a fake can land in the same thread as real bank messages. Use the link inside it, then check that link with the bank." },

      { type: "heading", id: "then-check", text: "Then check it with that bank" },
      { type: "text", text: "Knowing the bank only tells you where to ask. Paste the link or scan the QR on cheki.et: it asks that bank's own record and shows the amount, sender, receiver and date. Green means the bank confirmed it; anything else means not yet confirmed. Each bank's page under https://cheki.et/banks lists exactly what that bank needs; the two most common are [CBE receipt check](/banks/cbe) and [Telebirr receipt check](/banks/telebirr)." },
    ],
    faq: [
      { q: "How do I know which bank a receipt is from?", a: "Look at the receipt link's host: every Ethiopian bank and wallet publishes receipts on its own fixed host (mbreciept.cbe.com.et for CBE, transactioninfo.ethiotelecom.et for Telebirr, receipt.hijradigital.com for Hijra, and so on). Paste the link or scan the QR on cheki.et and it detects the bank for you." },
      { q: "Do I have to pick the bank on cheki?", a: "Not for a link or a QR code: those name their own bank. A typed reference often fits more than one bank's pattern, so cheki lists the matching banks and you choose one." },
      { q: "Is an FT reference always CBE?", a: "No. An older CBE FT reference and an Amhara Bank FT reference have the same 12-character shape. If the customer paid from Amhara Bank, choose Amhara Bank; a bare FT reference is never sent to Amhara unless you do." },
      { q: "Is a receipt link on an unfamiliar website fake?", a: "Not necessarily. Hijra, Abay and KAAFI publish receipts on hosts that don't carry the bank's own name. What matters is that the host is exactly one the bank uses; cheki only fetches the hosts it knows and rejects any other link." },
    ],
    related: ["ethiopian-bank-receipt-formats", "islamic-bank-receipts-zamzam-hijra-rammis", "confirm-bank-transfer-before-releasing-goods"],
    relatedPages: ["/banks", "/endpoints"],
    seo: {
      title: "Which Bank Is This Receipt From? Identify an Ethiopian Receipt",
      description: "Tell which Ethiopian bank or wallet a receipt came from by its link's host or its reference's shape. CBE, Telebirr, Dashen, Amhara, Hijra and more.",
      keywords: ["which bank is this receipt from", "identify ethiopian bank receipt", "ethiopian receipt link domains", "FT reference which bank", "cbe or amhara FT reference", "receipt link genuine ethiopia", "fake receipt link ethiopia"],
    },
  },
  {
    slug: "islamic-bank-receipts-zamzam-hijra-rammis",
    // Buyer question from the audit: verifying receipts from Ethiopia's
    // Islamic banks, which most verifiers do not cover. Facts come from the
    // manifest entries for zamzam, hijra and rammis. Each bank's own checker
    // stays on /banks/{code}; this page compares the three.
    title: "Verifying ZamZam, Hijra and Rammis Bank Receipts: What Each One Needs",
    description:
      "How to check a receipt from ZamZam Bank and Hijra Bank, Ethiopia's Islamic banks, and from Rammis Bank: which link or number each needs, what the bank's record shows, and what to do when its receipt page is down.",
    category: "business",
    excerpt:
      "ZamZam and Hijra are Islamic banks; Rammis shares Hijra's receipt template. Each publishes receipts differently, and none of the three needs an account number. What to ask for, and what comes back.",
    date: "2026-12-06",
    updated: "2026-12-06",
    readTime: "5 min",
    content: [
      { type: "text", text: "**Short answer:** ask for the receipt's QR code or link. ZamZam's link ends in a numeric receipt id; Hijra's and Rammis' QR codes link to a receipt PDF on the bank's own host. Paste it into cheki.et, a free and open-source receipt checker, and it asks that bank's record and shows the amount, the date and the parties. None of the three needs an account number. Support for all three is in beta." },
      { type: "text", text: "ZamZam Bank and Hijra Bank are Islamic banks, both established in 2021. Rammis Bank, established in 2022, is one of Ethiopia's newest banks and uses the same receipt template as Hijra." },

      { type: "heading", id: "at-a-glance", text: "The three banks at a glance" },
      {
        type: "table",
        headers: ["", "ZamZam Bank", "Hijra Bank", "Rammis Bank"],
        rows: [
          ["Ask for", "The receipt link, or the number at its end", "The link in the receipt QR, or its refNo", "The link in the receipt QR, or its TNX-REF"],
          ["Receipt link", "receipt.zamzambank.com.et/receipt/{id}", "receipt.hijradigital.com/pdf?refNo={number}", "invoice.rammisbank.et/pdf?refNo={number}"],
          ["What the bank returns", "JSON", "PDF", "PDF"],
          ["Account number needed", "No", "No", "No"],
          ["What cheki shows", "Amount, date (no time) and the ZamZam account holder", "Amount, date, both names and both accounts", "Amount, date and both sides"],
          ["Accounts", "Masked by cheki to the first digit and last 4", "Masked by Hijra", "Full on newer receipts; cheki masks them"],
          ["Watch out", "The printed transaction reference does not work; only the number from the link", "The receipt does not print the refNo; it is in the QR link", "Older receipts (June 2025) print no TNX-REF; use the QR link"],
        ],
      },

      { type: "heading", id: "zamzam", text: "ZamZam Bank" },
      { type: "text", text: "A ZamZam receipt link (receipt.zamzambank.com.et/receipt/...) opens a web app whose data comes from ZamZam's own JSON service. cheki looks the receipt id up there and confirms that ZamZam has the record, with its amount, its date and the ZamZam account holder. The record does not say directly whether the holder paid or received: cheki infers it from the record's debit/credit flag, one reason ZamZam support is in beta. The receipt id is the number at the end of the link (8 digits on the receipts seen so far), not the transaction reference printed on the receipt." },
      { type: "text", text: "Check one: https://cheki.et/banks/zamzam" },

      { type: "heading", id: "hijra", text: "Hijra Bank" },
      { type: "text", text: "The QR on a Hijra receipt links to a public receipt PDF on receipt.hijradigital.com. cheki reads it and shows the amount, the date, both names and both accounts, masked by Hijra. The receipt does not print the number in the link, so scan the QR or paste the link rather than typing what the receipt shows. An unknown number answers not found." },
      { type: "text", text: "Check one: https://cheki.et/banks/hijra" },

      { type: "heading", id: "rammis", text: "Rammis Bank" },
      { type: "text", text: "Rammis receipts are PDFs on invoice.rammisbank.et, on the same template as Hijra's. The QR on the receipt is that link. Newer receipts (from December 2025) also print the number as TNX-REF, and cheki checks that the two match. Newer receipts print full account numbers; cheki masks them before showing, returning or caching anything." },
      { type: "text", text: "Check one: https://cheki.et/banks/rammis" },

      { type: "heading", id: "when-down", text: "When the receipt page is down" },
      { type: "text", text: "Hijra's and Rammis' receipt hosts were serving an expired TLS certificate when checked on 2 December 2026; cheki reaches them through a temporary key pin until 1 January 2027. cheki's status page (https://cheki.et/status) checks each bank's receipt endpoint daily. When a bank does not answer, cheki says it could not check, never that the receipt is fake. Until it is back, open the link from the receipt QR yourself and compare the amount, the receiver and the date before you hand anything over." },

      { type: "heading", id: "then-match", text: "Then match the details" },
      { type: "text", text: "A receipt the bank confirms only proves a payment happened. Before you release goods, match the amount, the receiver (you) and the date with the sale, and keep the reference so the same receipt cannot be used twice." },
    ],
    faq: [
      { q: "How do I verify a receipt from an Islamic bank in Ethiopia?", a: "Ask for the receipt's QR code or link and paste it into cheki.et. For ZamZam Bank that is the receipt.zamzambank.com.et link (or the number at its end); for Hijra Bank the receipt.hijradigital.com link in the receipt QR. cheki asks the bank's own record and shows the amount, the date and the parties. No account number is needed." },
      { q: "Can I verify a ZamZam receipt with the reference printed on it?", a: "No. ZamZam's receipt service is looked up by the numeric id at the end of the receipt link, not by the transaction reference printed on the receipt. Ask for the link." },
      { q: "Where is the number on a Hijra receipt?", a: "It isn't printed. It is in the link the receipt's QR code holds (receipt.hijradigital.com/pdf?refNo=...). Scan the QR or paste the link." },
      { q: "Are Hijra and Rammis receipts the same?", a: "They use the same receipt template, as PDFs on each bank's own host. Newer Rammis receipts also print the number as TNX-REF and show full account numbers, which cheki masks." },
    ],
    related: ["confirm-bank-transfer-before-releasing-goods", "which-bank-is-this-receipt-from", "payment-fraud-ethiopia"],
    relatedPages: ["/banks/zamzam", "/banks/hijra"],
    seo: {
      title: "Islamic Bank Receipts in Ethiopia: ZamZam, Hijra and Rammis",
      description: "Check ZamZam, Hijra and Rammis Bank receipts against each bank's own record: which link or number each needs, what comes back, and what to do when it is down. Free.",
      keywords: ["islamic bank receipt ethiopia", "interest-free bank receipt verification", "zamzam hijra rammis receipt", "ethiopian islamic bank transfer check", "hijra bank receipt qr", "zamzam receipt id", "rammis TNX-REF"],
    },
  },
  {
    slug: "ethiopian-mobile-money-ussd-codes",
    // Buyer question from the audit: "ebirr code", "cbe birr code", "telebirr
    // code", "ebirr ussd" (~3,500 GSC impressions, few clicks). Only codes
    // confirmed on each provider's own site are listed, with that source.
    // Not a checker page: checking a receipt stays on /banks/{code}, which
    // every row links to.
    title: "Ethiopian Mobile Money USSD Codes (Telebirr, CBE Birr, M-Pesa, eBirr)",
    description:
      "The USSD codes for Telebirr, CBE Birr, M-Pesa Ethiopia and the eBirr wallets (Kaafi, COOPay, Nib), each from the provider's own site, and why dialing one is not proof that someone paid you.",
    category: "business",
    excerpt:
      "Telebirr is *127#, CBE Birr *847#, M-Pesa *733#; Kaafi Ebirr, COOPay-Ebirr and Nib E-Birr each have their own code. A code opens your own wallet. It is not proof of payment: check the receipt with the bank instead.",
    date: "2026-12-07",
    updated: "2026-12-07",
    readTime: "4 min",
    content: [
      { type: "text", text: "**Short answer:** Telebirr is *127# (balance *127*5#), CBE Birr is *847#, M-Pesa Ethiopia is *733#, Kaafi Ebirr is *602#, COOPay-Ebirr is *841# and Nib E-Birr is *617#. Each code is taken from the provider's own website, linked below. A USSD code opens your own wallet menu on your own phone. It does not show whether a customer paid you: for that, check the customer's receipt with the bank on cheki.et, a free and open-source receipt checker." },

      { type: "heading", id: "codes", text: "USSD codes by wallet" },
      {
        type: "table",
        headers: ["Wallet", "Run by", "Dial", "Official source", "Check a receipt"],
        rows: [
          ["Telebirr", "Ethio telecom", "*127# (balance: *127*5#)", "https://ethiotelecom.et/getting-started", "[Check a Telebirr receipt](/banks/telebirr)"],
          ["CBE Birr", "Commercial Bank of Ethiopia", "*847#", "https://combanketh.et/cbe-birr", "[Check a CBE Birr receipt](/banks/cbebirr)"],
          ["M-Pesa Ethiopia", "Safaricom Ethiopia", "*733#", "https://m-pesa.safaricom.et/faqs", "[Check an M-Pesa receipt](/banks/mpesa)"],
          ["Kaafi Ebirr", "KAAFI Microfinance", "*602#", "https://ebirr.com", "[Check a Kaafi Ebirr receipt](/banks/kaafi)"],
          ["COOPay-Ebirr", "Cooperative Bank of Oromia", "*841#", "https://coopbankoromia.com.et", "[Check a COOPay-Ebirr receipt](/banks/ebirr)"],
          ["Nib E-Birr", "Nib International Bank", "*617#", "https://nibbanksc.com", "[Check a Nib E-Birr receipt](/banks/ebirr)"],
        ],
      },
      { type: "callout", variant: "info", title: "eBirr is a platform, not one wallet", text: "Kaafi Ebirr, COOPay-Ebirr and Nib E-Birr all run on the eBirr platform, but each institution has its own code. There is no single \"eBirr code\": dial the one for the institution that holds your wallet. Codes for other eBirr partners are not listed here because we could not confirm them on the institution's own site." },
      { type: "text", text: "Whether a USSD session costs anything is set by the wallet and your mobile operator, not by cheki. The provider's page above is the place to check." },

      { type: "heading", id: "not-proof", text: "A USSD code is not proof of payment" },
      { type: "text", text: "A USSD menu shows your own wallet: your balance, your transfers, your settings. It cannot show what is in someone else's wallet, and a customer showing you their phone screen is no better than a screenshot. Screens and SMS messages can be faked, and SMS sender names are not authenticated on most networks." },
      { type: "text", text: "The only thing that confirms a payment is the bank's or wallet's own record of the receipt. If you received the money, your own wallet history shows it too; if you can't see your history at the moment of the sale, check the customer's receipt with the bank." },
      { type: "callout", variant: "warning", title: "Only dial codes from the provider", text: "Dial codes you got from the provider's own website, app or SIM pack. A code a stranger sends you over SMS, Telegram or a phone call can open a payment or transfer menu in your own wallet." },

      { type: "heading", id: "check-receipt", text: "How to check a receipt from each wallet" },
      {
        type: "list",
        items: [
          "Telebirr: ask for the transaction number or the Payment QR on the receipt. Telebirr blocks cloud servers, so cheki.et opens the official receipt page for you to check the amount and receiver yourself. Direct checks return once a local relay is live. [Check a Telebirr receipt](/banks/telebirr) on Ethio Telecom's official receipt page.",
          "CBE mobile banking (not CBE Birr): ask for the receipt link (mbreciept.cbe.com.et/...) or its QR. [Check a CBE receipt](/banks/cbe) against CBE's own record.",
          "CBE Birr: ask for the receipt number and the payer's phone number, or the QR on the receipt. cheki asks CBE Birr's own server for the receipt. [Check a CBE Birr receipt](/banks/cbebirr).",
          "M-Pesa Ethiopia: ask for the transaction number. M-Pesa blocks cloud servers, so cheki.et gives you the official receipt link to check the amount and receiver yourself. Direct checks return once a local relay is live. [Check an M-Pesa receipt](/banks/mpesa).",
          "Kaafi Ebirr: ask for the shared receipt link (receipt.ebirr.com/kaafimf/...). [Check a Kaafi Ebirr receipt](/banks/kaafi).",
          "COOPay-Ebirr and Nib E-Birr: ask for the shared eBirr receipt link (receipt.ebirr.com/coopay/... or receipt.ebirr.com/nib/...) and paste it on the [eBirr receipt check](/banks/ebirr) page.",
        ],
      },
      { type: "text", text: "A green result on cheki means the bank or wallet confirmed the receipt. Anything else means not confirmed yet, which is not the same as fake: the bank may be down or the details may not match. Before you hand anything over, match the amount, the receiver (you) and the date with the sale." },
    ],
    faq: [
      { q: "What is the Telebirr USSD code?", a: "*127#, according to Ethio telecom's getting-started page (ethiotelecom.et/getting-started). The balance check is *127*5#." },
      { q: "What is the CBE Birr USSD code?", a: "*847#, according to the Commercial Bank of Ethiopia's CBE Birr page (combanketh.et/cbe-birr)." },
      { q: "What is the eBirr USSD code?", a: "Each eBirr institution has its own code: Kaafi Ebirr is *602# (ebirr.com), COOPay-Ebirr from Cooperative Bank of Oromia is *841# (coopbankoromia.com.et) and Nib E-Birr is *617# (nibbanksc.com)." },
      { q: "What is the M-Pesa Ethiopia USSD code?", a: "*733#, according to Safaricom Ethiopia's M-Pesa FAQ (m-pesa.safaricom.et/faqs)." },
      { q: "Does dialing a USSD code prove someone paid me?", a: "No. A USSD code opens your own wallet menu; it says nothing about a customer's receipt. Check your own wallet history, or check the customer's receipt with the bank on cheki.et, and match the amount, receiver and date." },
    ],
    related: ["confirm-bank-transfer-before-releasing-goods", "payment-fraud-ethiopia", "which-bank-is-this-receipt-from"],
    relatedPages: ["/banks/telebirr", "/banks/cbebirr"],
    seo: {
      title: "Ethiopian Mobile Money USSD Codes: Telebirr, CBE Birr, M-Pesa, eBirr",
      description: "Telebirr *127#, CBE Birr *847#, M-Pesa *733#, Kaafi Ebirr *602#, COOPay-Ebirr *841#, Nib E-Birr *617#, each from the provider's site. Why a code is not proof of payment.",
      keywords: ["telebirr code", "telebirr ussd code", "cbe birr code", "cbe birr ussd", "ebirr code", "ebirr ussd", "kaafi ebirr code", "coopay ebirr code", "nib ebirr code", "m-pesa ethiopia ussd code"],
    },
  },
];

export function getArticle(slug: string): Article | undefined {
  return articles.find((a) => a.slug === slug);
}

export function getArticlesByCategory(category: Article["category"]): Article[] {
  return articles.filter((a) => a.category === category);
}

export function getRelatedArticles(slug: string, limit = 3): Article[] {
  const article = getArticle(slug);
  if (!article || !article.related) return [];
  return article.related
    .map((s) => getArticle(s))
    .filter((a): a is Article => a !== undefined)
    .slice(0, limit);
}

/** The article's related non-guide pages that resolve to a linkable page. */
export function getRelatedPages(slug: string, limit = 2): InternalPageLink[] {
  const article = getArticle(slug);
  if (!article || !article.relatedPages) return [];
  return article.relatedPages
    .map((href) => internalPageLink(href))
    .filter((l): l is InternalPageLink => l !== undefined)
    .slice(0, limit);
}

// Backward compatibility exports
export type Guide = Article;
export const guides = articles;
export function getGuide(slug: string): Guide | undefined {
  return getArticle(slug);
}
export function getGuidesByCategory(category: Guide["category"]): Guide[] {
  return getArticlesByCategory(category);
}
export function getRelatedGuides(slug: string, limit = 3): Guide[] {
  return getRelatedArticles(slug, limit);
}
