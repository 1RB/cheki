import { NextResponse } from "next/server";
import { getAllBanks, getParser } from "@/lib";
import { buildProbeTargets, isoNow, type ProbeTarget } from "@/lib/health";
import { probeAll, ROUTE_PROBE, type ProbeResult } from "@/lib/status/probe";
import { liveState } from "@/lib/status/model";
import { loadStatus } from "@/lib/status/source";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Up to 3 attempts per bank (0 s, 1 s, 3 s apart, 5 s each; 15 s for a slow
// bank such as Zemen), all banks in parallel. ROUTE_PROBE caps each bank at
// 24 s, retries included, so the route stays inside this limit.
export const maxDuration = 30;

/**
 * Per-bank reachability, read the same way as the hourly check behind
 * /status (src/lib/status/probe.ts) and judged by the same rule
 * (src/lib/status/model.ts).
 *
 * Each live bank gets the health check's known-fake reference with up to 3
 * attempts. `status` is this probe's reading; `state` is the /status model
 * (live, degraded, down, not-checked, in-development) with this probe
 * applied on top of the last hourly run, so the two can only differ by what
 * happened since that run. A failure carries its machine code (`errorCode`:
 * ECONNRESET, ETIMEDOUT, HTTP_503, SHAPE_CHANGED...), never a message body.
 *
 * Results are cached for 5 minutes per instance, and the CDN may serve the
 * same response for 5 minutes (s-maxage), so the banks see at most one probe
 * per instance per 5 minutes no matter how often this is called.
 */
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_HEADERS = { "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600" };

type BankCheck = {
  id: string;
  name: string;
  status: string;
  latencyMs: number;
  attempts: number;
  state: string;
  errorCode?: string;
};
type HealthBody = { status: string; checkedAt: string; statusGeneratedAt: string; banks: BankCheck[] };
let cache: { at: number; body: HealthBody } | null = null;
let inflight: Promise<HealthBody> | null = null;

/**
 * The envelope answers "ok" only when no bank is in a state that is a
 * problem: the endpoint answered as expected, the bank is expected to block
 * cloud IPs, or the bank is not built yet. Anything else (unreachable,
 * unexpected-response, no-parser, or a state a future probe adds without
 * teaching this route about it) answers "degraded": an unknown state is
 * never reported as healthy.
 */
const HEALTHY_BANK_STATES = new Set(["reachable", "geo-blocked", "in-development"]);

function reading(b: { geoBlocked?: boolean }, r: ProbeResult): string {
  if (r.outcome === "ok") return "reachable";
  if (b.geoBlocked) return "geo-blocked";
  return r.failureKind === "unexpected-response" ? "unexpected-response" : "unreachable";
}

async function probeAllBanks(): Promise<HealthBody> {
  const banks = getAllBanks();
  const [{ status: model }, targets] = await Promise.all([
    loadStatus({ tryAgain: false }),
    // Geo-restricted banks are probed too: from a cloud IP they are expected
    // to fail, which reads "geo-blocked", not a problem.
    Promise.resolve(buildProbeTargets({ checkGeoRestricted: true })),
  ]);
  const targetById = new Map<string, ProbeTarget>(targets.filter((t) => !t.formatStatus).map((t) => [t.id, t]));
  const modelById = new Map(model.banks.map((b) => [b.id, b]));
  const live = banks.filter((b) => b.status === "live" && getParser(b.id) && targetById.get(b.id)?.url);
  // A geo-block does not lift on a retry: one attempt for those banks.
  const [normal, geo] = await Promise.all([
    probeAll(live.filter((b) => !b.geoBlocked).map((b) => targetById.get(b.id)!), ROUTE_PROBE),
    probeAll(live.filter((b) => b.geoBlocked).map((b) => targetById.get(b.id)!), { ...ROUTE_PROBE, backoffMs: [0] }),
  ]);
  const byId = new Map([...normal, ...geo].map((r) => [r.row.id, r]));
  const at = isoNow();

  const checks = banks.map((b): BankCheck => {
    const r = byId.get(b.id);
    const prev = modelById.get(b.id);
    if (!r) {
      return {
        id: b.id,
        name: b.name,
        status: b.status === "live" ? "no-parser" : "in-development",
        latencyMs: 0,
        attempts: 0,
        state: b.status === "live" ? (prev?.status ?? "not-checked") : "in-development",
      };
    }
    const state = liveState(prev, r, at);
    return {
      id: b.id,
      name: b.name,
      status: reading(b, r),
      latencyMs: r.latencyMs ?? 0,
      attempts: r.attempts.length,
      // A geo-blocked bank failing from the cloud is expected, not a state change.
      state: b.geoBlocked && r.outcome !== "ok" ? (prev?.status ?? "not-checked") : state.status,
      ...(r.errorCode ? { errorCode: r.errorCode } : {}),
    };
  });
  return {
    status: checks.every((c) => HEALTHY_BANK_STATES.has(c.status)) ? "ok" : "degraded",
    checkedAt: new Date().toISOString(),
    statusGeneratedAt: model.generatedAt,
    banks: checks,
  };
}

export async function GET() {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_TTL_MS) {
    return NextResponse.json({ ...cache.body, cached: true }, { headers: CACHE_HEADERS });
  }
  // Concurrent requests during a refresh share one probe.
  if (!inflight) {
    inflight = probeAllBanks()
      .then((body) => {
        cache = { at: Date.now(), body };
        return body;
      })
      .finally(() => {
        inflight = null;
      });
  }
  const body = await inflight;
  return NextResponse.json({ ...body, cached: false }, { headers: CACHE_HEADERS });
}
