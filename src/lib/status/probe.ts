/**
 * One bank probe with retries, shared by the hourly CI check
 * (scripts/health-check.ts) and GET /api/health, so both read an endpoint
 * the same way and record the same error codes.
 *
 * A probe is the health check's known-fake reference (src/lib/health.ts
 * builds the targets). Each attempt either gets an answer, which is then
 * compared with the expected shape, or fails at the network layer. Either
 * kind of failure is retried with backoff; the run's outcome is the last
 * attempt's, and every attempt is recorded.
 *
 * Error codes are short machine words (ECONNRESET, ETIMEDOUT,
 * CERT_HAS_EXPIRED, HTTP_503, SHAPE_CHANGED), never a message body: they are
 * committed to a public repo and returned by a public route.
 */
import { evaluate, type BankHealth, type ObservedResponse, type ProbeTarget } from "../health";
import { assertAllowedUrl, HostNotAllowedError } from "../security/hosts";
import { pinnedDispatcherFor } from "../http/safe-fetch";

export type FailureKind = "unreachable" | "unexpected-response";

export interface AttemptRecord {
  /** Undefined when this attempt succeeded. */
  code?: string;
  ms: number;
}

export interface ProbeResult {
  /** The status row for this run (before hysteresis). */
  row: BankHealth;
  /** "ok", a failure, or "skipped" (geo-restricted / no endpoint: nothing was sent). */
  outcome: "ok" | "fail" | "skipped";
  failureKind?: FailureKind;
  errorCode?: string;
  attempts: AttemptRecord[];
  /** Latency of the last attempt, ms. */
  latencyMs?: number;
}

