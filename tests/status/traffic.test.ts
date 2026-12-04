/**
 * Passive per-bank counters from real verifications: a silent no-op without
 * a store, never more than bank + outcome + hour when there is one, and
 * never able to slow down or fail a verify.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { answeredPct, hourBucket, readTraffic, recordTraffic, recordVerifyOutcome, trafficBankId, trafficOutcome, trafficStore } from "@/lib/status/traffic";
import { err, ok, type Receipt } from "@/lib/core/types";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const withStore = () => {
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://kv.example.upstash.io");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "tok");
};

describe("no store configured", () => {
  it("is a no-op that makes no network call", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("KV_REST_API_URL", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(trafficStore()).toBeUndefined();
    await recordTraffic("cbe", "ok");
    recordVerifyOutcome("cbe", ok({ bankCode: "cbe" } as Receipt));
    expect(await readTraffic()).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts Vercel KV's variable names too", () => {
    expect(trafficStore({ KV_REST_API_URL: "https://x.upstash.io", KV_REST_API_TOKEN: "t" })).toEqual({ url: "https://x.upstash.io", token: "t" });
    expect(trafficStore({ UPSTASH_REDIS_REST_URL: "http://plain", UPSTASH_REDIS_REST_TOKEN: "t" })).toBeUndefined();
  });
});

describe("what is stored", () => {
  it("writes only the hour, the bank id and the outcome word", async () => {
    withStore();
    const fetchMock = vi.fn(async (_u: unknown, _i?: RequestInit) => new Response(JSON.stringify([{ result: 1 }, { result: 1 }])));
    vi.stubGlobal("fetch", fetchMock);
    await recordTraffic("dashen", "notFound", new Date(Date.UTC(2026, 11, 4, 14, 30)));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://kv.example.upstash.io/pipeline");
    expect(JSON.parse(String(init!.body))).toEqual([
      ["HINCRBY", "cheki:traffic:v1:2026120414", "dashen:notFound", 1],
      ["EXPIRE", "cheki:traffic:v1:2026120414", 691200],
    ]);
  });

  it("a verify result never leaks a reference, amount, name, account or IP into the write", async () => {
    withStore();
    const bodies: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, i?: RequestInit) => {
      bodies.push(String(i?.body));
      return new Response("[]");
    }));
    const receipt = {
      verified: true, bank: "Dashen", bankCode: "dashen", reference: "FT26167SECRET", sourceUrl: "https://x/FT26167SECRET",
      senderName: "Abebe Kebede", senderAccount: "1000123456789", amount: 98765.43, receiverName: "Almaz Tesfaye",
    } as Receipt;
    await recordTraffic(trafficBankId("dashen", ok(receipt)), trafficOutcome(ok(receipt)));
    const sent = bodies.join("\n");
    for (const s of ["FT26167SECRET", "Abebe", "Almaz", "1000123456789", "98765", "10.77."]) expect(sent).not.toContain(s);
    expect(sent).toContain("dashen:ok");
  });

  it("refuses anything that is not a manifest bank id or a known outcome", async () => {
    withStore();
    const fetchMock = vi.fn(async () => new Response("[]"));
    vi.stubGlobal("fetch", fetchMock);
    await recordTraffic("FT26167SECRET", "ok");
    await recordTraffic("not-a-bank", "ok");
    await recordTraffic("cbe", "something" as never);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("classification", () => {
  it("maps verify results to the four outcomes, and skips checks that never reached a bank", () => {
    expect(trafficOutcome(ok({} as Receipt))).toBe("ok");
    expect(trafficOutcome(err({ kind: "EXTRACTION_ERROR", bank: "CBE", message: "m", code: "notFound" }))).toBe("notFound");
    expect(trafficOutcome(err({ kind: "EXTRACTION_ERROR", bank: "CBE", message: "m", code: "gate:amount" }))).toBe("ok");
    expect(trafficOutcome(err({ kind: "ENDPOINT_ERROR", bank: "CBE", message: "m", cause: "timeout" }))).toBe("timeout");
    expect(trafficOutcome(err({ kind: "ENDPOINT_ERROR", bank: "CBE", message: "m", cause: "network" }))).toBe("endpointError");
    expect(trafficOutcome(err({ kind: "ENDPOINT_ERROR", bank: "CBE", message: "m" }))).toBe("endpointError");
    expect(trafficOutcome(err({ kind: "REF_ERROR", bank: "CBE", message: "m" }))).toBeUndefined();
    expect(trafficOutcome(err({ kind: "MISSING_INPUT", field: "bank", message: "m" }))).toBeUndefined();
    expect(trafficOutcome(err({ kind: "INTERNAL_ERROR", message: "m" }))).toBeUndefined();
  });

  it("finds the bank id from the input, the receipt, or the parser's name", () => {
    expect(trafficBankId("CBE", err({ kind: "ENDPOINT_ERROR", bank: "x", message: "m" }))).toBe("cbe");
    expect(trafficBankId("", ok({ bankCode: "boa" } as Receipt))).toBe("boa");
    expect(trafficBankId(undefined, err({ kind: "INTERNAL_ERROR", message: "m" }))).toBeUndefined();
  });

  it("buckets by UTC clock hour and reports the share of checks the bank answered", () => {
    expect(hourBucket(new Date(Date.UTC(2026, 0, 2, 3, 59)))).toBe("2026010203");
    expect(answeredPct({ ok: 90, notFound: 7, endpointError: 2, timeout: 1 })).toBe(97);
    expect(answeredPct({ ok: 0, notFound: 0, endpointError: 0, timeout: 0 })).toBeUndefined();
  });
});

describe("reading", () => {
  it("sums the last full hour and the last 24 hours per bank, ignoring junk fields", async () => {
    withStore();
    const now = new Date(Date.UTC(2026, 11, 4, 14, 30));
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, i?: RequestInit) => {
      const cmds = JSON.parse(String(i?.body)) as string[][];
      expect(cmds[0]).toEqual(["HGETALL", "cheki:traffic:v1:2026120413"]);
      expect(cmds).toHaveLength(24);
      return new Response(JSON.stringify(cmds.map((_, k) => ({ result: k === 0 ? ["cbe:ok", "3", "cbe:timeout", "1", "evil:<script>", "9"] : k === 5 ? ["cbe:ok", "10"] : [] }))));
    }));
    expect(await readTraffic(now)).toEqual({
      cbe: { lastHour: { ok: 3, notFound: 0, endpointError: 0, timeout: 1 }, last24h: { ok: 13, notFound: 0, endpointError: 0, timeout: 1 } },
    });
  });

  it("a broken store reads as no data, never an error", async () => {
    withStore();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    expect(await readTraffic()).toBeUndefined();
  });
});

describe("a verify is never slowed or failed by counting", () => {
  it("/api/verify answers while the store hangs", async () => {
    withStore();
    vi.resetModules();
    const { Verifier } = await import("@/lib");
    vi.spyOn(Verifier.prototype, "verify").mockResolvedValue(err({ kind: "ENDPOINT_ERROR", bank: "Dashen", message: "The bank did not answer in time.", cause: "timeout" }));
    let storeCalls = 0;
    vi.stubGlobal("fetch", vi.fn(async (u: unknown) => {
      if (String(u).includes("upstash")) {
        storeCalls++;
        return new Promise<Response>(() => {}); // never resolves
      }
      throw new Error("unexpected fetch");
    }));
    const { POST } = await import("@/app/api/verify/route");
    const req = new NextRequest("https://cheki.et/api/verify", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "10.99.0.1" },
      body: JSON.stringify({ bank: "dashen", reference: "FT26167ABCDE" }),
    });
    const t0 = Date.now();
    const res = await POST(req);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(res.status).toBe(502);
    expect(storeCalls).toBe(1);
  });

  it("/api/verify still answers when the store throws synchronously", async () => {
    withStore();
    vi.resetModules();
    const { Verifier } = await import("@/lib");
    vi.spyOn(Verifier.prototype, "verify").mockResolvedValue(ok({ verified: true, bank: "Dashen", bankCode: "dashen", reference: "FT26167ABCDE", sourceUrl: "https://x" } as Receipt));
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("boom"); }));
    const { POST } = await import("@/app/api/verify/route");
    const res = await POST(new NextRequest("https://cheki.et/api/verify", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "10.99.0.2" },
      body: JSON.stringify({ bank: "dashen", reference: "FT26167ABCDE" }),
    }));
    expect(res.status).toBe(200);
  });
});
