/**
 * The status model: what one hourly run means once the runs before it are
 * taken into account.
 *
 * Hysteresis, so one transient failure never paints a bank down for a day:
 *
 *   a good run                      -> live (in-development for a bank cheki does not check yet)
 *   1 failed run (after a good one) -> degraded
 *   2+ failed runs in a row         -> down
 *
 * A failed run is one whose every attempt (up to 3, with backoff) failed.
 * Recovery takes a single good run.
 *
 * History is a rolling 7-day list of runs, one compact code per bank per run
 * ("o" ok, "u:<CODE>" unreachable, "x:<CODE>" unexpected response), from
 * which each row's 7-day uptime is computed. Pure functions only: the
 * script does the I/O.
 */
import type { BankHealth, StatusFile } from "../health";
import type { FailureKind, ProbeResult } from "./probe";

/** Failed runs in a row before a bank shows as down. */
export const DOWN_AFTER_FAILED_RUNS = 2;
export const HISTORY_DAYS = 7;
/** Hard cap on stored runs (hourly for 7 days is 168; manual runs add a few). */
export const MAX_HISTORY_RUNS = 400;
export const STATUS_SCHEMA_VERSION = 2;

export interface HistoryRun {
  /** ISO 8601 UTC. */
  at: string;
  /** Bank row id -> "o" | "u:<CODE>" | "x:<CODE>". Skipped rows (geo, no endpoint) are left out. */
  r: Record<string, string>;
}

export interface StatusHistory {
  schemaVersion: 1;
  windowDays: number;
  runs: HistoryRun[];
}

export const emptyHistory = (): StatusHistory => ({ schemaVersion: 1, windowDays: HISTORY_DAYS, runs: [] });

/** One run's history code for a result; undefined when nothing was probed. */
export function historyCode(r: Pick<ProbeResult, "outcome" | "failureKind" | "errorCode">): string | undefined {
  if (r.outcome === "skipped") return undefined;
  if (r.outcome === "ok") return "o";
  return `${r.failureKind === "unexpected-response" ? "x" : "u"}:${r.errorCode ?? "ENETWORK"}`;
}

export function parseHistoryCode(c: string): { ok: true } | { ok: false; kind: FailureKind; code: string } {
  if (c === "o") return { ok: true };
  const [k, code = "UNKNOWN"] = c.split(":");
  return { ok: false, kind: k === "x" ? "unexpected-response" : "unreachable", code };
}

/**
 * Append a run, then trim: runs older than `windowDays` before the newest run
 * go, and at most MAX_HISTORY_RUNS are kept. Unparseable timestamps are dropped.
 */
export function appendHistory(h: StatusHistory | undefined, run: HistoryRun, windowDays = HISTORY_DAYS): StatusHistory {
  const runs = [...(h?.runs ?? []), run].filter((x) => !Number.isNaN(Date.parse(x.at)));
  runs.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { schemaVersion: 1, windowDays, runs: trimRuns(runs, windowDays) };
}

export function trimRuns(runs: HistoryRun[], windowDays = HISTORY_DAYS): HistoryRun[] {
  if (runs.length === 0) return runs;
  const newest = Date.parse(runs[runs.length - 1].at);
  const cutoff = newest - windowDays * 24 * 60 * 60 * 1000;
  return runs.filter((x) => Date.parse(x.at) > cutoff).slice(-MAX_HISTORY_RUNS);
}

/** 7-day uptime for one row id: share of checked runs that answered as expected. */
export function uptimeFor(h: StatusHistory, id: string): { pct: number; runs: number } | undefined {
  let runs = 0;
  let good = 0;
  for (const run of h.runs) {
    const c = run.r[id];
    if (c === undefined) continue;
    runs++;
    if (c === "o") good++;
  }
  if (runs === 0) return undefined;
  return { pct: Math.round((good / runs) * 1000) / 10, runs };
}

/** Apply one run to a bank's previous row. */
export function applyRun(prev: BankHealth | undefined, run: ProbeResult, at: string): BankHealth {
  const row: BankHealth = { ...run.row };
  // Fields from the run, never carried from the previous row.
  delete row.failureKind;
  delete row.errorCode;
  if (prev?.lastFailure) row.lastFailure = prev.lastFailure;

  if (run.outcome === "skipped") {
    row.consecutiveFailures = 0;
  } else {
    row.attempts = run.attempts.length;
    if (run.latencyMs !== undefined) row.latencyMs = run.latencyMs;
    if (run.outcome === "ok") {
      row.consecutiveFailures = 0;
    } else {
      // An older (daily, v1) row has no count: its failure is not one of
      // this run's neighbours, so it does not count towards "down".
      const failures = (prev?.consecutiveFailures ?? 0) + 1;
      row.consecutiveFailures = failures;
      row.status = failures >= DOWN_AFTER_FAILED_RUNS ? "down" : "degraded";
      row.failureKind = run.failureKind ?? "unreachable";
      row.errorCode = run.errorCode ?? "ENETWORK";
      row.lastFailure = { at, code: row.errorCode, kind: row.failureKind };
    }
  }
  row.since = prev && prev.status === row.status && prev.since ? prev.since : at;
  return row;
}

/**
 * True when a result is a probe execution the previous run already counted.
 * Each execution stamps its row's checkedAt, so the same checkedAt means the
 * same reading: another vantage's file (the Addis runner) is accepted for up
 * to 2 hours, and when that runner misses an hour the hourly run is handed
 * the reading it used last time. Counting it again would turn one failed
 * probe into "down" and double its weight in the 7-day uptime.
 */
export function isReplay(prev: BankHealth | undefined, res: ProbeResult): boolean {
  return (
    res.outcome !== "skipped" &&
    prev !== undefined &&
    prev.checkedAt === res.row.checkedAt &&
    !Number.isNaN(Date.parse(res.row.checkedAt))
  );
}

/** Build the next status file and history from the previous ones and this run's results. */
export function nextStatus(args: {
  previous?: StatusFile;
  history?: StatusHistory;
  results: ProbeResult[];
  at: string;
  runner: string;
  checkedGeoRestricted: boolean;
}): { status: StatusFile; history: StatusHistory } {
  const prevById = new Map((args.previous?.banks ?? []).map((b) => [b.id, b]));
  const r: Record<string, string> = {};
  for (const res of args.results) {
    if (isReplay(prevById.get(res.row.id), res)) continue;
    const c = historyCode(res);
    if (c) r[res.row.id] = c;
  }
  const history = appendHistory(args.history, { at: args.at, r });
  const banks = args.results.map((res) => {
    const prev = prevById.get(res.row.id);
    // A replayed reading keeps the previous row as it was: it is not a new
    // run, so it neither extends a failure streak nor adds to the history.
    const row = isReplay(prev, res) ? { ...prev! } : applyRun(prev, res, args.at);
    const up = uptimeFor(history, row.id);
    if (up) {
      row.uptime7d = up.pct;
      row.runs7d = up.runs;
    }
    return row;
  });
  return {
    status: {
      schemaVersion: STATUS_SCHEMA_VERSION,
      cadence: "hourly",
      generatedAt: args.at,
      runner: args.runner,
      checkedGeoRestricted: args.checkedGeoRestricted,
      banks,
    },
    history,
  };
}

/**
 * The state /api/health reports for a bank: its fresh probe applied to the
 * shared model's row with the same rule the hourly check uses, so the route
 * and /status can only differ by what happened since the last hourly run.
 */
export function liveState(prev: BankHealth | undefined, run: ProbeResult, at: string): BankHealth {
  return applyRun(prev, run, at);
}
