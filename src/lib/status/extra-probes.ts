/**
 * Reading another vantage's probe results (the optional Addis runner,
 * .github/workflows/endpoint-health-addis.yml) into the hourly run.
 *
 * The file comes from a self-hosted machine through an artifact, so nothing
 * in it is trusted: it must be fresh (its own generatedAt, at most maxAgeMs
 * old and not in the future), and each result must have the shape of a
 * ProbeResult with a valid status row. Results that fail are dropped one by
 * one; a stale or malformed file is dropped whole, and the geo-restricted
 * banks then stay "not-checked" for this run. Pure: the script does the I/O.
 */
import type { ProbeResult } from "./probe";
import { isBankHealth } from "./source";

const CODE_RE = /^[A-Z0-9_]{1,40}$/;
const FAILURE_KINDS: readonly string[] = ["unreachable", "unexpected-response"];
/** A little slack for clock skew between the two runners. */
const FUTURE_SKEW_MS = 5 * 60 * 1000;

export interface ExtraProbes {
  runner?: string;
  results: ProbeResult[];
  /** Why the file was not used, when it was not. */
  reason?: string;
}

export function isProbeResult(x: unknown): x is ProbeResult {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const r = x as Record<string, unknown>;
  if (!isBankHealth(r.row)) return false;
  if (r.outcome !== "ok" && r.outcome !== "fail" && r.outcome !== "skipped") return false;
  if (r.failureKind !== undefined && !(typeof r.failureKind === "string" && FAILURE_KINDS.includes(r.failureKind))) return false;
  if (r.errorCode !== undefined && !(typeof r.errorCode === "string" && CODE_RE.test(r.errorCode))) return false;
  if (r.latencyMs !== undefined && !(typeof r.latencyMs === "number" && Number.isFinite(r.latencyMs) && r.latencyMs >= 0)) return false;
  if (!Array.isArray(r.attempts) || r.attempts.length > 10) return false;
  return r.attempts.every((a) => {
    if (!a || typeof a !== "object" || Array.isArray(a)) return false;
    const o = a as Record<string, unknown>;
    return (
      typeof o.ms === "number" &&
      Number.isFinite(o.ms) &&
      o.ms >= 0 &&
      (o.code === undefined || (typeof o.code === "string" && CODE_RE.test(o.code)))
    );
  });
}

/**
 * The usable results in an extra-probes file. `allowIds`, when given, limits
 * them to those row ids (the hourly run passes its geo-restricted banks, so
 * another vantage can never overwrite a bank this run checks itself).
 */
export function readExtraProbes(
  j: unknown,
  opts: { now: number; maxAgeMs: number; allowIds?: ReadonlySet<string> },
): ExtraProbes {
  if (j === undefined) return { results: [], reason: "no file" };
  if (!j || typeof j !== "object" || Array.isArray(j)) return { results: [], reason: "not an object" };
  const o = j as Record<string, unknown>;
  const at = typeof o.generatedAt === "string" ? Date.parse(o.generatedAt) : NaN;
  if (Number.isNaN(at)) return { results: [], reason: "no generatedAt" };
  if (at > opts.now + FUTURE_SKEW_MS) return { results: [], reason: "generatedAt is in the future" };
  if (opts.now - at > opts.maxAgeMs) return { results: [], reason: `stale (generated ${o.generatedAt})` };
  if (!Array.isArray(o.results)) return { results: [], reason: "no results" };
  const results = o.results.filter(isProbeResult).filter((r) => !opts.allowIds || opts.allowIds.has(r.row.id));
  const runner = typeof o.runner === "string" && o.runner.length <= 100 ? o.runner : undefined;
  return { runner, results };
}
