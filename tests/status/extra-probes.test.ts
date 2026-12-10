/**
 * The Addis vantage's results reach the hourly run through an artifact from
 * a self-hosted machine: only fresh, well-formed results for geo-restricted
 * banks are used (CodeRabbit #87, finding on the Addis dependency).
 */
import { describe, expect, it } from "vitest";
import { isProbeResult, readExtraProbes } from "@/lib/status/extra-probes";

const NOW = Date.parse("2026-12-05T12:17:00Z");
const MAX = 2 * 60 * 60 * 1000;
const result = (id = "telebirr", over: Record<string, unknown> = {}) => ({
  row: { id, label: id, manifestStatus: "live", status: "live", detail: "ok", checkedAt: "2026-12-05T12:05:00Z" },
  outcome: "ok",
  attempts: [{ ms: 300 }],
  latencyMs: 300,
  ...over,
});
const fileAt = (generatedAt: string, results: unknown[] = [result()]) => ({ generatedAt, runner: "self-hosted runner (Addis Ababa, ET)", results });

describe("readExtraProbes", () => {
  it("uses a fresh file", () => {
    const x = readExtraProbes(fileAt("2026-12-05T12:05:00Z"), { now: NOW, maxAgeMs: MAX });
    expect(x.reason).toBeUndefined();
    expect(x.results.map((r) => r.row.id)).toEqual(["telebirr"]);
    expect(x.runner).toMatch(/Addis/);
  });

  it("ignores a missing file (runner offline, no artifact)", () => {
    expect(readExtraProbes(undefined, { now: NOW, maxAgeMs: MAX })).toEqual({ results: [], reason: "no file" });
  });

  it("ignores a stale file, one with no time, and one from the future", () => {
    expect(readExtraProbes(fileAt("2026-12-05T09:00:00Z"), { now: NOW, maxAgeMs: MAX }).results).toEqual([]);
    expect(readExtraProbes({ results: [result()] }, { now: NOW, maxAgeMs: MAX }).results).toEqual([]);
    expect(readExtraProbes(fileAt("2026-12-05T14:00:00Z"), { now: NOW, maxAgeMs: MAX }).results).toEqual([]);
  });

  it("drops malformed results one by one", () => {
    const x = readExtraProbes(
      fileAt("2026-12-05T12:05:00Z", [
        result("telebirr"),
        result("mpesa", { outcome: "great" }),
        result("mpesa", { errorCode: "connect failed <html>" }),
        result("mpesa", { attempts: "3" }),
        result("mpesa", { row: { id: "mpesa" } }),
        null,
      ]),
      { now: NOW, maxAgeMs: MAX },
    );
    expect(x.results.map((r) => r.row.id)).toEqual(["telebirr"]);
  });

  it("only takes the ids it is allowed to (the geo-restricted banks)", () => {
    const x = readExtraProbes(fileAt("2026-12-05T12:05:00Z", [result("telebirr"), result("cbe")]), {
      now: NOW,
      maxAgeMs: MAX,
      allowIds: new Set(["telebirr", "mpesa"]),
    });
    expect(x.results.map((r) => r.row.id)).toEqual(["telebirr"]);
  });

  it("isProbeResult accepts a failure with its code", () => {
    expect(isProbeResult(result("mpesa", { outcome: "fail", failureKind: "unreachable", errorCode: "ETIMEDOUT", attempts: [{ code: "ETIMEDOUT", ms: 20000 }] }))).toBe(true);
  });
});
