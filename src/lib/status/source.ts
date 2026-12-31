/**
 * Where the website reads the status model at runtime.
 *
 * The hourly check (.github/workflows/endpoint-health.yml) does not commit to
 * main: every commit to main redeploys production, and the history changes
 * every hour. It force-pushes status.json and status-history.json as a single
 * commit to the `status-data` branch instead (with its own vercel.json that
 * turns Vercel's Git deployments off for it), and /status, /status.json and
 * /api/health read them from there. The data changes a few times a day, so
 * pages are not rebuilt on a short timer: the workflow calls
 * /api/status/refresh after each run, which marks everything carrying
 * STATUS_TAG as out of date. The timer is only for a call that never came.
 *
 * public/status.json, bundled with the build, is the fallback when the
 * branch can't be read (offline build, GitHub down, a self-host that opted
 * out). The page flags a snapshot older than a few hours as possibly stale.
 *
 *   CHEKI_STATUS_DATA_URL   base URL holding status.json and
 *                           status-history.json. Default: the status-data
 *                           branch of 1RB/cheki on raw.githubusercontent.com.
 *                           "off" uses the bundled file only.
 */
import bundled from "../../../public/status.json";
import { HEALTH_STATUSES, type BankHealth, type StatusFile } from "../health";
import type { StatusHistory } from "./model";

export const DEFAULT_STATUS_DATA_URL = "https://raw.githubusercontent.com/1RB/cheki/status-data";
export const STATUS_REVALIDATE_SECONDS = 3600;
/** On every read of the status branch, so one call refreshes all that show it. */
export const STATUS_TAG = "status-data";
const FETCH_TIMEOUT_MS = 3000;

export const bundledStatus = bundled as StatusFile;

export function statusDataBase(): string | undefined {
  const v = process.env.CHEKI_STATUS_DATA_URL?.trim();
  if (v === "off") return undefined;
  if (v && /^https:\/\/[^\s]+$/.test(v)) return v.replace(/\/+$/, "");
  return DEFAULT_STATUS_DATA_URL;
}

const ID_RE = /^[a-z0-9-]{1,40}(:[a-z0-9-]{1,40})?$/;
const CODE_RE = /^[A-Z0-9_]{1,40}$/;
/** A history result: "o" ok, "u:<CODE>" unreachable, "x:<CODE>" unexpected response. */
const HISTORY_CODE_RE = /^(o|[ux]:[A-Z0-9_]{1,40})$/;
const FAILURE_KINDS: readonly string[] = ["unreachable", "unexpected-response"];
const MANIFEST_STATUSES: readonly string[] = ["live", "in-development"];
/** Hard caps, the same as the workflow's commit job applies before it pushes. */
const MAX_ROWS = 200;
const MAX_RUNS = 400;
const MAX_WINDOW_DAYS = 31;

const isTime = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v));
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const isCount = (v: unknown, max: number) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
const absentOr = (v: unknown, ok: (x: unknown) => boolean) => v === undefined || ok(v);

