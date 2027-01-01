import { NextResponse } from "next/server";
import { loadStatus } from "@/lib/status/source";

/**
 * The current status model: what https://cheki.et/status.json serves (a
 * beforeFiles rewrite in next.config.ts, so it wins over the bundled
 * public/status.json). Read from the status-data branch the hourly check
 * writes, falling back to the bundled file (src/lib/status/source.ts).
 */
// Refreshed by /api/status/refresh when the data changes; the timer is the backup.
// The s-maxage below has to match: at build time it wins over this number.
export const revalidate = 3600;

export async function GET() {
  const { status, source } = await loadStatus();
  return NextResponse.json(status, {
    headers: {
      // The bundled file is only a stand-in: look for the live one again soon.
      "Cache-Control": `public, max-age=60, s-maxage=${source === "remote" ? 3600 : 300}, stale-while-revalidate=600`,
      "x-cheki-status-source": source,
    },
  });
}
