/**
 * The status model's hysteresis (one failed run is degraded, two in a row
 * down, one good run recovers) and the rolling 7-day history.
 */
import { describe, expect, it } from "vitest";
import { appendHistory, applyRun, emptyHistory, historyCode, nextStatus, trimRuns, uptimeFor, MAX_HISTORY_RUNS, type HistoryRun } from "@/lib/status/model";
import type { ProbeResult } from "@/lib/status/probe";
import type { BankHealth } from "@/lib/health";

const row = (id: string, status: BankHealth["status"] = "live"): BankHealth => ({
  id,
  label: id,
  manifestStatus: "live",
  status,
  detail: status === "live" ? "Endpoint answers in the expected shape." : "Endpoint unreachable: ECONNRESET.",
  checkedAt: "x",
});
const ok = (id: string): ProbeResult => ({ row: row(id), outcome: "ok", attempts: [{ ms: 300 }], latencyMs: 300 });
const fail = (id: string, code = "ECONNRESET", kind: "unreachable" | "unexpected-response" = "unreachable"): ProbeResult => ({
  row: row(id, "degraded"),
  outcome: "fail",
  failureKind: kind,
  errorCode: code,
  attempts: [{ code, ms: 10 }, { code, ms: 10 }, { code, ms: 10 }],
  latencyMs: 10,
});
const skip = (id: string): ProbeResult => ({ row: { ...row(id, "not-checked"), detail: "Geo-restricted" }, outcome: "skipped", attempts: [] });

/** Runs results through applyRun in order, returning each status. */
function walk(runs: ProbeResult[], start?: BankHealth): BankHealth[] {
  const out: BankHealth[] = [];
  let prev = start;
  runs.forEach((r, i) => {
    prev = applyRun(prev, r, `2026-12-04T${String(i).padStart(2, "0")}:17:00Z`);
    out.push(prev);
  });
  return out;
}

describe("hysteresis", () => {
  it("live -> degraded after 1 failed run -> down after 2 in a row -> live after 1 good run", () => {
    const s = walk([ok("a"), fail("a"), fail("a"), fail("a"), ok("a")]);
    expect(s.map((x) => x.status)).toEqual(["live", "degraded", "down", "down", "live"]);
    expect(s.map((x) => x.consecutiveFailures)).toEqual([0, 1, 2, 3, 0]);
  });

  it("a single blip between good runs never reaches down", () => {
    const s = walk([ok("a"), fail("a"), ok("a"), fail("a"), ok("a")]);
    expect(s.map((x) => x.status)).not.toContain("down");
  });

  it("records the error code, the failure kind and the attempts", () => {
    const [, d] = walk([ok("a"), fail("a", "HTTP_503", "unexpected-response")]);
    expect(d).toMatchObject({ status: "degraded", errorCode: "HTTP_503", failureKind: "unexpected-response", attempts: 3 });
    expect(d.lastFailure).toEqual({ at: "2026-12-04T01:17:00Z", code: "HTTP_503", kind: "unexpected-response" });
  });

  it("keeps the last failure after recovery, but drops the run-only fields", () => {
    const s = walk([fail("a"), ok("a")]);
    expect(s[1].status).toBe("live");
    expect(s[1].errorCode).toBeUndefined();
    expect(s[1].failureKind).toBeUndefined();
    expect(s[1].lastFailure?.code).toBe("ECONNRESET");
  });

  it("tracks since: when the current status began", () => {
    const s = walk([ok("a"), ok("a"), fail("a"), fail("a")]);
    expect(s.map((x) => x.since)).toEqual(["2026-12-04T00:17:00Z", "2026-12-04T00:17:00Z", "2026-12-04T02:17:00Z", "2026-12-04T03:17:00Z"]);
  });

  it("an old daily row marked degraded does not count towards down", () => {
    const v1 = { ...row("a", "degraded") }; // no consecutiveFailures
    expect(walk([fail("a")], v1)[0].status).toBe("degraded");
  });

  it("skipped banks stay not-checked and reset the count", () => {
    expect(walk([fail("t"), skip("t")])[1]).toMatchObject({ status: "not-checked", consecutiveFailures: 0 });
  });
});

