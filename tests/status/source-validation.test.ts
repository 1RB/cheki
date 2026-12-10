/**
 * What /status.json and /status-history.json accept from the status-data
 * branch before serving it (CodeRabbit #87): every required field, v2 fields
 * only when well-formed, and the full history envelope. Anything else falls
 * back (status) or reads as no history.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { bundledStatus, isStatusFile, isStatusHistory, loadHistory, loadStatus } from "@/lib/status/source";
import { emptyHistory, nextStatus } from "@/lib/status/model";
import type { BankHealth, StatusFile } from "@/lib/health";
import type { ProbeResult } from "@/lib/status/probe";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const AT = "2026-12-05T12:17:00Z";
const row = (over: Partial<Record<keyof BankHealth, unknown>> = {}): BankHealth =>
  ({ id: "cbe", label: "CBE", manifestStatus: "live", status: "live", detail: "ok", checkedAt: AT, ...over }) as BankHealth;
const file = (banks: unknown[], over: Record<string, unknown> = {}) => ({ generatedAt: AT, runner: "GitHub Actions", checkedGeoRestricted: false, banks, ...over });

describe("isStatusFile", () => {
  it("accepts the bundled daily file (no v2 fields) and a full v2 row", () => {
    expect(isStatusFile(bundledStatus)).toBe(true);
    const v2 = row({
      status: "down",
      failureKind: "unreachable",
      errorCode: "ECONNRESET",
      attempts: 3,
      latencyMs: 1200,
      consecutiveFailures: 2,
      since: AT,
      lastFailure: { at: AT, code: "ECONNRESET", kind: "unreachable" },
      uptime7d: 97.5,
      runs7d: 160,
    });
    expect(isStatusFile(file([v2], { schemaVersion: 2, cadence: "hourly" }))).toBe(true);
  });

  it("accepts what the hourly script writes, for every bank including the new ones", () => {
    const results: ProbeResult[] = ["hijra", "rammis", "abay", "kaafi", "amhara", "zemen", "cbe:cbe-ft-pdf"].map((id, i) => ({
      row: row({ id, label: id }),
      outcome: i % 2 ? "ok" : "fail",
      ...(i % 2 ? {} : { failureKind: "unreachable" as const, errorCode: "ETIMEDOUT" }),
      attempts: [{ ms: 10 }],
      latencyMs: 10,
    }));
    const { status, history } = nextStatus({ results, at: AT, runner: "r", checkedGeoRestricted: false, history: emptyHistory() });
    expect(isStatusFile(status)).toBe(true);
    expect(isStatusHistory(history)).toBe(true);
  });

  it.each([
    ["checkedAt null", { checkedAt: null }],
    ["checkedAt not a date", { checkedAt: "yesterday-ish" }],
    ["no checkedAt", { checkedAt: undefined }],
    ["no label", { label: undefined }],
    ["detail not a string", { detail: 3 }],
    ["unknown manifestStatus", { manifestStatus: "beta" }],
    ["unknown status", { status: "ok" }],
    ["consecutiveFailures as a string", { consecutiveFailures: "1" }],
    ["negative attempts", { attempts: 0 }],
    ["errorCode with message text", { errorCode: "connect failed: <html>" }],
    ["failureKind outside the list", { failureKind: "dns" }],
    ["lastFailure without a time", { lastFailure: { code: "ETIMEDOUT", kind: "unreachable" } }],
    ["uptime over 100", { uptime7d: 140 }],
    ["since not a date", { since: 5 }],
    ["formatStatus other than legacy", { formatStatus: "current" }],
    ["bad id", { id: "CBE BANK" }],
  ])("rejects a row with %s", (_, over) => {
    expect(isStatusFile(file([row(over as Partial<Record<keyof BankHealth, unknown>>)]))).toBe(false);
  });

  it("rejects a broken envelope", () => {
    expect(isStatusFile(file([row()], { checkedGeoRestricted: "no" }))).toBe(false);
    expect(isStatusFile(file([row()], { generatedAt: null }))).toBe(false);
    expect(isStatusFile(file([row()], { runner: 1 }))).toBe(false);
    expect(isStatusFile(file([row()], { cadence: "weekly" }))).toBe(false);
    expect(isStatusFile(file([null]))).toBe(false);
    expect(isStatusFile([])).toBe(false);
  });

  it("loadStatus falls back to the bundled file when the remote row is malformed", async () => {
    vi.stubEnv("CHEKI_STATUS_DATA_URL", "https://status.example");
    const bad = file([row({ checkedAt: null })], { generatedAt: "2099-01-01T00:00:00Z" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(bad), { status: 200 })));
    const loaded = await loadStatus();
    expect(loaded.source).toBe("bundled");
    expect(loaded.status).toBe(bundledStatus as StatusFile);
  });
});

describe("isStatusHistory", () => {
  const h = (over: Record<string, unknown> = {}) => ({ schemaVersion: 1, windowDays: 7, runs: [{ at: AT, r: { cbe: "o", awash: "u:ECONNRESET", dashen: "x:HTTP_503" } }], ...over });

  it("accepts a valid history and a valid empty one", () => {
    expect(isStatusHistory(h())).toBe(true);
    expect(isStatusHistory(emptyHistory())).toBe(true);
  });

  it.each([
    ["the review's example: no envelope, bad time, array result map", { runs: [{ at: "invalid", r: [] }] }],
    ["no schemaVersion", h({ schemaVersion: undefined })],
    ["another schemaVersion", h({ schemaVersion: 2 })],
    ["no windowDays", h({ windowDays: undefined })],
    ["windowDays not a whole number", h({ windowDays: 7.5 })],
    ["runs not an array", h({ runs: {} })],
    ["a run with an unparseable time", h({ runs: [{ at: "invalid", r: {} }] })],
    ["a run with an array result map", h({ runs: [{ at: AT, r: [] }] })],
    ["a run with a bad result code", h({ runs: [{ at: AT, r: { cbe: "ok" } }] })],
    ["a run with message text in a code", h({ runs: [{ at: AT, r: { cbe: "u:connect failed" } }] })],
    ["a run with a bad bank id", h({ runs: [{ at: AT, r: { "CBE BANK": "o" } }] })],
    ["a null run", h({ runs: [null] })],
    ["too many runs", h({ runs: Array.from({ length: 401 }, () => ({ at: AT, r: {} })) })],
  ])("rejects %s", (_, j) => {
    expect(isStatusHistory(j)).toBe(false);
  });

  it("loadHistory returns undefined for a malformed file", async () => {
    vi.stubEnv("CHEKI_STATUS_DATA_URL", "https://status.example");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ runs: [{ at: "invalid", r: [] }] }), { status: 200 })));
    expect(await loadHistory()).toBeUndefined();
  });
});
