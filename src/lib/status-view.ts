/**
 * What /status and /endpoints say about a bank, in the reader's words.
 *
 * The health check (src/lib/health.ts, src/lib/status/model.ts) records a
 * probe outcome per hourly run, with hysteresis. A merchant asks a different
 * question: "can I check a <bank> receipt right now?" This maps one onto the
 * other, from the status model and the manifest only (no bank data is
 * written here).
 *
 *   working      a live bank whose endpoint answered the last hourly probe as expected
 *   degraded     the last run failed (all 3 attempts), the one before did not:
 *                often a blip; a second failed run in a row makes it down
 *   down         2+ failed runs in a row, and the bank answered, just not in
 *                the expected shape (or an older file did not say why)
 *   unreachable  2+ failed runs in a row with no answer at all from our
 *                checker (reset, refused, timed out, TLS). That can be the
 *                network between our checker and the bank, not the bank
 *   geo          a live bank that only answers Ethiopian networks, so the
 *                cloud probe (outside Ethiopia) cannot see it
 *   unknown      reserved: no status row maps here today. "not checked" is
 *                only ever the geo skip, which maps to geo
 *   unsupported  cheki does not check this bank's receipts yet (in development)
 */
import type { BankManifestEntry, ReceiptFormat } from "./core/types";
import type { BankHealth, HealthStatus } from "./health";
import { isSupportedFormat } from "./manifest/formats";

export type BankState = "working" | "degraded" | "down" | "unreachable" | "geo" | "unknown" | "unsupported";
export type FailureKind = NonNullable<BankHealth["failureKind"]>;

export const STATE_LABEL: Record<BankState, string> = {
  working: "Working",
  degraded: "Degraded",
  down: "Down",
  unreachable: "Unreachable",
  geo: "Geo-restricted",
  unknown: "Not checked",
  unsupported: "Not supported yet",
};

/**
 * What a short label means, shown on hover. Only for the words that don't
 * explain themselves; the open row says the same in full, so nothing depends
 * on hovering (phones can't).
 */
export const STATE_HINT: Partial<Record<BankState, string>> = {
  degraded: "The last hourly check failed. One failure is often a blip; two in a row mark it down.",
  unreachable: "Our checker got no answer. That may be the network between our checker and the bank, not the bank itself.",
  geo: "Only answers Ethiopian networks, so our checker outside Ethiopia can't see it.",
};

/**
 * One sentence under the label: what the state means for a check right now.
 *
 * `cadence` is the status file's: "hourly" for the v2 check (up to 3
 * attempts a run, a failure kind on every failure), "daily" for the bundled
 * fallback file, which has neither. Only an hourly reading is described with
 * its attempts, and a failure's cause is only stated when its kind is known.
 */
export function stateMeaning(
  state: BankState,
  bank: string,
  measuredFrom: string,
  kind?: FailureKind,
  cadence: "hourly" | "daily" = "hourly",
): string {
  const never = `A failed check says "couldn't check", never "fake".`;
  if (cadence === "daily") {
    switch (state) {
      case "working":
        return `cheki can check ${bank} receipts. The endpoint answered the last daily check in the expected shape.`;
      case "degraded":
      case "down":
      case "unreachable":
        return `The last daily check of ${bank} from ${measuredFrom} did not get the expected answer. Checks from cheki may or may not work right now. ${never}`;
      case "unknown":
        return `The last daily check did not check ${bank}, so its state is unknown. ${never}`;
      default:
        break;
    }
  }
  switch (state) {
    case "working":
      return `cheki can check ${bank} receipts. The endpoint answered the last hourly probe in the expected shape.`;
    case "degraded":
      if (kind === "unexpected-response") {
        return `${bank} answered the last hourly probe, but not in the expected shape (after 3 attempts). One failed run is often a blip; if the next run fails too, it shows as down. ${never}`;
      }
      if (kind === "unreachable") {
        return `Our checker in ${measuredFrom} could not reach ${bank} on the last hourly probe (3 attempts). One failed run is often a blip on the network path, not the bank; if the next run fails too, it shows as unreachable. ${never}`;
      }
      return `The last hourly probe of ${bank} from ${measuredFrom} did not get the expected answer. One failed run is often a blip; if the next run fails too, it shows as down. ${never}`;
    case "down":
      // Only the latest run's failure kind is kept, so say what is known: the
      // runs failed, and how the latest one did (the earlier one may differ).
      return `${bank} checks may fail right now: two or more hourly probes in a row failed, and on the latest one the endpoint answered differently than expected. ${never}`;
    case "unreachable":
      return `Two or more hourly probes of ${bank} in a row failed, and on the latest one our checker in ${measuredFrom} got no answer. That may be the network between our checker and the bank rather than the bank itself, so checks from cheki may or may not work. ${never}`;
    case "geo":
      return `${bank} only answers Ethiopian networks, so the probe from ${measuredFrom} cannot reach it. From an Ethiopian network, checks usually work.`;
    case "unknown":
      return `The hourly probe from ${measuredFrom} got no answer from ${bank}, so its state is unknown. ${never}`;
    case "unsupported":
      return `cheki does not check ${bank} receipts yet, whatever its endpoint does.`;
  }
}

