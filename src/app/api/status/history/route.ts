import { NextResponse } from "next/server";
import { loadHistory } from "@/lib/status/source";

/**
 * The rolling 7-day run history behind /status uptime: what
 * https://cheki.et/status-history.json serves (rewrite in next.config.ts).
 * One entry per hourly run: { at, r: { <bank>: "o" | "u:<CODE>" | "x:<CODE>" } },
 * where "o" answered as expected, "u" got no answer and "x" an unexpected one.
 */
// Refreshed by /api/status/refresh when the data changes; the timer is the backup.
// The s-maxage below has to match: at build time it wins over this number.
export const revalidate = 3600;

export async function GET() {
  const history = await loadHistory();
  if (!history) {
    return NextResponse.json({ success: false, error: "History is not available right now." }, { status: 503, headers: { "retry-after": "300" } });
  }
  return NextResponse.json(history, {
    headers: { "Cache-Control": "public, max-age=60, s-maxage=3600, stale-while-revalidate=600" },
  });
}
