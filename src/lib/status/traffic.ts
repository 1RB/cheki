/**
 * Passive endpoint signal from real checks: how often a bank answered when
 * /api/verify (and /api/verify/batch) asked it, counted per bank per clock
 * hour (UTC).
 *
 * What is stored, and nothing else: the hour, the bank id and one of four
 * outcome words. No reference, amount, name, account, phone number, IP,
 * user agent or error text ever reaches the store; the write function only
 * accepts a known bank id and an outcome from a fixed list.
 *
 *   ok             the bank answered (a receipt, or an answer cheki could not confirm)
 *   notFound       the bank answered that it has no such receipt
 *   endpointError  the bank refused, failed (5xx) or could not be reached
 *                  (a BOA QR shown decoded-only counts here: BOA did not answer)
 *   timeout        the bank did not answer in time
 *
 * Storage is optional: Upstash Redis over REST, from UPSTASH_REDIS_REST_URL
 * and UPSTASH_REDIS_REST_TOKEN, or Vercel KV's KV_REST_API_URL and
 * KV_REST_API_TOKEN (the same API). With neither set every call is a silent
 * no-op. Writes are fire-and-forget with a short timeout: a slow or broken
 * store can never slow down or fail a verification.
 */
import type { ChekiError, Receipt, Result } from "../core/types";
import { isNotFoundCode } from "../core/types";
import { getAllBanks, getBank } from "../manifest/loader";
import { getParser, getRegisteredBankIds } from "../parsers/registry";

export const TRAFFIC_OUTCOMES = ["ok", "notFound", "endpointError", "timeout"] as const;
export type TrafficOutcome = (typeof TRAFFIC_OUTCOMES)[number];

const KEY_PREFIX = "cheki:traffic:v1:";
/** Buckets live 8 days: enough for a 24-hour view with room to spare. */
const TTL_SECONDS = 8 * 24 * 60 * 60;
const WRITE_TIMEOUT_MS = 1500;
const READ_TIMEOUT_MS = 2500;
const BANK_ID_RE = /^[a-z0-9-]{1,40}$/;

interface Store {
  url: string;
  token: string;
}

