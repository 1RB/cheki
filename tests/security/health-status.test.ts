/**
 * /api/health's envelope `status` is derived from the banks, not a constant:
 * "ok" only when every bank answered as expected, is expected to block cloud
 * IPs, or is not built yet. A constant would let the route answer "ok" while
 * a bank is down or has no parser, which is exactly what `status` exists to
 * tell a caller.
 *
 * It also reads the same status model as /status: retries, error codes (no
 * message bodies), and a `state` judged by the hourly check's own rule.
 *
 * The route caches at module level, so each case re-imports it fresh.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  banks: [] as import("@/lib/core/types").BankManifestEntry[],
  /** Live banks whose parser lookup fails (the registry has no entry). */
  noParser: new Set<string>(),
  /** Endpoint hosts whose probe throws, with the socket code it throws. */
  failing: new Map<string, string>(),
  /** Hosts that fail only on their first attempt. */
  flaky: new Set<string>(),
  /** Hosts that answer 503. */
  http503: new Set<string>(),
  /** Status model rows the route reads (by id). */
  model: [] as Array<Record<string, unknown>>,
  calls: new Map<string, number>(),
}));

vi.mock("@/lib", () => ({
  getAllBanks: () => state.banks,
  getParser: (id: string) => (state.noParser.has(id) ? undefined : ({} as never)),
}));

vi.mock("@/lib/health", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/health")>();
  return {
    ...real,
    buildProbeTargets: () =>
      state.banks.map((bank) => ({
        id: bank.id,
        label: bank.id,
        bank,
        url: `https://${bank.id}.bank.example/receipt/X`,
        probe: { ref: "X", expect: {} },
      })),
  };
});

vi.mock("@/lib/security/hosts", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/security/hosts")>();
  return { ...real, assertAllowedUrl: () => {} };
});

vi.mock("@/lib/status/probe", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/status/probe")>();
  // Same attempt count, no waiting.
  return { ...real, ROUTE_PROBE: { backoffMs: [0, 0, 0], timeoutMs: 1000 } };
});

vi.mock("@/lib/status/source", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/status/source")>();
  return {
    ...real,
    loadStatus: async () => ({
      status: { generatedAt: "2026-12-04T10:17:00Z", runner: "test", checkedGeoRestricted: false, banks: state.model },
      source: "remote",
    }),
  };
});

const bank = (id: string, extra: Record<string, unknown> = {}): import("@/lib/core/types").BankManifestEntry =>
  ({
    id,
    name: id.toUpperCase(),
    status: "live",
    endpoint: `https://${id}.bank.example/receipt/{ref}`,
    geoBlocked: false,
    ...extra,
  }) as unknown as import("@/lib/core/types").BankManifestEntry;

type Body = {
  status: string;
  statusGeneratedAt: string;
  banks: Array<{ id: string; status: string; state: string; attempts: number; errorCode?: string; latencyMs: number }>;
};

async function probe(): Promise<Body> {
  vi.resetModules();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => {
      const host = new URL(String(url)).hostname;
      const n = (state.calls.get(host) ?? 0) + 1;
      state.calls.set(host, n);
      const code = state.failing.get(host);
      if (code) throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(`read ${code} 10.0.0.5:443 secret-body`), { code }) });
      if (state.flaky.has(host) && n === 1) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
      if (state.http503.has(host)) return new Response("<html>Service Unavailable</html>", { status: 503 });
      return new Response("ok", { status: 200 });
    })
  );
  const { GET } = await import("@/app/api/health/route");
  return (await (await GET()).json()) as Body;
}

afterEach(() => {
  vi.unstubAllGlobals();
  state.banks = [];
  state.noParser.clear();
  state.failing.clear();
  state.flaky.clear();
  state.http503.clear();
  state.model = [];
  state.calls.clear();
});

