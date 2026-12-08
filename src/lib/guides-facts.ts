/**
 * Facts the guides, /compare and the SEO pages quote that are not derived
 * from the manifest. Kept in one place so a re-check updates every page at
 * once.
 *
 * cheki's own bank counts never live here: they come from ./bank-counts.
 * No server imports either: /compare is a client component.
 */
import { RATE_LIMITS } from "./rate-limit-config";

/** When competitor prices and bank lists were last re-checked on their public sites. */
export const COMPETITORS_CHECKED = "15 October 2026";

/** Banks and wallets each service listed on its own site on COMPETITORS_CHECKED. */
export const COMPETITOR_BANKS_LISTED = {
  "check.et": 10,
  "verify.et": 10,
  qbirr: 7,
  tinaverify: 6,
  tally: 4,
} as const;

export type Competitor = keyof typeof COMPETITOR_BANKS_LISTED;

/**
 * check.et was re-checked on its own homepage on this date: it says it is
 * free for everyone, with no paid plans and no usage caps on confirmations,
 * employees or API access; signing up ("Create free account") is still
 * required, API keys are scoped to a business workspace, and the footer reads
 * "All rights reserved." with no public source (https://check.et/, fetched
 * 7 December 2026). When it dropped its paid plans is not known, so copy dates
 * the fact by this re-check and never says when or why it changed. Its old
 * paid plans are no longer quoted anywhere on cheki.
 */
export const CHECK_ET_RECHECKED = "7 December 2026";

/** The date the check.et facts are dated by in copy ("as of 7 December 2026"). */
export const CHECK_ET_AS_OF = CHECK_ET_RECHECKED;

/** Everything else said about the other services was last checked then. */
export const COMPETITOR_FACTS_AS_OF = "June 2026";

// Re-checked on COMPETITORS_CHECKED, so no longer "as of June 2026":
// - robots.txt of all five: every one allows AI crawlers. verify.et's used to
//   block GPTBot, ClaudeBot, CCBot and Google-Extended (June 2026); its file
//   now says "Search engines and AI crawlers are welcome" and allows each by
//   name (https://verify.et/robots.txt).
// - verify.et SDKs: "Official SDK packages are not published yet"
//   (https://verify.et/docs/sdk). Its REST API is the integration surface.
// - verify.et app plans: Hobby free (200/cycle), Team 699 ETB/month, Verify Pro
//   4,000 ETB/year; API plans 500 and 3,000 ETB/month (https://verify.et/pricing.md).
// The /compare footnotes name these as re-checked.

export interface CompetitorPricing {
  /** Paid plans, short enough for a table cell. */
  price: string;
  freeTier: string;
  perVerification: string;
  /** One sentence for prose and FAQ answers, starting with the service's name. */
  sentence: string;
}

/** Prices each service listed on its own site on COMPETITORS_CHECKED (check.et: CHECK_ET_RECHECKED), in table order. */
export const COMPETITOR_PRICING: Record<Competitor, CompetitorPricing> = {
  "check.et": {
    price: `Free (as of ${CHECK_ET_AS_OF})`,
    freeTier: "No usage caps; account required",
    perVerification: "0 ETB",
    sentence: `As of ${CHECK_ET_AS_OF}, check.et is free for everyone with no paid plans; an account is required, API keys need a business account, and it is closed source.`,
  },
  "verify.et": {
    price: "500-3,000 ETB/mo (API); 699/mo or 4,000/yr (app)",
    freeTier: "200/mo",
    perVerification: "~0.10 ETB (API)",
    sentence: "verify.et has a free tier of 200 verifications a month, then API plans from 500 to 3,000 ETB/month, or app plans of 699 ETB/month (team) or 4,000 ETB/year.",
  },
  qbirr: {
    price: "500-8,000 ETB/mo",
    freeTier: "50/mo",
    perVerification: "0.08-0.50 ETB",
    sentence: "qbirr gives 50 free verifications a month, then charges 500-8,000 ETB/month.",
  },
  tinaverify: {
    price: "3,000-8,000 ETB per 90 days",
    freeTier: "None listed",
    perVerification: "0.84-0.91 ETB",
    sentence: "tinaverify sells credits for 3,000-8,000 ETB that expire after 90 days.",
  },
  tally: {
    price: "500-12,000+ ETB/mo",
    freeTier: "1-day trial",
    perVerification: "Flat fee",
    sentence: "tally charges 500-12,000+ ETB/month plus VAT, after a 1-day trial.",
  },
};

/** cheki's own row in the same shape. The hosted API is rate limited, and the row says so. */
export const CHEKI_PRICING = {
  price: "Free",
  freeTier: "No signup, no key; per-IP rate limits",
  perVerification: "0 ETB",
} as const;

/** "As of 7 December 2026, check.et is .... verify.et has .... Prices as listed on each service's site on 15 October 2026, check.et's on 7 December 2026." */
export function competitorPrices(services: Competitor[]): string {
  const sentences = services.map((c) => COMPETITOR_PRICING[c].sentence).join(" ");
  if (services.length === 1 && services[0] === "check.et") return `${sentences} As read on check.et's own homepage.`;
  const recheck = services.includes("check.et") ? `, check.et's on ${CHECK_ET_RECHECKED}` : "";
  return `${sentences} Prices as listed on each service's site on ${COMPETITORS_CHECKED}${recheck}.`;
}

/** Services that list more banks than cheki has live, in table order. */
export function servicesListingMoreBanks(liveCount: number): Competitor[] {
  return (Object.keys(COMPETITOR_BANKS_LISTED) as Competitor[]).filter((c) => COMPETITOR_BANKS_LISTED[c] > liveCount);
}

/** Per-minute limits of the hosted API, read from the table the limiters are built from. */
const perMinute = (l: { limit: number; windowMs: number }) => Math.round((l.limit * 60_000) / l.windowMs);

export const HOSTED_RATE_LIMITS = {
  verifyPerMinute: perMinute(RATE_LIMITS.verify),
  batchPerMinute: perMinute(RATE_LIMITS.batch),
  parsePerMinute: perMinute(RATE_LIMITS.parse),
  ocrPerMinute: perMinute(RATE_LIMITS.ocr),
} as const;

/** "fair per-IP rate limits (verify 30 per minute, batch 5 per minute); self-host for more." */
export const RATE_LIMIT_SENTENCE = `fair per-IP rate limits (verify ${HOSTED_RATE_LIMITS.verifyPerMinute} per minute, batch ${HOSTED_RATE_LIMITS.batchPerMinute} per minute); self-host for more.`;

/** "per-IP rate limits (verify 30/min, batch 5/min)", for meta descriptions and table cells. */
export const RATE_LIMIT_SHORT = `per-IP rate limits (verify ${HOSTED_RATE_LIMITS.verifyPerMinute}/min, batch ${HOSTED_RATE_LIMITS.batchPerMinute}/min)`;

/** "No signup and no API key, with fair per-IP rate limits (...); self-host for more." */
export const NO_SIGNUP_SENTENCE = `No signup and no API key, with ${RATE_LIMIT_SENTENCE}`;