export interface ProbeOptions {
  /** Wait before each attempt, ms. The length is the attempt count. */
  backoffMs: readonly number[];
  timeoutMs: number;
  /**
   * Per-bank attempt timeout (manifest bank id -> ms), overriding timeoutMs
   * for a bank whose real answer is known to take longer.
   */
  timeoutByBank?: Readonly<Record<string, number>>;
  /**
   * Total time one target may take, retries and waits included, so a slow
   * bank can't push a caller (the /api/health route) past its own deadline.
   * The first attempt always runs; a retry gets what is left, up to its own
   * timeout, and is skipped when less than a normal attempt (timeoutMs) is left.
   */
  budgetMs?: number;
  /** Injected in tests; defaults to fetchTransport. */
  transport?: Transport;
  /** Injected in tests; defaults to setTimeout. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  checkedAt?: () => string;
}

export type Transport = (url: string, headers: Record<string, string> | undefined, timeoutMs: number) => Promise<ObservedResponse>;

/** The hourly CI check: up to 3 attempts, 0 s, 3 s and 10 s apart, 20 s each. */
export const CI_PROBE: Pick<ProbeOptions, "backoffMs" | "timeoutMs"> = { backoffMs: [0, 3000, 10000], timeoutMs: 20000 };
/**
 * Banks whose real answer is slower than the route's 5 s default. Zemen's
 * share PDF takes about 10 s to answer a real verify (seen on prod,
 * 2026-12-05), so a 5 s probe read it as unreachable while /api/verify
 * worked. /api/verify itself allows 15 s (DEFAULT_TIMEOUT_MS in parsers/base.ts).
 */
export const SLOW_BANK_PROBE_TIMEOUT_MS: Readonly<Record<string, number>> = Object.freeze({ zemen: 15000 });
/**
 * /api/health answers a caller, so it waits less: 0 s, 1 s, 3 s, 5 s each
 * (worst case about 19 s), 15 s for the slow banks above. No target takes
 * longer than 24 s, which leaves the route (maxDuration 30 s) headroom: a
 * slow bank's retry gets whatever is left of the 24 s.
 */
export const ROUTE_PROBE: Pick<ProbeOptions, "backoffMs" | "timeoutMs" | "timeoutByBank" | "budgetMs"> = {
  backoffMs: [0, 1000, 3000],
  timeoutMs: 5000,
  timeoutByBank: SLOW_BANK_PROBE_TIMEOUT_MS,
  budgetMs: 24000,
};

/** The attempt timeout for one target under these options. */
export function probeTimeoutFor(t: Pick<ProbeTarget, "bank">, opts: Pick<ProbeOptions, "timeoutMs" | "timeoutByBank">): number {
  const own = opts.timeoutByBank && Object.prototype.hasOwnProperty.call(opts.timeoutByBank, t.bank.id) ? opts.timeoutByBank[t.bank.id] : undefined;
  return typeof own === "number" && own > 0 ? own : opts.timeoutMs;
}

const MAX_BODY = 64 * 1024;
const UA = "Mozilla/5.0 (compatible; cheki-health-check; +https://cheki.et/status)";

/** A code we are willing to publish: upper-case letters, digits and underscores. */
const CODE_RE = /^[A-Z0-9_]{1,40}$/;

/** Node/undici network codes, folded to the word a reader knows. */
const CODE_ALIASES: Record<string, string> = {
  UND_ERR_CONNECT_TIMEOUT: "ETIMEDOUT",
  UND_ERR_HEADERS_TIMEOUT: "ETIMEDOUT",
  UND_ERR_BODY_TIMEOUT: "ETIMEDOUT",
  UND_ERR_SOCKET: "ECONNRESET",
  UND_ERR_CLOSED: "ECONNRESET",
};

/**
 * The machine code for a network-layer failure. Reads `code` on the error and
 * on its `cause` chain (fetch wraps the socket error: TypeError "fetch failed"
 * with cause.code = "ECONNRESET"). Never returns message text.
 */
export function classifyError(e: unknown): string {
  if (e instanceof HostNotAllowedError || (e instanceof Error && e.name === "HostNotAllowedError")) return "HOST_NOT_ALLOWED";
  let cur: unknown = e;
  for (let depth = 0; cur && depth < 5; depth++) {
    const o = cur as { code?: unknown; name?: unknown; cause?: unknown };
    if (o.name === "TimeoutError" || o.name === "AbortError") return "ETIMEDOUT";
    if (typeof o.code === "string") {
      const c = CODE_ALIASES[o.code] ?? o.code.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
      if (CODE_RE.test(c)) return c;
    }
    cur = o.cause;
  }
  if (e instanceof Error && /timeout|timed out/i.test(e.message)) return "ETIMEDOUT";
  return "ENETWORK";
}

/** The code for an answer that did not match the expected shape. */
export function responseCode(r: ObservedResponse, problems: string[]): string {
  if (problems.some((p) => p.startsWith("expected HTTP") || p.startsWith("server error"))) return `HTTP_${r.status}`;
  return "SHAPE_CHANGED";
}

/**
 * GET with the verifier's host allowlist and the verifier's TLS: the same
 * per-URL dispatcher choice as safeFetch (pinnedDispatcherFor), so Hijra's and
 * Rammis' receipt hosts go through the temporary key pin until PIN_END exactly
 * as /api/verify does, and every other host gets Node's normal TLS. No
 * redirects followed; body capped (truncated, not failed).
 */
export const fetchTransport: Transport = async (url, headers, timeoutMs) => {
  assertAllowedUrl(url);
  const resp = await fetch(url, {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { "User-Agent": UA, Accept: "*/*", ...headers },
    ...pinnedDispatcherFor(url),
  } as RequestInit);
  let body = "";
  if (resp.body) {
    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
      if (size >= MAX_BODY) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    body = Buffer.concat(chunks.map((c) => Buffer.from(c))).subarray(0, MAX_BODY).toString("utf8");
  }
  return { status: resp.status, contentType: resp.headers.get("content-type") ?? "", body };
};

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Probe one target: up to backoffMs.length attempts, stopping at the first that matches. */
export async function probeTarget(t: ProbeTarget, opts: ProbeOptions): Promise<ProbeResult> {
  const now = opts.now ?? Date.now;
  const checkedAt = opts.checkedAt ?? (() => new Date(now()).toISOString().replace(/\.\d{3}Z$/, "Z"));
  if (!t.url || t.skip) {
    return { row: evaluate(t, {}, checkedAt()), outcome: "skipped", attempts: [] };
  }
  const transport = opts.transport ?? fetchTransport;
  const sleep = opts.sleep ?? realSleep;
  const timeoutMs = probeTimeoutFor(t, opts);
  const began = now();
  const attempts: AttemptRecord[] = [];
  let last: Omit<ProbeResult, "attempts"> | undefined;
  for (let i = 0; i < Math.max(1, opts.backoffMs.length); i++) {
    const wait = i > 0 ? Math.max(0, opts.backoffMs[i] ?? 0) : 0;
    let attemptMs = timeoutMs;
    if (i > 0 && opts.budgetMs !== undefined) {
      // A retry gets what is left of the budget, up to its own timeout. A
      // slow bank's attempt often ends early (Node gives up on a connection
      // after 10 s whatever the timeout; Zemen's host sometimes accepts none),
      // so the time left can still hold a real retry. It is skipped only when
      // less than a normal attempt would be left.
      const left = opts.budgetMs - (now() - began) - wait;
      if (left < Math.min(timeoutMs, opts.timeoutMs)) break;
      attemptMs = Math.min(timeoutMs, left);
    }
    if (wait > 0) await sleep(wait);
    const start = now();
    let response: ObservedResponse | undefined;
    let code: string | undefined;
    try {
      response = await transport(t.url, t.headers, attemptMs);
    } catch (e) {
      code = classifyError(e);
    }
    const ms = Math.max(0, now() - start);
    if (code) {
      const row = evaluate(t, { error: code }, checkedAt());
      last = { row, outcome: "fail", failureKind: "unreachable", errorCode: code, latencyMs: ms };
    } else {
      const row = evaluate(t, { response }, checkedAt());
      if (row.status === "degraded") {
        const problems = row.detail.replace(/^Unknown-reference response changed: /, "").split("; ");
        code = responseCode(response!, problems);
        last = { row, outcome: "fail", failureKind: "unexpected-response", errorCode: code, latencyMs: ms };
      } else {
        last = { row, outcome: "ok", latencyMs: ms };
      }
    }
    attempts.push(code ? { code, ms } : { ms });
    if (last.outcome === "ok") break;
  }
  return { ...last!, attempts };
}

/**
 * Probe many targets in parallel, one probe per distinct URL: a parser alias
 * (cbe-new) and its bank's current format (cbe) share the same endpoint, so
 * they share one answer.
 */
export async function probeAll(targets: ProbeTarget[], opts: ProbeOptions): Promise<ProbeResult[]> {
  const seen = new Map<string, Promise<ProbeResult>>();
  return Promise.all(
    targets.map(async (t) => {
      if (!t.url || t.skip) return probeTarget(t, opts);
      // Shared only when everything that shapes the row is the same too.
      const key = `${t.url}\n${probeTimeoutFor(t, opts)}\n${t.bank.status}\n${JSON.stringify(t.headers ?? {})}\n${JSON.stringify(t.probe?.expect ?? {})}`;
      if (!seen.has(key)) seen.set(key, probeTarget(t, opts));
      const shared = await seen.get(key)!;
      // Same answer, this target's own id and label.
      return { ...shared, row: { ...shared.row, id: t.id, label: t.label, manifestStatus: t.bank.status, ...(t.formatStatus ? { formatStatus: t.formatStatus } : {}) } };
    }),
  );
}
