/**
 * Site-wide structured data: the cheki.et Organization, the WebSite, the open
 * source code, and the maintainer as a Person. One definition, used by the
 * root layout, the guides' Article JSON-LD and the trust pages.
 *
 * The brand is "cheki.et", not bare "cheki": the bare word is a Kenyan car
 * marketplace, a village and several musicians in Google's eyes. sameAs only
 * lists profiles the project actually owns.
 *
 * The maintainer is a Person: Ray, alternateName 1RB, identified by the GitHub
 * profile. First name and handle only: no surname, no photo (Ray's rule).
 */
import { DIRECT_BANK_COUNT, LINK_OUT_BANK_COUNT, directBankList, linkOutBankList } from "./bank-counts";

export const SITE = "https://cheki.et";
export const ORGANIZATION_ID = `${SITE}/#organization`;
export const WEBSITE_ID = `${SITE}/#website`;
export const MAINTAINER_ID = `${SITE}/#maintainer`;
export const WEBAPP_ID = `${SITE}/#webapp`;

/**
 * The definition sentence: what cheki.et is, in one line, naming the brand
 * first. Shared by the Organization, the WebApplication and the homepage so
 * search engines and AI answers read the same words everywhere.
 */
export const DEFINITION =
  "cheki.et is a free, open-source checker for Ethiopian bank and mobile-money receipts: it asks the bank that issued a receipt for its own record and shows the amount, sender, receiver and date.";

/** Raster logo for Google (needs at least 112x112, crawlable): public/logo.png. */
export const LOGO = { url: `${SITE}/logo.png`, width: 512, height: 512 } as const;

export const REPO_URL = "https://github.com/1RB/cheki";

/** Profiles the project owns: the repository and the published SDK packages. */
export const SAME_AS = [
  REPO_URL,
  "https://www.npmjs.com/package/cheki-verify",
  "https://pypi.org/project/cheki/",
  "https://packagist.org/packages/cheki/cheki",
  "https://pkg.go.dev/github.com/1RB/cheki/sdks/go",
] as const;

export const MAINTAINER_PERSON = {
  "@type": "Person",
  "@id": MAINTAINER_ID,
  name: "Ray",
  alternateName: "1RB",
  url: "https://github.com/1RB",
  sameAs: ["https://github.com/1RB"],
} as const;

/** The Organization as a reference plus the fields Google reads from a publisher. */
export const PUBLISHER = {
  "@type": "Organization",
  "@id": ORGANIZATION_ID,
  name: "cheki.et",
  url: SITE,
  logo: { "@type": "ImageObject", url: LOGO.url, width: LOGO.width, height: LOGO.height },
} as const;

/**
 * Alternate names people actually type for the brand. "cheki" stays first;
 * "checki" is the common misspelling.
 */
export const ALTERNATE_NAMES = ["cheki", "cheki.et", "checki", "Cheki Ethiopia"] as const;

export const organizationJsonLd = {
  "@context": "https://schema.org",
  ...PUBLISHER,
  alternateName: [...ALTERNATE_NAMES],
  description: DEFINITION,
  sameAs: [...SAME_AS],
  foundingDate: "2026",
  founder: MAINTAINER_PERSON,
};

export const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": WEBSITE_ID,
  name: "cheki.et",
  alternateName: [...ALTERNATE_NAMES],
  url: `${SITE}/`,
  description: DEFINITION,
  inLanguage: ["en", "am"],
  publisher: { "@id": ORGANIZATION_ID },
};

/**
 * The checker itself, as a free WebApplication (a SoftwareApplication
 * subtype) with a 0 ETB Offer. Bank names and counts come from the manifest.
 */
export const webApplicationJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  "@id": WEBAPP_ID,
  name: "cheki.et",
  alternateName: [...ALTERNATE_NAMES, "cheki Ethiopian receipt checker"],
  url: `${SITE}/`,
  publisher: { "@id": ORGANIZATION_ID },
  applicationCategory: "FinanceApplication",
  applicationSubCategory: "Payment receipt verification",
  operatingSystem: "Web",
  browserRequirements: "Requires JavaScript for the in-page checker; the REST API works from any HTTP client.",
  inLanguage: ["en", "am"],
  isAccessibleForFree: true,
  license: "https://opensource.org/licenses/MIT",
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "ETB",
    availability: "https://schema.org/InStock",
    description: "Free: no signup and no API key. The hosted API has per-IP rate limits; self-host for more.",
  },
  description: `${DEFINITION} It checks ${DIRECT_BANK_COUNT} banks and wallets directly (${directBankList("short")})${LINK_OUT_BANK_COUNT ? `; ${linkOutBankList()} open on their official receipt pages` : ""}.`,
  featureList: [
    `Checks ${DIRECT_BANK_COUNT} Ethiopian banks and wallets directly with the bank`,
    "Scan a receipt QR code, paste a receipt link or type the reference",
    "Detects the bank from a receipt link or QR code",
    "Batch verification of up to 20 receipts per call",
    "REST API with no API key",
    "TypeScript, Python, Dart, PHP and Go SDKs",
    "Self-hosting with Docker",
    "Daily bank endpoint health checks",
  ],
  softwareHelp: { "@type": "CreativeWork", url: `${SITE}/guides` },
  sameAs: [REPO_URL],
};

export const sourceCodeJsonLd = {
  "@context": "https://schema.org",
  "@type": "SoftwareSourceCode",
  name: "cheki",
  description: "Source code of cheki.et: web app, REST API, bank receipt parsers and SDKs.",
  codeRepository: REPO_URL,
  license: "https://opensource.org/licenses/MIT",
  programmingLanguage: ["TypeScript", "Python", "Go", "PHP", "Dart"],
  author: MAINTAINER_PERSON,
  publisher: { "@id": ORGANIZATION_ID },
};
