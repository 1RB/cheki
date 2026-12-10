import { NextResponse } from "next/server";
import { loadStatus } from "@/lib/status/source";

/**
 * The current status model: what https://cheki.et/status.json serves (a
 * beforeFiles rewrite in next.config.ts, so it wins over the bundled
 * public/status.json). Read from the status-data branch the hourly check
 * writes, falling back to the bundled file (src/lib/status/source.ts).
 */
export const revalidate = 300;

export async function GET() {
  const { status, source } = await loadStatus();
  return NextResponse.json(status, {
    headers: {
      "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
      "x-cheki-status-source": source,
    },
  });
}
