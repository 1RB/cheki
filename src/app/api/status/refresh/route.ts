import { revalidateTag } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { isHealthCheckToken, REFRESH_AUDIENCE } from "@/lib/status/github-oidc";
import { STATUS_TAG } from "@/lib/status/source";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/status/refresh
 *
 * The health check on GitHub calls this once its new results can be read.
 * Every page and file built from them is rebuilt on its next visit, instead
 * of every 5 minutes whether anything changed or not. Only a token GitHub
 * signed for that workflow on main is accepted.
 */
export async function POST(request: NextRequest) {
  const auth = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "");
  const allowed = Boolean(auth) && (await isHealthCheckToken(auth![1], Date.now(), undefined, REFRESH_AUDIENCE));
  if (allowed) revalidateTag(STATUS_TAG, "max");
  return NextResponse.json({ success: allowed }, { status: allowed ? 200 : 401, headers: { "Cache-Control": "no-store" } });
}