describe("history", () => {
  const run = (at: string, r: Record<string, string> = { a: "o" }): HistoryRun => ({ at, r });

  it("codes runs compactly and leaves skipped rows out", () => {
    expect(historyCode(ok("a"))).toBe("o");
    expect(historyCode(fail("a"))).toBe("u:ECONNRESET");
    expect(historyCode(fail("a", "SHAPE_CHANGED", "unexpected-response"))).toBe("x:SHAPE_CHANGED");
    expect(historyCode(skip("a"))).toBeUndefined();
  });

  it("trims runs older than 7 days before the newest", () => {
    const runs = [run("2026-11-26T10:00:00Z"), run("2026-11-27T10:17:00Z"), run("2026-12-03T10:00:00Z"), run("2026-12-04T10:00:00Z")];
    expect(trimRuns(runs).map((r) => r.at)).toEqual(["2026-11-27T10:17:00Z", "2026-12-03T10:00:00Z", "2026-12-04T10:00:00Z"]);
  });

  it("caps the number of runs and drops unparseable timestamps", () => {
    let h = emptyHistory();
    for (let i = 0; i < MAX_HISTORY_RUNS + 50; i++) h = appendHistory(h, run(new Date(Date.UTC(2026, 11, 4) + i * 60_000).toISOString()));
    expect(h.runs.length).toBe(MAX_HISTORY_RUNS);
    expect(appendHistory({ ...h, runs: [run("garbage"), ...h.runs.slice(-2)] }, run("2026-12-05T00:00:00Z")).runs.some((r) => r.at === "garbage")).toBe(false);
  });

  it("computes uptime over checked runs only", () => {
    const h = { ...emptyHistory(), runs: [run("2026-12-04T01:00:00Z", { a: "o", b: "u:ETIMEDOUT" }), run("2026-12-04T02:00:00Z", { a: "x:HTTP_503" }), run("2026-12-04T03:00:00Z", { a: "o" })] };
    expect(uptimeFor(h, "a")).toEqual({ pct: 66.7, runs: 3 });
    expect(uptimeFor(h, "b")).toEqual({ pct: 0, runs: 1 });
    expect(uptimeFor(h, "c")).toBeUndefined();
  });

  it("nextStatus writes a v2 file with uptime from the appended history", () => {
    const prev = nextStatus({ results: [ok("a"), fail("b")], at: "2026-12-04T09:17:00Z", runner: "r", checkedGeoRestricted: false });
    const next = nextStatus({ previous: prev.status, history: prev.history, results: [ok("a"), fail("b")], at: "2026-12-04T10:17:00Z", runner: "r", checkedGeoRestricted: false });
    expect(next.status).toMatchObject({ schemaVersion: 2, cadence: "hourly", generatedAt: "2026-12-04T10:17:00Z" });
    expect(next.history.runs).toHaveLength(2);
    const [a, b] = next.status.banks;
    expect(a).toMatchObject({ status: "live", uptime7d: 100, runs7d: 2 });
    expect(b).toMatchObject({ status: "down", uptime7d: 0, runs7d: 2, consecutiveFailures: 2 });
  });
});

describe("a replayed reading is not a new run (CodeRabbit #87)", () => {
  // The Addis file is accepted for up to 2 hours, so when that runner misses
  // an hour the hourly run is handed the same reading again (same checkedAt).
  const addisFail = (checkedAt: string): ProbeResult => ({ ...fail("telebirr", "ETIMEDOUT"), row: { ...row("telebirr", "degraded"), checkedAt } });
  const run = (prev: ReturnType<typeof nextStatus> | undefined, res: ProbeResult, at: string) =>
    nextStatus({ previous: prev?.status, history: prev?.history, results: [res], at, runner: "r", checkedGeoRestricted: true });

  it("one failed Addis probe used in two hourly runs stays degraded, counted once", () => {
    const first = run(undefined, addisFail("2026-12-04T10:05:30Z"), "2026-12-04T10:17:00Z");
    expect(first.status.banks[0]).toMatchObject({ status: "degraded", consecutiveFailures: 1 });
    const replay = run(first, addisFail("2026-12-04T10:05:30Z"), "2026-12-04T11:17:00Z");
    expect(replay.status.banks[0]).toMatchObject({ status: "degraded", consecutiveFailures: 1 });
    expect(replay.history.runs.filter((x) => x.r.telebirr !== undefined)).toHaveLength(1);
    expect(replay.status.banks[0].runs7d).toBe(1);
  });

  it("a second, fresh failed probe still makes it down", () => {
    const first = run(undefined, addisFail("2026-12-04T10:05:30Z"), "2026-12-04T10:17:00Z");
    const second = run(first, addisFail("2026-12-04T11:05:30Z"), "2026-12-04T11:17:00Z");
    expect(second.status.banks[0]).toMatchObject({ status: "down", consecutiveFailures: 2 });
    expect(second.history.runs.filter((x) => x.r.telebirr !== undefined)).toHaveLength(2);
  });
});