/** One status.json row: every required field, and each optional (v2) field only when present. */
export function isBankHealth(b: unknown): b is BankHealth {
  if (!b || typeof b !== "object" || Array.isArray(b)) return false;
  const r = b as Record<string, unknown>;
  return (
    typeof r.id === "string" &&
    ID_RE.test(r.id) &&
    isText(r.label, 200) &&
    isText(r.detail, 500) &&
    isTime(r.checkedAt) &&
    typeof r.manifestStatus === "string" &&
    MANIFEST_STATUSES.includes(r.manifestStatus) &&
    typeof r.status === "string" &&
    (HEALTH_STATUSES as readonly string[]).includes(r.status) &&
    absentOr(r.observed, (v) => isText(v, 200)) &&
    absentOr(r.formatStatus, (v) => v === "legacy") &&
    // v2 fields: absent on a daily file, well-formed when there.
    absentOr(r.failureKind, (v) => typeof v === "string" && FAILURE_KINDS.includes(v)) &&
    absentOr(r.errorCode, (v) => typeof v === "string" && CODE_RE.test(v)) &&
    absentOr(r.attempts, (v) => isCount(v, 10) && (v as number) >= 1) &&
    absentOr(r.latencyMs, (v) => isCount(v, 10 * 60 * 1000)) &&
    absentOr(r.consecutiveFailures, (v) => isCount(v, 100000)) &&
    absentOr(r.since, isTime) &&
    absentOr(r.lastFailure, (v) => {
      if (!v || typeof v !== "object" || Array.isArray(v)) return false;
      const f = v as Record<string, unknown>;
      return isTime(f.at) && typeof f.code === "string" && CODE_RE.test(f.code) && typeof f.kind === "string" && FAILURE_KINDS.includes(f.kind);
    }) &&
    absentOr(r.uptime7d, (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100) &&
    absentOr(r.runs7d, (v) => isCount(v, MAX_RUNS))
  );
}

/** Shape check for a status file read from the network; anything off falls back to the bundled one. */
export function isStatusFile(j: unknown): j is StatusFile {
  if (!j || typeof j !== "object" || Array.isArray(j)) return false;
  const o = j as Record<string, unknown>;
  return (
    isTime(o.generatedAt) &&
    isText(o.runner, 200) &&
    typeof o.checkedGeoRestricted === "boolean" &&
    absentOr(o.schemaVersion, (v) => isCount(v, 100)) &&
    absentOr(o.cadence, (v) => v === "hourly" || v === "daily") &&
    Array.isArray(o.banks) &&
    o.banks.length < MAX_ROWS &&
    o.banks.every(isBankHealth)
  );
}

/**
 * Shape check for status-history.json: the envelope (schemaVersion 1, a
 * windowDays number, a runs array) and every run (a parseable `at`, and a
 * result map of row id -> history code). An empty history is valid.
 */
export function isStatusHistory(j: unknown): j is StatusHistory {
  if (!j || typeof j !== "object" || Array.isArray(j)) return false;
  const o = j as Record<string, unknown>;
  if (o.schemaVersion !== 1) return false;
  if (typeof o.windowDays !== "number" || !Number.isInteger(o.windowDays) || o.windowDays < 1 || o.windowDays > MAX_WINDOW_DAYS) return false;
  if (!Array.isArray(o.runs) || o.runs.length > MAX_RUNS) return false;
  return o.runs.every((run) => {
    if (!run || typeof run !== "object" || Array.isArray(run)) return false;
    const r = run as Record<string, unknown>;
    if (!isTime(r.at)) return false;
    const map = r.r;
    if (!map || typeof map !== "object" || Array.isArray(map)) return false;
    const entries = Object.entries(map as Record<string, unknown>);
    return entries.length <= MAX_ROWS && entries.every(([k, v]) => ID_RE.test(k) && typeof v === "string" && HISTORY_CODE_RE.test(v));
  });
}

/** After a failed read: how soon a page built without the live file tries again. */
const RETRY_SECONDS = 300;

async function fetchJson(url: string, revalidate: number): Promise<unknown> {
  const resp = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    next: { revalidate, tags: [STATUS_TAG] },
  } as RequestInit);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

/**
 * A file from the branch, tried twice. Next gives a page the shortest timer of
 * the reads made for it, so when the first read fails, the second one's timer
 * makes the page try again in 5 minutes instead of keeping the fallback for
 * an hour. A route that is not kept has no use for the second try.
 */
async function readBranchFile<T>(name: string, valid: (j: unknown) => j is T, tryAgain = true): Promise<T | undefined> {
  const base = statusDataBase();
  if (!base) return undefined;
  for (const revalidate of tryAgain ? [STATUS_REVALIDATE_SECONDS, RETRY_SECONDS] : [STATUS_REVALIDATE_SECONDS]) {
    try {
      const j = await fetchJson(`${base}/${name}`, revalidate);
      if (valid(j)) return j;
    } catch {
      // Try again, then let the caller fall back.
    }
  }
  return undefined;
}

export interface LoadedStatus {
  status: StatusFile;
  /** "remote" when read from the status-data branch, "bundled" when it fell back. */
  source: "remote" | "bundled";
}

/**
 * The current status model. Never throws. `tryAgain: false` reads the branch
 * once, for /api/health, which has to fit its probes in the time that is left.
 */
export async function loadStatus({ tryAgain = true } = {}): Promise<LoadedStatus> {
  const j = await readBranchFile("status.json", isStatusFile, tryAgain);
  // Only a newer file than the bundled one wins, so a stale branch never
  // hides a fresher snapshot shipped with the code.
  if (j && Date.parse(j.generatedAt) >= Date.parse(bundledStatus.generatedAt)) return { status: j, source: "remote" };
  return { status: bundledStatus, source: "bundled" };
}

/** The 7-day history, or undefined when it can't be read. Never throws. */
export async function loadHistory(): Promise<StatusHistory | undefined> {
  return readBranchFile("status-history.json", isStatusHistory);
}
