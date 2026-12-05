/**
 * Hourly endpoint health check (.github/workflows/endpoint-health.yml).
 *
 *   npm run health-check                          # reads and writes public/status.json (+ status-history.json next to it)
 *   npm run health-check -- --dry-run             # prints, writes nothing
 *   npm run health-check -- --strict              # exit 1 if a live bank is down
 *   npm run health-check -- --previous p.json --history h.json --out-dir dir
 *   npm run health-check -- --only-geo --emit-probes geo.json   # Addis vantage: probe geo-restricted banks only
 *   npm run health-check -- --extra-probes geo.json             # use another vantage's results for those banks
 *   npm run health-check -- --extra-max-age-minutes 120         # ...only when that file is at most this old
 *   npm run health-check -- --require-previous                  # fail instead of starting over when the
 *                                                                 previous status or history does not validate
 *
 * Each bank gets a known-fake reference; the expected error shape lives in
 * src/lib/manifest/endpoints.ts. Every probe makes up to 3 attempts (0 s,
 * 3 s, 10 s apart) and records the error code of a failure. The previous
 * status file and the 7-day history turn this run into the status model:
 * one failed run is "degraded", two in a row "down" (src/lib/status/model.ts).
 *
 * Geo-restricted endpoints (Telebirr, M-Pesa) are "not-checked" unless
 * CHEKI_CHECK_GEO=1 (only on a runner with an Ethiopian IP, see
 * docs/status.md) or another vantage's results are passed in.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildProbeTargets, isoNow } from "../src/lib/health";
import { CI_PROBE, probeAll, type ProbeResult } from "../src/lib/status/probe";
import { nextStatus, emptyHistory, type StatusHistory } from "../src/lib/status/model";
import { isStatusFile, isStatusHistory } from "../src/lib/status/source";
import { readExtraProbes } from "../src/lib/status/extra-probes";

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

function readJson(path: string | undefined): unknown {
  if (!path || !existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const strict = args.includes("--strict");
  const onlyGeo = args.includes("--only-geo");
  const checkGeo = process.env.CHEKI_CHECK_GEO === "1";
  const runner = process.env.CHEKI_RUNNER || (process.env.GITHUB_ACTIONS ? "GitHub Actions (ubuntu-latest)" : "local");
  const publicDir = resolve(__dirname, "../public");
  const outDir = arg(args, "--out-dir") ?? publicDir;
  const prevPath = arg(args, "--previous") ?? resolve(publicDir, "status.json");
  const historyPath = arg(args, "--history") ?? resolve(outDir, "status-history.json");

  // The previous run carries the 7-day history and every failure streak. When
  // it exists (--require-previous) but does not validate, stop before probing: starting over
  // would publish a one-run history over the real one.
  const requirePrevious = args.includes("--require-previous");
  const prev = readJson(prevPath);
  const hist = readJson(historyPath);
  if (requirePrevious && !isStatusFile(prev)) throw new Error(`--require-previous: ${prevPath} is missing or not a valid status file`);
  if (requirePrevious && !isStatusHistory(hist)) throw new Error(`--require-previous: ${historyPath} is missing or not a valid status history`);

  let targets = buildProbeTargets({ checkGeoRestricted: checkGeo || onlyGeo });
  if (onlyGeo) targets = targets.filter((t) => t.bank.geoBlocked && !t.formatStatus);
  const results: ProbeResult[] = await probeAll(targets, CI_PROBE);

  for (const r of results) {
    const tries = r.attempts.length > 1 ? ` (${r.attempts.length} attempts: ${r.attempts.map((a) => a.code ?? "ok").join(", ")})` : "";
    console.log(`${r.outcome.padEnd(8)} ${r.row.id.padEnd(16)} ${r.errorCode ?? ""}${tries}  ${r.row.observed ?? ""}`);
  }

  if (onlyGeo) {
    const out = arg(args, "--emit-probes");
    if (!out) throw new Error("--only-geo needs --emit-probes <file>");
    writeFileSync(out, JSON.stringify({ generatedAt: isoNow(), runner, results }, null, 2) + "\n");
    console.log(`\nWrote ${out}`);
    return;
  }

  // Another vantage's results (the optional Addis runner) replace this run's
  // skipped rows for the same ids, so geo-restricted banks get a real reading.
  // A missing, stale or malformed file is ignored (those banks stay skipped).
  const maxAge = Number(arg(args, "--extra-max-age-minutes") ?? 120);
  const geoIds = new Set(targets.filter((t) => t.bank.geoBlocked && !t.formatStatus).map((t) => t.id));
  const extra = readExtraProbes(readJson(arg(args, "--extra-probes")), {
    now: Date.now(),
    maxAgeMs: (Number.isFinite(maxAge) && maxAge > 0 ? maxAge : 120) * 60 * 1000,
    allowIds: geoIds,
  });
  if (extra.reason) console.log(`Extra probes not used: ${extra.reason}`);
  let usedExtra = false;
  if (extra.results.length > 0) {
    const byId = new Map(extra.results.map((r) => [r.row.id, r]));
    for (let i = 0; i < results.length; i++) {
      const e = byId.get(results[i].row.id);
      if (e && results[i].outcome === "skipped" && e.outcome !== "skipped") {
        results[i] = e;
        usedExtra = true;
      }
    }
  }

  const { status, history } = nextStatus({
    previous: isStatusFile(prev) ? prev : undefined,
    history: isStatusHistory(hist) ? (hist as StatusHistory) : emptyHistory(),
    results,
    at: isoNow(),
    runner: usedExtra && extra.runner ? `${runner} + ${extra.runner}` : runner,
    checkedGeoRestricted: checkGeo || usedExtra,
  });

  console.log("");
  for (const b of status.banks) {
    console.log(`${b.status.padEnd(15)} ${b.id.padEnd(16)} ${b.uptime7d !== undefined ? `${b.uptime7d}% of ${b.runs7d} runs` : ""}`);
  }

  if (!dryRun) {
    mkdirSync(outDir, { recursive: true });
    const sOut = resolve(outDir, "status.json");
    const hOut = resolve(outDir, "status-history.json");
    writeFileSync(sOut, JSON.stringify(status, null, 2) + "\n");
    // Compact: one line per run keeps the file small and diffs readable.
    writeFileSync(
      hOut,
      `{"schemaVersion":1,"windowDays":${history.windowDays},"runs":[\n${history.runs.map((r) => JSON.stringify(r)).join(",\n")}\n]}\n`,
    );
    console.log(`\nWrote ${sOut} and ${hOut}`);
  }

  // A legacy format's host going away is expected over time; only current formats fail --strict.
  const downLive = status.banks.filter((r) => r.status === "down" && r.manifestStatus === "live" && !r.formatStatus);
  if (downLive.length > 0) {
    console.log(`\n::warning::Live endpoints down (2+ failed runs): ${downLive.map((r) => `${r.id} (${r.errorCode})`).join(", ")}`);
    if (strict) process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