describe("/api/health envelope status", () => {
  it("is ok when every bank answers, is expected to block us, or is not built yet", async () => {
    state.banks = [bank("cbe"), bank("telebirr", { geoBlocked: true }), bank("nib", { status: "in-development" })];
    state.failing.set("telebirr.bank.example", "ETIMEDOUT");
    const body = await probe();
    expect(body.status).toBe("ok");
    expect(body.banks.map((b) => [b.id, b.status])).toEqual([
      ["cbe", "reachable"],
      ["telebirr", "geo-blocked"],
      ["nib", "in-development"],
    ]);
  });

  it("is degraded when a live bank's endpoint cannot be reached, and says why with a code", async () => {
    state.banks = [bank("cbe"), bank("dashen")];
    state.failing.set("dashen.bank.example", "ECONNRESET");
    const body = await probe();
    expect(body.status).toBe("degraded");
    expect(body.banks.map((b) => [b.id, b.status])).toEqual([
      ["cbe", "reachable"],
      ["dashen", "unreachable"],
    ]);
    const dashen = body.banks.find((b) => b.id === "dashen")!;
    expect(dashen.errorCode).toBe("ECONNRESET");
    expect(dashen.attempts).toBe(3);
    // A code, never the low-level message.
    expect(JSON.stringify(body)).not.toMatch(/10\.0\.0\.5|secret-body|fetch failed/);
  });

  it("retries: a bank that fails once and then answers is reachable", async () => {
    state.banks = [bank("siinqee")];
    state.flaky.add("siinqee.bank.example");
    const body = await probe();
    expect(body.status).toBe("ok");
    expect(body.banks[0]).toMatchObject({ status: "reachable", attempts: 2 });
    expect(body.banks[0].errorCode).toBeUndefined();
  });

  it("an answer in the wrong shape is unexpected-response with its HTTP code", async () => {
    state.banks = [bank("awash")];
    state.http503.add("awash.bank.example");
    const body = await probe();
    expect(body.status).toBe("degraded");
    expect(body.banks[0]).toMatchObject({ status: "unexpected-response", errorCode: "HTTP_503", attempts: 3 });
  });

  it("an expected geo-block never degrades the answer, and gets a single attempt", async () => {
    state.banks = [bank("telebirr", { geoBlocked: true }), bank("mpesa", { geoBlocked: true })];
    state.failing.set("telebirr.bank.example", "ETIMEDOUT");
    state.failing.set("mpesa.bank.example", "ECONNREFUSED");
    const body = await probe();
    expect(body.banks.map((b) => b.status)).toEqual(["geo-blocked", "geo-blocked"]);
    expect(body.banks.map((b) => b.attempts)).toEqual([1, 1]);
    expect(body.status).toBe("ok");
  });

  it("is degraded when a live bank has no parser to check it with", async () => {
    state.banks = [bank("cbe"), bank("phantom")];
    state.noParser.add("phantom");
    const body = await probe();
    expect(body.status).toBe("degraded");
    expect(body.banks.map((b) => [b.id, b.status])).toEqual([
      ["cbe", "reachable"],
      ["phantom", "no-parser"],
    ]);
  });
});

describe("/api/health agrees with the /status model", () => {
  it("applies its probe to the model's row with the hourly rule", async () => {
    state.banks = [bank("cbe"), bank("awash"), bank("boa")];
    state.model = [
      // Was degraded (1 failed run); this probe fails too -> down, like the next hourly run would say.
      { id: "awash", label: "Awash", status: "degraded", detail: "x", consecutiveFailures: 1, checkedAt: "2026-12-04T10:17:00Z" },
      // Was down; one good probe brings it back.
      { id: "boa", label: "BOA", status: "down", detail: "x", consecutiveFailures: 3, checkedAt: "2026-12-04T10:17:00Z" },
      { id: "cbe", label: "CBE", status: "live", detail: "x", consecutiveFailures: 0, checkedAt: "2026-12-04T10:17:00Z" },
    ];
    state.failing.set("awash.bank.example", "ECONNRESET");
    const body = await probe();
    expect(body.statusGeneratedAt).toBe("2026-12-04T10:17:00Z");
    expect(Object.fromEntries(body.banks.map((b) => [b.id, b.state]))).toEqual({ cbe: "live", awash: "down", boa: "live" });
  });

  it("one failure on a live bank is degraded, not down", async () => {
    state.banks = [bank("siinqee")];
    state.model = [{ id: "siinqee", label: "Siinqee", status: "live", detail: "x", consecutiveFailures: 0, checkedAt: "2026-12-04T10:17:00Z" }];
    state.failing.set("siinqee.bank.example", "ECONNREFUSED");
    const body = await probe();
    expect(body.banks[0]).toMatchObject({ status: "unreachable", state: "degraded", errorCode: "ECONNREFUSED" });
  });
});
