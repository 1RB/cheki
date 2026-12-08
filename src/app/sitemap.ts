import type { MetadataRoute } from "next";
import { banks } from "@/lib/banks";
import { bankPageUpdated } from "@/lib/bank-page-content";
import { guides } from "@/lib/guides";
import { latestGuideUpdate } from "@/lib/guides-index";
import { TRUST_PAGES } from "@/lib/trust-pages";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = "https://cheki.et";
  const now = new Date();
  // The last real content change of / and /compare (the check.et re-check and
  // the homepage copy pass). Bump it with the next content change there.
  const HOME_AND_COMPARE_UPDATED = new Date("2026-12-07");

  const staticPages: MetadataRoute.Sitemap = [
    { url: `${base}/`, lastModified: HOME_AND_COMPARE_UPDATED, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/banks`, lastModified: now, changeFrequency: "weekly", priority: 0.9 },
    { url: `${base}/guides`, lastModified: new Date(latestGuideUpdate(guides)), changeFrequency: "weekly", priority: 0.9 },
    { url: `${base}/developers`, lastModified: now, changeFrequency: "monthly", priority: 0.85 },
    { url: `${base}/compare`, lastModified: HOME_AND_COMPARE_UPDATED, changeFrequency: "monthly", priority: 0.85 },
    { url: `${base}/docs`, lastModified: now, changeFrequency: "monthly", priority: 0.8 },
    { url: `${base}/endpoints`, lastModified: now, changeFrequency: "weekly", priority: 0.8 },
    { url: `${base}/status`, lastModified: now, changeFrequency: "daily", priority: 0.5 },
  ];

  // Only live providers: pages for banks still in development are noindexed
  // until their integration ships, so they stay out of the sitemap too.
  const bankPages: MetadataRoute.Sitemap = banks.filter((b) => b.status === "live").map((b) => ({
    url: `${base}/banks/${b.code}`,
    // The page's visible "Updated" date, not the build time.
    lastModified: new Date(bankPageUpdated(b)),
    changeFrequency: "weekly" as const,
    priority: 0.88,
  }));

  const guidePages: MetadataRoute.Sitemap = guides.map((g) => ({
    url: `${base}/guides/${g.slug}`,
    // The article's own last content change, not the build time.
    lastModified: new Date(g.updated),
    changeFrequency: "monthly" as const,
    priority: 0.85,
  }));

  // /about, /privacy, /contact: dated by their own last content change.
  const trustPages: MetadataRoute.Sitemap = TRUST_PAGES.map((p) => ({
    url: `${base}${p.path}`,
    lastModified: new Date(p.updated),
    changeFrequency: "yearly" as const,
    priority: 0.4,
  }));

  // Canonical, indexable URLs only. Nothing that 301s (src/lib/seo-redirects.ts,
  // next.config.ts) belongs here.
  return [...staticPages, ...bankPages, ...guidePages, ...trustPages];
}
