import { NextResponse } from "next/server";
import { loadHistory } from "@/lib/status/source";

/**
 * The rolling 7-day run history behind /status uptime: what
 * https://cheki.et/status-history.json serves (rewrite in next.config.ts).
 * One entry per hourly run: { at, r: { <bank>: "o" | "u:<CODE>" | "x:<CODE>" } },
 * where "o" answered as expected, "u" got no answer and "x" an unexpected one.
 */
export const revalidate = 300;

export async function GET() {
  const history = await loadHistory();
  if (!history) {
    return NextResponse.json({ success: false, error: "History is not available right now." }, { status: 503, headers: { "retry-after": "300" } });
  }
  return NextResponse.json(history, {
    headers: { "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600" },
  });
}
