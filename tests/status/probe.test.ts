/**
 * Retry and error classification for the shared probe (hourly CI check and
 * /api/health): up to 3 attempts, the last one decides, every attempt is
 * recorded, and a failure is a machine code, never a message body.
 */
import { describe, expect, it } from "vitest";
import { classifyError, probeAll, probeTarget, responseCode, CI_PROBE, ROUTE_PROBE, type Transport } from "@/lib/status/probe";
import type { ProbeTarget } from "@/lib/health";
import type { BankManifestEntry } from "@/lib/core/types";

const bank = (id: string, status: "live" | "in-development" = "live") => ({ id, status, geoBlocked: false }) as unknown as BankManifestEntry;
const target = (id: string, expect: Record<string, unknown> = { status: 400, bodyIncludes: ["not found"] }): ProbeTarget => ({
  id,
  label: id.toUpperCase(),
  bank: bank(id),
  url: `https://${id}.bank.example/r/X`,
  probe: { ref: "X", expect } as unknown as ProbeTarget["probe"],
});
const sockErr = (code: string) => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(`connect ${code} 10.1.2.3:443`), { code }) });
const answer = (status: number, body = "not found", contentType = "application/json") => ({ status, body, contentType });

function scripted(steps: Array<() => ReturnType<Transport>>) {
  let i = 0;
  const calls: number[] = [];
  const transport: Transport = async () => {
    calls.push(i);
    return steps[Math.min(i++, steps.length - 1)]();
  };
  const sleeps: number[] = [];
  return { transport, sleep: async (ms: number) => void sleeps.push(ms), calls, sleeps };
}

const opts = (s: ReturnType<typeof scripted>) => ({ ...CI_PROBE, transport: s.transport, sleep: s.sleep, checkedAt: () => "2026-12-04T10:17:00Z" });

describe("classifyError", () => {
  it("reads the socket code through fetch's cause chain", () => {
    expect(classifyError(sockErr("ECONNRESET"))).toBe("ECONNRESET");
    expect(classifyError(sockErr("ECONNREFUSED"))).toBe("ECONNREFUSED");
    expect(classifyError(sockErr("ENOTFOUND"))).toBe("ENOTFOUND");
  });
  it("names TLS failures by their code", () => {
    expect(classifyError(sockErr("CERT_HAS_EXPIRED"))).toBe("CERT_HAS_EXPIRED");
    expect(classifyError(sockErr("UNABLE_TO_VERIFY_LEAF_SIGNATURE"))).toBe("UNABLE_TO_VERIFY_LEAF_SIGNATURE");
    expect(classifyError(sockErr("ERR_TLS_CERT_ALTNAME_INVALID"))).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
  });
  it("folds every kind of timeout to ETIMEDOUT", () => {
    expect(classifyError(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }))).toBe("ETIMEDOUT");
    expect(classifyError(Object.assign(new Error("aborted"), { name: "AbortError" }))).toBe("ETIMEDOUT");
    expect(classifyError(sockErr("UND_ERR_CONNECT_TIMEOUT"))).toBe("ETIMEDOUT");
    expect(classifyError(new Error("timeout after 20s"))).toBe("ETIMEDOUT");
  });
  it("never returns message text", () => {
    expect(classifyError(new Error("connect to 10.1.2.3 failed: <html>secret</html>"))).toBe("ENETWORK");
    expect(classifyError(Object.assign(new Error("x"), { code: "weird code; drop table" }))).toBe("WEIRD_CODE__DROP_TABLE");
    expect(classifyError(Object.assign(new Error("x"), { code: "x".repeat(80) }))).toBe("ENETWORK");
    expect(classifyError(Object.assign(new Error("blocked"), { name: "HostNotAllowedError" }))).toBe("HOST_NOT_ALLOWED");
  });
  it("words an unexpected answer as its HTTP status, or a changed shape", () => {
    expect(responseCode(answer(503), ["expected HTTP 400, got 503"])).toBe("HTTP_503");
    expect(responseCode(answer(502), ["server error HTTP 502"])).toBe("HTTP_502");
    expect(responseCode(answer(400, "x"), ['body is missing "not found"'])).toBe("SHAPE_CHANGED");
  });
});

describe("probeTarget retries", () => {
  it("stops at the first matching answer", async () => {
    const s = scripted([async () => answer(400)]);
    const r = await probeTarget(target("cbe"), opts(s));
    expect(r.outcome).toBe("ok");
    expect(r.attempts).toHaveLength(1);
    expect(r.attempts[0].code).toBeUndefined();
    expect(s.sleeps).toEqual([]);
  });

  it("recovers from a transient reset on the second attempt (the Dec 1 Awash/Siinqee case)", async () => {
    const s = scripted([() => Promise.reject(sockErr("ECONNRESET")), async () => answer(400)]);
    const r = await probeTarget(target("siinqee"), opts(s));
    expect(r.outcome).toBe("ok");
    expect(r.attempts.map((a) => a.code)).toEqual(["ECONNRESET", undefined]);
    expect(s.sleeps).toEqual([3000]);
    expect(r.row.status).toBe("live");
  });

  it("gives up after 3 attempts with backoff 0, 3 s, 10 s and keeps the last code", async () => {
    const s = scripted([() => Promise.reject(sockErr("ECONNRESET")), () => Promise.reject(sockErr("ECONNREFUSED")), () => Promise.reject(sockErr("ETIMEDOUT"))]);
    const r = await probeTarget(target("awash"), opts(s));
    expect(r).toMatchObject({ outcome: "fail", failureKind: "unreachable", errorCode: "ETIMEDOUT" });
    expect(r.attempts.map((a) => a.code)).toEqual(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT"]);
    expect(s.sleeps).toEqual([3000, 10000]);
    expect(r.row.status).toBe("degraded");
    expect(r.row.detail).not.toMatch(/10\.1\.2\.3/);
  });

  it("retries an unexpected answer too, and records it as unexpected-response", async () => {
    const s = scripted([async () => answer(503, "<html>down</html>", "text/html")]);
    const r = await probeTarget(target("dashen"), opts(s));
    expect(r).toMatchObject({ outcome: "fail", failureKind: "unexpected-response", errorCode: "HTTP_503" });
    expect(r.attempts).toHaveLength(3);
  });

  it("does not probe a skipped target", async () => {
    const s = scripted([async () => answer(400)]);
    const r = await probeTarget({ ...target("telebirr"), skip: "geo-restricted" }, opts(s));
    expect(r.outcome).toBe("skipped");
    expect(r.row.status).toBe("not-checked");
    expect(s.calls).toEqual([]);
  });

  it("the route waits less than CI", () => {
    expect(CI_PROBE.backoffMs).toEqual([0, 3000, 10000]);
    expect(ROUTE_PROBE.backoffMs.length).toBe(3);
    const worst = (o: typeof CI_PROBE) => o.backoffMs.reduce((a, b) => a + b, 0) + o.backoffMs.length * o.timeoutMs;
    expect(worst(ROUTE_PROBE)).toBeLessThan(30000);
  });
});

describe("probeAll", () => {
  it("probes a shared URL once and keeps each target's own id", async () => {
    let n = 0;
    const transport: Transport = async () => {
      n++;
      return answer(400);
    };
    const a = target("cbe");
    const b = { ...target("cbe-new"), url: a.url };
    const out = await probeAll([a, b], { ...CI_PROBE, transport, sleep: async () => {} });
    expect(n).toBe(1);
    expect(out.map((r) => r.row.id)).toEqual(["cbe", "cbe-new"]);
  });
});
