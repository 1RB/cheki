/**
 * The probe reads every bank the way /api/verify does (prod, 2026-12-05:
 * /api/health showed Hijra, Rammis and Zemen unreachable while verify
 * worked):
 *   - the same per-URL TLS choice as safeFetch, so Hijra's and Rammis' hosts
 *     go through the temporary key pin until PIN_END, and no other host does;
 *   - per-bank timeouts (Zemen answers in about 10 s, so 5 s was too short),
 *     inside a per-target budget that keeps /api/health under maxDuration.
 * Plus a drift check that every live bank, including those from #85/#86, is
 * covered by the probe and the status model.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { CI_PROBE, fetchTransport, probeAll, probeTarget, probeTimeoutFor, ROUTE_PROBE, SLOW_BANK_PROBE_TIMEOUT_MS, type Transport } from "@/lib/status/probe";
import { buildProbeTargets, type ProbeTarget } from "@/lib/health";
import { EXPIRED_CERT_PINS, PIN_END, retirePinnedDispatcher } from "@/lib/http/cert-pin";
import { getAllBanks, getParser } from "@/lib";
import { nextStatus, emptyHistory } from "@/lib/status/model";
import { isStatusFile } from "@/lib/status/source";
import type { BankManifestEntry } from "@/lib/core/types";
import { maxDuration } from "@/app/api/health/route";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  retirePinnedDispatcher();
});

const NEW_BANKS = ["hijra", "rammis", "abay", "kaafi", "amhara", "zemen"];

function captureFetch() {
  const calls: Array<{ url: string; init: RequestInit & { dispatcher?: unknown } }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
    }),
  );
  return calls;
}

describe("fetchTransport uses verify's TLS path", () => {
  const targets = buildProbeTargets({ checkGeoRestricted: false });
  const urlOf = (id: string) => targets.find((t) => t.id === id)!.url!;

  it("Hijra's and Rammis' probe URLs are on the pinned hosts", () => {
    for (const id of ["hijra", "rammis"]) {
      expect(Object.keys(EXPIRED_CERT_PINS), id).toContain(new URL(urlOf(id)).hostname);
    }
  });

  it("sends Hijra and Rammis through the pinned dispatcher before PIN_END", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T12:00:00Z"));
    const calls = captureFetch();
    for (const id of ["hijra", "rammis"]) await fetchTransport(urlOf(id), undefined, 5000);
    expect(calls).toHaveLength(2);
    for (const c of calls) expect(c.init.dispatcher, c.url).toBeDefined();
  });

  it("gives every other bank Node's normal TLS (no dispatcher)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T12:00:00Z"));
    const calls = captureFetch();
    for (const id of ["zemen", "abay", "amhara", "awash"]) await fetchTransport(urlOf(id), undefined, 5000);
    for (const c of calls) expect(c.init.dispatcher, c.url).toBeUndefined();
  });

  it("stops using the pin from PIN_END on", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(PIN_END.getTime() + 1000));
    const calls = captureFetch();
    await fetchTransport(urlOf("hijra"), undefined, 5000);
    expect(calls[0].init.dispatcher).toBeUndefined();
  });

  it("still never follows a redirect and keeps the allowlist", async () => {
    const calls = captureFetch();
    await fetchTransport(urlOf("zemen"), undefined, 5000);
    expect(calls[0].init.redirect).toBe("manual");
    await expect(fetchTransport("https://evil.example/x", undefined, 5000)).rejects.toThrow();
  });
});

describe("per-bank timeouts and the route budget", () => {
  const bank = (id: string) => ({ id, status: "live", geoBlocked: false }) as unknown as BankManifestEntry;
  const target = (id: string): ProbeTarget => ({
    id,
    label: id,
    bank: bank(id),
    url: `https://${id}.bank.example/r/X`,
    probe: { ref: "X", expect: { status: 404 } } as unknown as ProbeTarget["probe"],
  });

  it("Zemen gets 15 s on the route; others keep 5 s; CI keeps 20 s for all", () => {
    expect(SLOW_BANK_PROBE_TIMEOUT_MS.zemen).toBe(15000);
    expect(probeTimeoutFor(target("zemen"), ROUTE_PROBE)).toBe(15000);
    expect(probeTimeoutFor(target("awash"), ROUTE_PROBE)).toBe(5000);
    expect(probeTimeoutFor(target("zemen"), CI_PROBE)).toBe(20000);
    // The slow-bank timeout never undercuts what CI already gives.
    for (const ms of Object.values(SLOW_BANK_PROBE_TIMEOUT_MS)) expect(ms).toBeLessThanOrEqual(CI_PROBE.timeoutMs);
  });

  it("passes the bank's own timeout to the transport", async () => {
    const seen: number[] = [];
    const transport: Transport = async (_u, _h, ms) => {
      seen.push(ms);
      return { status: 404, contentType: "text/plain", body: "" };
    };
    await probeAll([target("zemen"), target("awash")], { ...ROUTE_PROBE, transport, sleep: async () => {} });
    expect(seen.sort()).toEqual([15000, 5000].sort());
  });

  it("a slow bank that times out gets one shorter retry, never past the budget", async () => {
    let clock = 0;
    const seen: number[] = [];
    const transport: Transport = async (_u, _h, ms) => {
      seen.push(ms);
      clock += ms;
      throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
    };
    const r = await probeTarget(target("zemen"), { ...ROUTE_PROBE, transport, now: () => clock, sleep: async (ms) => void (clock += ms) });
    // 15 s, then 1 s wait, then the 8 s left of 24 s; no room for a third.
    expect(seen).toEqual([15000, 8000]);
    expect(r.errorCode).toBe("ETIMEDOUT");
    expect(clock).toBeLessThanOrEqual(ROUTE_PROBE.budgetMs!);
  });

  it("a slow bank whose connection stalls at Node's 10 s limit is retried and can recover", async () => {
    let clock = 0;
    let n = 0;
    const seen: number[] = [];
    const transport: Transport = async (_u, _h, ms) => {
      seen.push(ms);
      if (n++ === 0) {
        clock += 10500;
        throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } });
      }
      clock += 400;
      return { status: 404, contentType: "text/plain", body: "" };
    };
    const r = await probeTarget(target("zemen"), { ...ROUTE_PROBE, transport, now: () => clock, sleep: async (ms) => void (clock += ms) });
    expect(r.outcome).toBe("ok");
    expect(r.attempts.map((a) => a.code)).toEqual(["ETIMEDOUT", undefined]);
    // The retry got the rest of the budget (24 - 10.5 - 1 = 12.5 s), not its full 15 s.
    expect(seen).toEqual([15000, 12500]);
    expect(clock).toBeLessThanOrEqual(ROUTE_PROBE.budgetMs!);
  });

  it("no retry starts when less than a normal attempt is left", async () => {
    let clock = 0;
    const transport: Transport = async () => {
      clock += 19000;
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
    };
    const r = await probeTarget(target("zemen"), { ...ROUTE_PROBE, transport, now: () => clock, sleep: async (ms) => void (clock += ms) });
    // 24 - 19 - 1 = 4 s left, under the 5 s a normal attempt gets.
    expect(r.attempts).toHaveLength(1);
  });

  it("a fast failure still gets its retry inside the budget", async () => {
    let clock = 0;
    let n = 0;
    const transport: Transport = async () => {
      clock += 200;
      if (n++ === 0) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
      return { status: 404, contentType: "text/plain", body: "" };
    };
    const r = await probeTarget(target("zemen"), { ...ROUTE_PROBE, transport, now: () => clock, sleep: async (ms) => void (clock += ms) });
    expect(r.outcome).toBe("ok");
    expect(r.attempts.map((a) => a.code)).toEqual(["ECONNRESET", undefined]);
  });

  it("every bank's worst case on the route fits the budget, and the budget fits maxDuration with headroom", () => {
    const budget = ROUTE_PROBE.budgetMs!;
    expect(budget).toBeLessThanOrEqual(maxDuration * 1000 - 5000);
    // A normal bank's full retry schedule fits without being cut.
    const normal = ROUTE_PROBE.backoffMs.reduce((a, b) => a + b, 0) + ROUTE_PROBE.backoffMs.length * ROUTE_PROBE.timeoutMs;
    expect(normal).toBeLessThanOrEqual(budget);
    // A slow bank always gets at least one full attempt.
    for (const ms of Object.values(SLOW_BANK_PROBE_TIMEOUT_MS)) expect(ms).toBeLessThanOrEqual(budget);
  });
});

describe("drift: every live bank is in the probe and the status model", () => {
  it("each live bank (including Hijra, Rammis, Abay, KAAFI, Amhara and Zemen) has a probe target, a parser and a valid row", () => {
    const targets = buildProbeTargets({ checkGeoRestricted: false });
    const live = getAllBanks().filter((b) => b.status === "live");
    for (const id of NEW_BANKS) expect(live.map((b) => b.id), id).toContain(id);
    for (const b of live) {
      const t = targets.find((x) => x.id === b.id && !x.formatStatus);
      expect(t, b.id).toBeDefined();
      if (b.geoBlocked) {
        expect(t!.skip, b.id).toBe("geo-restricted");
      } else {
        expect(t!.url, b.id).toMatch(/^https:\/\//);
        expect(getParser(b.id), b.id).toBeDefined();
      }
    }
    const results = targets.map((t) => ({
      row: { id: t.id, label: t.label, manifestStatus: t.bank.status, status: "live" as const, detail: "ok", checkedAt: "2026-12-05T12:17:00Z" },
      outcome: t.url && !t.skip ? ("ok" as const) : ("skipped" as const),
      attempts: t.url && !t.skip ? [{ ms: 120 }] : [],
    }));
    const { status, history } = nextStatus({ results, at: "2026-12-05T12:17:00Z", runner: "r", checkedGeoRestricted: false, history: emptyHistory() });
    expect(isStatusFile(status)).toBe(true);
    for (const id of NEW_BANKS) {
      expect(status.banks.find((b) => b.id === id)?.status, id).toBe("live");
      expect(history.runs[0].r[id], id).toBe("o");
    }
  });

  it("eBirr's coopay tenant is on the host the eBirr row probes, and the retired coop route is not probed", async () => {
    const { detectBankFromUrl } = await import("@/lib/adapters/url-detector");
    const targets = buildProbeTargets({ checkGeoRestricted: false });
    const ebirr = targets.find((t) => t.id === "ebirr" && !t.formatStatus)!;
    const coopay = detectBankFromUrl("https://receipt.ebirr.com/coopay/AbCdEf123456");
    expect(coopay?.bank).toBe("ebirr");
    expect(new URL(ebirr.url!).hostname).toBe("receipt.ebirr.com");
    for (const t of targets) expect(t.url ?? "", t.id).not.toMatch(/\/coop\//);
  });

  it("Abay's probe matches Abay's real unknown-token page (seen 2026-12-05)", async () => {
    const { evaluate } = await import("@/lib/health");
    const t = buildProbeTargets({ checkGeoRestricted: false }).find((x) => x.id === "abay")!;
    const body =
      '<!DOCTYPE html>\n<html lang="en">\n<head>\n  <title>Abay Bank Info</title>\n</head>\n<body>\n  <div class="container">\n' +
      '    <div class="error-code">404</div>\n    <div class="message">Not Found</div>\n  </div>\n</body>\n</html>\n';
    const row = evaluate(t, { response: { status: 404, contentType: "text/html; charset=utf-8", body } }, "2026-12-05T12:17:00Z");
    expect(row.status, row.detail).toBe("live");
    // A real receipt page (HTTP 200) is not the unknown-token answer.
    expect(evaluate(t, { response: { status: 200, contentType: "text/html", body } }, "2026-12-05T12:17:00Z").status).toBe("degraded");
  });
});
