/**
 * Reads a status file: the live one from the status-data branch
 * (src/lib/status/source.ts, written hourly by
 * .github/workflows/endpoint-health.yml) or, by default, the copy bundled
 * with the build (public/status.json), which is also the fallback.
 */
import statusData from "../../public/status.json";
import type { BankHealth, HealthStatus, StatusFile } from "./health";
import type { BankManifestEntry } from "./core/types";
import { bankState, type BankState } from "./status-view";

/** The bundled snapshot. Pages read the live file through loadStatus() and pass it in. */
export const statusFile = statusData as StatusFile;

const indexes = new WeakMap<StatusFile, Map<string, BankHealth>>();
function index(file: StatusFile): Map<string, BankHealth> {
  let m = indexes.get(file);
  if (!m) {
    m = new Map(file.banks.map((b) => [b.id, b]));
    indexes.set(file, m);
  }
  return m;
}

export function getBankHealth(id: string, file: StatusFile = statusFile): BankHealth | undefined {
  return index(file).get(id);
}

/** Health status for a bank, falling back to its manifest status when it has not been checked yet. */
export function healthStatusFor(bank: BankManifestEntry, file: StatusFile = statusFile): HealthStatus {
  const checked = index(file).get(bank.id)?.status;
  // The manifest decides whether cheki verifies a bank. An older status.json
  // can't make an in-development bank look live (or the reverse).
  if (bank.status !== "live") return checked === "degraded" || checked === "down" ? checked : "in-development";
  if (checked === "in-development") return "live";
  return checked ?? "live";
}

/** The reader's state for a bank: status plus why it failed (unreachable from our checker, or answering differently). */
export function healthStateFor(bank: BankManifestEntry, file: StatusFile = statusFile): BankState {
  return bankState(bank, healthStatusFor(bank, file), index(file).get(bank.id)?.failureKind);
}

/** "2026-10-10 18:08 UTC", stable across server and client renders. */
export function formatCheckedAt(iso: string | undefined): string {
  if (!iso) return "Not yet";
  const m = iso.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  return m ? `${m[1]} ${m[2]} UTC` : iso;
}