export function trafficStore(env: Record<string, string | undefined> = process.env): Store | undefined {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (!url || !token || !/^https:\/\//.test(url)) return undefined;
  return { url: url.replace(/\/+$/, ""), token };
}

/** "2026120414" for 14:xx UTC on 4 Dec 2026. */
export function hourBucket(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}`;
}

/**
 * What a verify result says about the bank's endpoint. Undefined when the
 * check never reached a bank (bad input, a QR rejected before any request,
 * unknown bank, internal error).
 */
export function trafficOutcome(result: Result<Receipt, ChekiError>): TrafficOutcome | undefined {
  // A BOA QR shown decoded-only means BOA could not be reached (the verifier
  // only returns it after the lookup's ENDPOINT_ERROR), so it is an endpoint
  // failure, never an answer.
  if (result.ok) return result.value.decodedOnly === true ? "endpointError" : "ok";
  const e = result.error;
  switch (e.kind) {
    case "EXTRACTION_ERROR":
      // Failed before any request (a BOA QR cheki could not use): no bank was asked.
      if (e.local) return undefined;
      return isNotFoundCode(e.code) ? "notFound" : "ok";
    case "ENDPOINT_ERROR":
      return e.cause === "timeout" ? "timeout" : "endpointError";
    default:
      return undefined;
  }
}

let nameToId: Map<string, string> | undefined;

/** Bank display name (as on ChekiError.bank) -> manifest bank id. */
function bankIdForName(label: string): string | undefined {
  if (!nameToId) {
    const map = new Map<string, string>();
    // Manifest names first (the verifier labels its own errors with them),
    // then parser names. The first id for a name wins, so a parser alias that
    // shares its bank's name (cbe-new, siinqee-ebirr) never takes it over.
    for (const b of getAllBanks()) if (!map.has(b.name)) map.set(b.name, b.id);
    for (const id of getRegisteredBankIds()) {
      const p = getParser(id);
      if (p && !map.has(p.bankName)) map.set(p.bankName, id);
    }
    nameToId = map;
  }
  return nameToId.get(label);
}

/**
 * The manifest bank id a result belongs to, or undefined when it can't be told.
 *
 * A pasted link overrides the bank the caller typed (a Dashen link sent with
 * bank "cbe" is checked against Dashen, see reference-input.ts), so the bank
 * the result names wins over the typed one: a receipt's bankCode, or the bank
 * an error is labelled with. The typed bank is kept when the error names the
 * same bank (cbe-new and cbe share a name), and used only when the result
 * names no bank cheki knows.
 */
export function trafficBankId(inputBank: string | undefined, result: Result<Receipt, ChekiError>): string | undefined {
  const known = (id: string | undefined) => (id && BANK_ID_RE.test(id) && getBank(id) ? getBank(id)!.id : undefined);
  const fromInput = known(inputBank?.trim().toLowerCase());
  if (result.ok) return known(result.value.bankCode?.toLowerCase()) ?? fromInput;
  const label = "bank" in result.error ? result.error.bank : undefined;
  if (!label) return fromInput;
  if (fromInput) {
    const typed = getBank(fromInput)!;
    if (typed.name === label || getParser(fromInput)?.bankName === label) return fromInput;
  }
  // BANK_NOT_SUPPORTED carries an id rather than a name.
  return known(bankIdForName(label)) ?? known(label.trim().toLowerCase()) ?? fromInput;
}

async function pipeline(store: Store, commands: (string | number)[][], timeoutMs: number): Promise<unknown[]> {
  const resp = await fetch(`${store.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${store.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!resp.ok) throw new Error(`store HTTP ${resp.status}`);
  return (await resp.json()) as unknown[];
}

/**
 * Count one outcome. Returns the write's promise (already guarded: it never
 * rejects) so a route can hand it to `after()`; callers must not await it on
 * the request path. A no-op, with no network call, when no store is set or
 * the bank id is not a manifest bank.
 */
export function recordTraffic(bankId: string | undefined, outcome: TrafficOutcome | undefined, now = new Date()): Promise<void> {
  const store = trafficStore();
  if (!store || !bankId || !outcome) return Promise.resolve();
  if (!BANK_ID_RE.test(bankId) || !getBank(bankId) || !(TRAFFIC_OUTCOMES as readonly string[]).includes(outcome)) {
    return Promise.resolve();
  }
  const key = KEY_PREFIX + hourBucket(now);
  return pipeline(
    store,
    [
      ["HINCRBY", key, `${bankId}:${outcome}`, 1],
      ["EXPIRE", key, TTL_SECONDS],
    ],
    WRITE_TIMEOUT_MS,
  ).then(
    () => undefined,
    () => undefined,
  );
}

/** Record a verify result without ever delaying or failing the response. */
export function recordVerifyOutcome(inputBank: string | undefined, result: Result<Receipt, ChekiError>): void {
  try {
    if (!trafficStore()) return;
    const p = recordTraffic(trafficBankId(inputBank, result), trafficOutcome(result));
    void runAfterResponse(p).catch(() => {});
  } catch {
    // Never let counting touch the verification.
  }
}

/** Keep the write alive past the response on Vercel (next/server `after`), else let it run. */
async function runAfterResponse(p: Promise<void>): Promise<void> {
  try {
    const { after } = await import("next/server");
    after(() => p);
  } catch {
    // Outside a request scope (tests, CLI): the promise still runs on its own.
  }
}

export type OutcomeCounts = Record<TrafficOutcome, number>;
export interface BankTraffic {
  lastHour?: OutcomeCounts;
  last24h?: OutcomeCounts;
}

const zero = (): OutcomeCounts => ({ ok: 0, notFound: 0, endpointError: 0, timeout: 0 });

/** Share of checks where the bank answered (ok or notFound), 0-100; undefined with no checks. */
export function answeredPct(c: OutcomeCounts | undefined): number | undefined {
  if (!c) return undefined;
  const total = c.ok + c.notFound + c.endpointError + c.timeout;
  if (total === 0) return undefined;
  return Math.round(((c.ok + c.notFound) / total) * 1000) / 10;
}

export function totalChecks(c: OutcomeCounts | undefined): number {
  return c ? c.ok + c.notFound + c.endpointError + c.timeout : 0;
}

/**
 * Per-bank counts for the last full clock hour and the last 24 full hours.
 * Undefined when no store is set or it can't be read. Never throws.
 */
export async function readTraffic(now = new Date()): Promise<Record<string, BankTraffic> | undefined> {
  const store = trafficStore();
  if (!store) return undefined;
  const hours: string[] = [];
  for (let i = 1; i <= 24; i++) hours.push(hourBucket(new Date(now.getTime() - i * 3600 * 1000)));
  try {
    const res = await pipeline(store, hours.map((h) => ["HGETALL", KEY_PREFIX + h]), READ_TIMEOUT_MS);
    const out: Record<string, BankTraffic> = {};
    res.forEach((entry, i) => {
      const flat = (entry as { result?: unknown })?.result;
      if (!Array.isArray(flat)) return;
      for (let j = 0; j + 1 < flat.length; j += 2) {
        const [bank, outcome] = String(flat[j]).split(":");
        const n = Number(flat[j + 1]);
        if (!bank || !BANK_ID_RE.test(bank) || !(TRAFFIC_OUTCOMES as readonly string[]).includes(outcome) || !Number.isFinite(n)) continue;
        const t = (out[bank] ??= {});
        const day = (t.last24h ??= zero());
        day[outcome as TrafficOutcome] += n;
        if (i === 0) (t.lastHour ??= zero())[outcome as TrafficOutcome] += n;
      }
    });
    return out;
  } catch {
    return undefined;
  }
}

/**
 * Fold parser aliases into the bank they belong to: a check sent as
 * bank=cbe-new is stored under cbe-new (its own manifest id), but /status
 * shows one row per bank, so its counts join CBE's. `aliasOf` maps an id to
 * its bank's id (getEndpointDoc(id)?.aliasOf); ids it does not map stay put.
 */
export function foldAliases(
  traffic: Record<string, BankTraffic>,
  aliasOf: (id: string) => string | undefined,
): Record<string, BankTraffic> {
  const out: Record<string, BankTraffic> = {};
  const add = (into: BankTraffic, key: keyof BankTraffic, c: OutcomeCounts | undefined) => {
    if (!c) return;
    const t = (into[key] ??= zero());
    for (const o of TRAFFIC_OUTCOMES) t[o] += c[o];
  };
  for (const [id, t] of Object.entries(traffic)) {
    const target = (out[aliasOf(id) ?? id] ??= {});
    add(target, "lastHour", t.lastHour);
    add(target, "last24h", t.last24h);
  }
  return out;
}