export function bankState(bank: Pick<BankManifestEntry, "status" | "geoBlocked">, status: HealthStatus, kind?: FailureKind): BankState {
  if (bank.status !== "live") return "unsupported";
  // Every HealthStatus is named: a new status.json vocabulary word cannot
  // fall through to "working" (a green dot is the loudest wrong answer), it
  // fails to compile here until this mapping has decided what it means.
  switch (status) {
    case "degraded":
      return "degraded";
    case "down":
      return kind === "unreachable" ? "unreachable" : "down";
    case "not-checked":
      // Only the geo-restricted skip produces this today (the cloud probe
      // cannot see those banks at all): a bank that simply does not answer
      // is "degraded" instead. Anything else lands in "unknown", which is
      // reserved rather than a live reading.
      return bank.geoBlocked ? "geo" : "unknown";
    case "live":
    case "in-development":
      return "working";
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
}

/**
 * The tag /endpoints puts on a format, in the reader's words. Whether cheki
 * fetches the format is isSupportedFormat's call (has a parser, not retired),
 * never the status alone: a current format with a parser is checked, a legacy
 * one without a parser is not, and the status by itself says neither.
 */
export function formatStatusTag(f: ReceiptFormat): string {
  if (isSupportedFormat(f)) return "Still checked";
  if (f.status === "current") return "Newer, not supported yet";
  return f.status === "deprecated" ? "Retired" : "Not checked";
}

/** The dot's tone. Green is "answering as expected", nothing stronger; unknown is neutral. */
export function stateTone(state: BankState): "green" | "red" | "amber" | "neutral" {
  switch (state) {
    case "working":
      return "green";
    case "down":
      return "red";
    case "degraded":
    case "unreachable":
    case "geo":
      return "amber";
    default:
      return "neutral";
  }
}

export interface StatusSummary {
  live: number;
  working: number;
  degraded: number;
  down: number;
  unreachable: number;
  geo: number;
  unknown: number;
  tone: "green" | "amber" | "red" | "neutral";
}

export function summarize(states: BankState[]): StatusSummary {
  const live = states.filter((s) => s !== "unsupported");
  const count = (s: BankState) => live.filter((x) => x === s).length;
  const working = count("working");
  const degraded = count("degraded");
  const down = count("down");
  const unreachable = count("unreachable");
  const geo = count("geo");
  const unknown = count("unknown");
  // Green only when nothing failed and nothing went unanswered; all unknown
  // is neutral (no reading), all down is red, anything in between is amber.
  const tone =
    live.length === 0 || unknown === live.length
      ? "neutral"
      : down === live.length
        ? "red"
        : down + degraded + unreachable + unknown > 0
          ? "amber"
          : "green";
  return { live: live.length, working, degraded, down, unreachable, geo, unknown, tone };
}

/** "Telebirr and M-Pesa", "CBE, BOA and Dashen". */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** "Oregon, US" from "manual run (Oregon, US)"; the runner name otherwise. */
export function measuredFrom(runner: string): string {
  const m = /\(([^)]+)\)\s*$/.exec(runner);
  if (m && !/ubuntu|latest|windows|macos/i.test(m[1])) return m[1];
  if (/github actions/i.test(runner)) return "GitHub's cloud (outside Ethiopia)";
  return runner;
}

/**
 * Every place a run was measured from. The hourly script joins the runner
 * names with " + " when another vantage's results were used (the cloud run
 * first, then the Addis runner, which only answers for geo-restricted banks).
 */
export function vantages(runner: string): string[] {
  const parts = runner.split(" + ").map((p) => measuredFrom(p.trim())).filter((p) => p.length > 0);
  return parts.length > 0 ? parts : [runner];
}

/** Where one bank's reading came from: the second vantage only probes geo-restricted banks. */
export function vantageFor(runner: string, geoBlocked: boolean | undefined): string {
  const v = vantages(runner);
  return geoBlocked && v.length > 1 ? v[v.length - 1] : v[0];
}

/** The text already says where it is relative to Ethiopia ("outside Ethiopia", "Addis Ababa, ET"). */
const NAMES_ETHIOPIA = /ethiopia|, ET$/i;

/** "GitHub's cloud (outside Ethiopia) and Addis Ababa, ET", for the page's one-line summary. */
export function measuredFromLine(runner: string): string {
  const v = vantages(runner);
  const joined = v.length > 1 ? `${v.slice(0, -1).join(", ")} and ${v[v.length - 1]}` : v[0];
  return v.some((p) => NAMES_ETHIOPIA.test(p)) ? joined : `${joined}, outside Ethiopia`;
}

/**
 * A status file older than this is flagged "may be stale": 3 hours for the
 * hourly check (two missed runs), 36 hours for an old daily file.
 */
export const STALE_AFTER_MS = 3 * 60 * 60 * 1000;
export const STALE_AFTER_DAILY_MS = 36 * 60 * 60 * 1000;

export function isStale(generatedAt: string | undefined, now: number, cadence: "hourly" | "daily" = "hourly"): boolean {
  if (!generatedAt) return true;
  const t = Date.parse(generatedAt);
  return Number.isNaN(t) || now - t > (cadence === "daily" ? STALE_AFTER_DAILY_MS : STALE_AFTER_MS);
}

/** "99.4%" (no trailing ".0"). */
export function formatPct(p: number): string {
  return `${Number.isInteger(p) ? p : p.toFixed(1)}%`;
}

/** Health rows for a bank's older formats ("<bank>:<formatId>"). */
export function legacyHealth(all: BankHealth[], bankId: string): BankHealth[] {
  return all.filter((h) => h.id.startsWith(`${bankId}:`));
}

/**
 * The format id inside a "<bank>:<formatId>" health row (src/lib/health.ts
 * builds the key; legacyHealth above keeps a bank's rows). The reading side
 * of the key has this one owner: a key with no format part gives undefined,
 * never half an id.
 */
export function healthFormatId(id: string): string | undefined {
  const at = id.indexOf(":");
  return at === -1 ? undefined : id.slice(at + 1) || undefined;
}
