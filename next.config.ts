import type { NextConfig } from "next";
import manifest from "./src/lib/manifest/banks.json";
import { OG_ARMS } from "./src/lib/og/ab";
import { consolidatedRedirects } from "./src/lib/seo-redirects";

// The first merge: per-bank /verify pages ("verify-X-receipt-online",
// "check-X-payment-online") folded into /banks/[code] (their content is in
// src/lib/bank-page-content.ts). Live providers go to their own bank page,
// which carries the checker and the merged content. Providers still in
// development go to the /banks list: their individual pages are noindexed
// until live. Everything else that left /verify is in consolidatedRedirects.
const PARSER_ONLY_IDS = new Set(["cbe-new"]);
const mergedBankRedirects = (manifest as { id: string; status: string }[])
  .filter((b) => !PARSER_ONLY_IDS.has(b.id))
  .flatMap((b) => {
    const destination = b.status === "live" ? `/banks/${b.id}` : "/banks";
    return [
      // statusCode 301 rather than permanent: true (which Next sends as 308):
      // these are old indexed URLs, and 301 is the code crawlers and link
      // checkers expect for a page that moved for good.
      { source: `/verify/verify-${b.id}-receipt-online`, destination, statusCode: 301 as const },
      { source: `/verify/check-${b.id}-payment-online`, destination, statusCode: 301 as const },
    ];
  });

const nextConfig: NextConfig = {
  // OCR image uploads go to /api/ocr (a route handler, not a server action):
  // Vercel's body limit is 4.5MB, the client resizes first and the route
  // validates the size. There are no server actions, so no serverActions config.
  // Keep native/self-contained packages external so QR decoding and sharp work.
  serverExternalPackages: ["sharp", "jsqr"],
  // The QR reader's thread loads these from disk (src/lib/qr/reader-thread.ts).
  outputFileTracingIncludes: {
    "/api/ocr": [
      "./node_modules/zxing-wasm/dist/cjs/package.json",
      "./node_modules/zxing-wasm/dist/cjs/share.js",
      "./node_modules/zxing-wasm/dist/cjs/reader/index.js",
      "./node_modules/zxing-wasm/dist/reader/zxing_reader.wasm",
    ],
  },
  // Browsers ask for the icons and the manifest on every page view, and were
  // told to check with the server each time. The icon links in the page carry a
  // content hash, so a new icon shows at once; the plain addresses in the
  // manifest can show the old one for a week.
  async headers() {
    const keep = (days: number) => [{ key: "Cache-Control", value: `public, max-age=${days * 86400}` }];
    return [
      { source: "/:icon(icon.png|apple-icon.png|favicon.ico)", headers: keep(7) },
      { source: "/manifest.webmanifest", headers: keep(1) },
    ];
  },
  // Share-link A/B test for the home card (src/lib/og/ab.ts): "/?v=a" serves
  // /ab/a, whose only difference is its og:image. beforeFiles so it wins over
  // the "/" page; the address bar keeps "/?v=a".
  async rewrites() {
    return {
      beforeFiles: [
        ...OG_ARMS.map((v) => ({
          source: "/",
          has: [{ type: "query" as const, key: "v", value: v }],
          destination: `/ab/${v}`,
        })),
        // The hourly status model lives on the status-data branch, not in the
        // build (src/lib/status/source.ts). beforeFiles so the live file wins
        // over the bundled public/status.json, which stays as the fallback.
        { source: "/status.json", destination: "/api/status" },
        { source: "/status-history.json", destination: "/api/status/history" },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
  async redirects() {
    return [
      ...mergedBankRedirects,
      ...consolidatedRedirects,
      {
        // cheki.et is the canonical home. chekiapp.vercel.app was only ever
        // the deployment address, so permanent-redirect it rather than serve
        // a second copy of the site from two hosts.
        source: "/:path*",
        has: [{ type: "host", value: "chekiapp.vercel.app" }],
        destination: "https://cheki.et/:path*",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
