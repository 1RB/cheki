/**
 * Where the website reads the status model at runtime.
 *
 * The hourly check (.github/workflows/endpoint-health.yml) does not commit to
 * main: every commit to main redeploys production, and the history changes
 * every hour. It force-pushes status.json and status-history.json as a single
 * commit to the `status-data` branch instead (Vercel builds main only, see
 * vercel.json), and /status, /status.json and /api/health read them from
 * there, revalidating every 5 minutes.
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
import { HEALTH_STATUSES, type StatusFile } from "../health";
import type { StatusHistory } from "./model";

export const DEFAULT_STATUS_DATA_URL = "https://raw.githubusercontent.com/1RB/cheki/status-data";
export const STATUS_REVALIDATE_SECONDS = 300;
const FETCH_TIMEOUT_MS = 3000;

export const bundledStatus = bundled as StatusFile;

export function statusDataBase(): string | undefined {
  const v = process.env.CHEKI_STATUS_DATA_URL?.trim();
  if (v === "off") return undefined;
  if (v && /^https:\/\/[^\s]+$/.test(v)) return v.replace(/\/+$/, "");
  return DEFAULT_STATUS_DATA_URL;
}

const ID_RE = /^[a-z0-9-]{1,40}(:[a-z0-9-]{1,40})?$/;

/** Shape check for a status file read from the network; anything off falls back to the bundled one. */
export function isStatusFile(j: unknown): j is StatusFile {
  if (!j || typeof j !== "object") return false;
  const o = j as Partial<StatusFile>;
  return (
    typeof o.generatedAt === "string" &&
    !Number.isNaN(Date.parse(o.generatedAt)) &&
    typeof o.runner === "string" &&
    Array.isArray(o.banks) &&
    o.banks.length < 200 &&
    o.banks.every(
      (b) =>
        b &&
        typeof b.id === "string" &&
        ID_RE.test(b.id) &&
        typeof b.label === "string" &&
        typeof b.detail === "string" &&
        (HEALTH_STATUSES as readonly string[]).includes(b.status) &&
        (b.errorCode === undefined || (typeof b.errorCode === "string" && /^[A-Z0-9_]{1,40}$/.test(b.errorCode))),
    )
  );
}

export function isStatusHistory(j: unknown): j is StatusHistory {
  if (!j || typeof j !== "object") return false;
  const o = j as Partial<StatusHistory>;
  return Array.isArray(o.runs) && o.runs.every((r) => r && typeof r.at === "string" && r.r && typeof r.r === "object");
}

async function fetchJson(url: string): Promise<unknown> {
  const resp = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    // Next's data cache: at most one GitHub read per 5 minutes per file.
    next: { revalidate: STATUS_REVALIDATE_SECONDS },
  } as RequestInit);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

export interface LoadedStatus {
  status: StatusFile;
  /** "remote" when read from the status-data branch, "bundled" when it fell back. */
  source: "remote" | "bundled";
}

/** The current status model. Never throws. */
export async function loadStatus(): Promise<LoadedStatus> {
  const base = statusDataBase();
  if (base) {
    try {
      const j = await fetchJson(`${base}/status.json`);
      // Only a newer file than the bundled one wins, so a stale branch never
      // hides a fresher snapshot shipped with the code.
      if (isStatusFile(j) && Date.parse(j.generatedAt) >= Date.parse(bundledStatus.generatedAt)) {
        return { status: j, source: "remote" };
      }
    } catch {
      // Fall through to the bundled file.
    }
  }
  return { status: bundledStatus, source: "bundled" };
}

/** The 7-day history, or undefined when it can't be read. Never throws. */
export async function loadHistory(): Promise<StatusHistory | undefined> {
  const base = statusDataBase();
  if (!base) return undefined;
  try {
    const j = await fetchJson(`${base}/status-history.json`);
    return isStatusHistory(j) ? j : undefined;
  } catch {
    return undefined;
  }
}
