import { NextResponse } from "next/server";
import { loadHistory } from "@/lib/status/source";

/**
 * The rolling 7-day run history behind /status uptime: what
 * https://cheki.et/status-history.json serves (rewrite in next.config.ts).
 * One entry per hourly run: { at, r: { <bank>: "o" | "u:<CODE>" | "x:<CODE>" } },
 * where "o" answered as expected, "u" got no answer and "x" an unexpected one.
 */
// Refreshed by /api/status/refresh when the data changes; the timer is the backup.
// The s-maxage below is shorter on purpose. If GitHub can't be read during a
// build, Next serves this route without its cache tag until the next deploy, and
// the refresh call can't clear the CDN's copy. It then asks for a new one after
// 5 minutes, and can serve the old one for up to 10 more while it does. The read
// from GitHub is still kept for an hour.
export const revalidate = 3600;

export async function GET() {
  const history = await loadHistory();
  if (!history) {
    return NextResponse.json({ success: false, error: "History is not available right now." }, { status: 503, headers: { "retry-after": "300" } });
  }
  return NextResponse.json(history, {
    headers: { "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600" },
  });
}
