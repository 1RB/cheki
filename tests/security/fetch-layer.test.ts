/**
 * Fetch layer: retry policy, status handling, reference validation and URL
 * encoding (review M1, M3, H1 M-Pesa status, abuse item 7).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { Verifier } from "@/lib";
import { getParser } from "@/lib/parsers/registry";
import { getBank } from "@/lib/manifest/loader";
import "@/lib/parsers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const BOA_OK = JSON.stringify({
  body: [{
    "Source Account Name": "John Doe",
    "Source Account": "1****7890",
    "Receiver's Name": "Jane Smith",
    "Receiver's Account": "1****54321",
    "Transferred Amount": "5,000.00 ETB",
    "Transaction Date": "2026-06-15",
    "Transaction Reference": "FT26167ABCDE",
  }],
});

describe("retry policy", () => {
  const v = new Verifier();

  it("does not retry a 404", async () => {
    const fetchMock = vi.fn(async () => new Response("not found", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await v.verify({ bank: "boa", reference: "FT26167ABCDE", accountNumber: "1000054321" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe("EXTRACTION_ERROR");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry other 4xx and does not treat them as success", async () => {
    const fetchMock = vi.fn(async () => new Response('{"message":"Forbidden"}', { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await v.verify({ bank: "boa", reference: "FT26167ABCDE", accountNumber: "1000054321" });
    expect(r.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a 5xx at most once (2 attempts in total)", async () => {
    const fetchMock = vi.fn(async () => new Response("down", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await v.verify({ bank: "boa", reference: "FT26167ABCDE", accountNumber: "1000054321" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe("ENDPOINT_ERROR");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries a network error at most once and hides the low-level message", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("connect ECONNREFUSED 10.0.0.5:6379");
    });
    vi.stubGlobal("fetch", fetchMock);
    const r = await v.verify({ bank: "boa", reference: "FT26167ABCDE", accountNumber: "1000054321" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(r.ok).toBe(false);
    if (!r.ok && r.error.kind === "ENDPOINT_ERROR") expect(r.error.message).not.toMatch(/ECONNREFUSED|10\.0\.0\.5/);
  });

  it("succeeds after one 5xx", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("down", { status: 502 }))
      .mockResolvedValueOnce(new Response(BOA_OK, { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await v.verify({ bank: "boa", reference: "FT26167ABCDE", accountNumber: "1000054321" });
    expect(r.ok && r.value.verified).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("reference validation and encoding (review M1)", () => {
  const v = new Verifier();
  const banks: Array<{ bank: string; accountNumber?: string; phoneNumber?: string }> = [
    { bank: "cbe", accountNumber: "1000000006171" },
    { bank: "cbe-new" },
    { bank: "telebirr" },
    { bank: "boa", accountNumber: "1000054321" },
    { bank: "mpesa" },
    { bank: "dashen" },
    { bank: "awash" },
    { bank: "zemen" },
    { bank: "cbebirr", phoneNumber: "251911223344" },
  ];
  const evil = ["../../../admin?z=1", "../health#", "X&foo=bar#", "FT123/../x", "FT1?x=1", "FT1#frag", "a b", "%2e%2e"];

  it("rejects /, #, ?, & and .. before any fetch, for every bank", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    for (const b of banks) {
      for (const reference of evil) {
        const r = await v.verify({ ...b, reference });
        expect(r.ok, `${b.bank} ${reference}`).toBe(false);
        // In-development banks are refused before input checks.
        const kinds = getBank(b.bank)?.status === "live" ? ["REF_ERROR", "MISSING_INPUT"] : ["BANK_NOT_SUPPORTED"];
        if (!r.ok) expect(kinds, `${b.bank} ${reference}`).toContain(r.error.kind);
      }
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("every parser's own reference check rejects them too, live or in development", () => {
    for (const b of banks) {
      const parser = getParser(b.bank)!;
      for (const reference of evil) {
        expect(parser.normalizeReference(reference).ok, `${b.bank} ${reference}`).toBe(false);
      }
    }
  });

  it("requires a digits-only account suffix", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r = await v.verify({ bank: "boa", reference: "FT26167ABCDE", accountNumber: "12#45" });
    expect(r.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("URL-encodes references in every bank URL builder", () => {
    const enc = "A%2FB%3F%23";
    expect(getParser("cbe")!.buildUrl("A/B?#", "12345678")).toContain(`id=${enc}12345678`);
    expect(getParser("cbe-new")!.buildUrl("A/B?#")).toMatch(new RegExp(`/${enc}$`));
    expect(getParser("boa")!.buildUrl("A/B?#", "1000054321")).toContain(`id=${enc}54321`);
    expect(getParser("telebirr")!.buildUrl("A/B?#")).toMatch(new RegExp(`/receipt/${enc}$`));
    expect(getParser("zemen")!.buildUrl("A/B?#")).toContain(`/ft/${enc}/pdf`);
    expect(getParser("zemen")!.buildUrl("A/B?#", "1012345678")).toContain(`/ft/12345678${enc}/pdf`);
    expect(getParser("awash")!.buildUrl("A/B?#")).toMatch(new RegExp(`/-${enc}$`));
    expect(getParser("mpesa")!.buildUrl("A&b=1")).toContain("trxNo=A%26b%3D1");
    expect(getParser("dashen")!.buildUrl("A/B")).toMatch(/receipt\/A%2FB$/);
  });

  it("keeps genuine references working", async () => {
    const fetchMock = vi.fn(async () => new Response(BOA_OK, { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await v.verify({ bank: "boa", reference: "FT26167ABCDE", accountNumber: "1000 0543 21" });
    expect(r.ok && r.value.verified).toBe(true);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(
      "https://cs.bankofabyssinia.com/api/onlineSlip/getDetails/?id=FT26167ABCDE54321"
    );
  });
});

describe("TLS verification", () => {
  it("the key pin is the only place TLS reports instead of rejecting, and only for its two hosts", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/lib/http/cert-pin.ts", "utf8");
    expect(src.match(/rejectUnauthorized\s*:\s*false/g)).toHaveLength(1);
    const { EXPIRED_CERT_PINS } = await import("@/lib/http/cert-pin");
    expect(Object.keys(EXPIRED_CERT_PINS).sort()).toEqual(["invoice.rammisbank.et", "receipt.hijradigital.com"]);
    const fetchSrc = readFileSync("src/lib/http/safe-fetch.ts", "utf8");
    expect(fetchSrc).toMatch(/isPinnedHost\(u\.hostname\.toLowerCase\(\)\)/);
  });

  it("has no rejectUnauthorized: false left in the bank fetch code", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const path = await import("node:path");
    const dirs = ["src/lib/parsers", "src/lib/http", "src/app/api/health"];
    for (const dir of dirs) {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith(".ts")) continue;
        const src = readFileSync(path.join(dir, f), "utf8");
        // The one exception: the temporary key pin, whose connector decides
        // every connection itself (tests/security/cert-pin.test.ts).
        if (dir === "src/lib/http" && f === "cert-pin.ts") continue;
        expect(src, `${dir}/${f}`).not.toMatch(/rejectUnauthorized\s*:\s*false/);
      }
    }
  });
});

describe("describeFetchError: TLS certificate failures", () => {
  const tls = (code: string) => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(code), { code }) });

  it("names an expired or unverifiable bank certificate with a fixed message, never the raw error", async () => {
    const { describeFetchError, isCertificateError, CERT_EXPIRED_MESSAGE, CERT_INVALID_MESSAGE } = await import("@/lib/http/safe-fetch");
    expect(describeFetchError(tls("CERT_HAS_EXPIRED"))).toBe(CERT_EXPIRED_MESSAGE);
    expect(describeFetchError(tls("UNABLE_TO_VERIFY_LEAF_SIGNATURE"))).toBe(CERT_INVALID_MESSAGE);
    expect(describeFetchError(tls("ERR_TLS_CERT_ALTNAME_INVALID"))).toBe(CERT_INVALID_MESSAGE);
    expect(isCertificateError(tls("CERT_HAS_EXPIRED"))).toBe(true);
    // Anything else stays the generic, non-leaky message.
    expect(describeFetchError(tls("ECONNREFUSED"))).toBe("Could not connect to the bank.");
    expect(isCertificateError(tls("ECONNREFUSED"))).toBe(false);
    expect(describeFetchError(new Error("x"))).toBe("Could not connect to the bank.");
  });

  it("classifies every other certificate-verification code as a certificate failure (no retry), but not connection errors", async () => {
    const { describeFetchError, isCertificateError, CERT_INVALID_MESSAGE } = await import("@/lib/http/safe-fetch");
    for (const code of [
      "CERT_SIGNATURE_FAILURE",
      "INVALID_PURPOSE",
      "PATH_LENGTH_EXCEEDED",
      "CERT_REVOKED",
      "CERT_UNTRUSTED",
      "CERT_REJECTED",
      "INVALID_CA",
      "CERT_CHAIN_TOO_LONG",
      "UNABLE_TO_DECRYPT_CERT_SIGNATURE",
      "HOSTNAME_MISMATCH",
    ]) {
      expect(isCertificateError(tls(code)), code).toBe(true);
      expect(describeFetchError(tls(code)), code).toBe(CERT_INVALID_MESSAGE);
    }
    for (const code of ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "UND_ERR_SOCKET", "OUT_OF_MEM"]) {
      expect(isCertificateError(tls(code)), code).toBe(false);
    }
  });
});

describe("pinned dispatcher stops at PIN_END", () => {
  it("routes a pinned host through the pin agent only before PIN_END, per request", async () => {
    const { pinnedDispatcherFor } = await import("@/lib/http/safe-fetch");
    const { PIN_END } = await import("@/lib/http/cert-pin");
    const before = PIN_END.getTime() - 1;
    expect(pinnedDispatcherFor("https://receipt.hijradigital.com/pdf?refNo=123", before).dispatcher).toBeDefined();
    // At and after the cutoff no request goes through the pinned agent, not
    // even one that would reuse a connection the agent accepted earlier.
    expect(pinnedDispatcherFor("https://receipt.hijradigital.com/pdf?refNo=123", PIN_END.getTime())).toEqual({});
    expect(pinnedDispatcherFor("https://invoice.rammisbank.et/pdf?refNo=123", PIN_END.getTime() + 86_400_000)).toEqual({});
    // Other hosts never use it.
    expect(pinnedDispatcherFor("https://example.com/", before)).toEqual({});
    expect(pinnedDispatcherFor("https://receipt.hijradigital.com:8443/", before)).toEqual({});
  });

  it("closes the pinned agent at the cutoff, so a later request gets a fresh one", async () => {
    const { pinnedDispatcherFor } = await import("@/lib/http/safe-fetch");
    const { PIN_END } = await import("@/lib/http/cert-pin");
    const before = PIN_END.getTime() - 1;
    const first = pinnedDispatcherFor("https://receipt.hijradigital.com/", before).dispatcher as { closed?: boolean; destroyed?: boolean };
    expect(pinnedDispatcherFor("https://receipt.hijradigital.com/", before).dispatcher).toBe(first);
    pinnedDispatcherFor("https://receipt.hijradigital.com/", PIN_END.getTime());
    await new Promise((r) => setTimeout(r, 0));
    expect(first.destroyed).toBe(true);
    expect(pinnedDispatcherFor("https://receipt.hijradigital.com/", before).dispatcher).not.toBe(first);
  });
});

describe("isTimeoutError reads the cause chain (CodeRabbit #87)", () => {
  const wrapped = (code: string) => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("Connect Timeout Error"), { code }) });

  it("a connect timeout wrapped in `fetch failed` is a timeout, for the message and the traffic counters", async () => {
    const { describeFetchError, isTimeoutError } = await import("@/lib/http/safe-fetch");
    expect(isTimeoutError(wrapped("UND_ERR_CONNECT_TIMEOUT"))).toBe(true);
    expect(isTimeoutError(wrapped("UND_ERR_HEADERS_TIMEOUT"))).toBe(true);
    expect(describeFetchError(wrapped("UND_ERR_CONNECT_TIMEOUT"))).toBe("The bank did not answer in time.");
    expect(isTimeoutError(Object.assign(new DOMException("aborted", "TimeoutError")))).toBe(true);
    // A refused connection is not a timeout.
    expect(isTimeoutError(Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) }))).toBe(false);
  });

  it("a parser classifies it as a timeout on the ENDPOINT_ERROR", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(wrapped("UND_ERR_CONNECT_TIMEOUT"));
    const { trafficOutcome } = await import("@/lib/status/traffic");
    const r = await getParser("awash")!.fetchReceipt("FT26001ABCDE");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toMatchObject({ kind: "ENDPOINT_ERROR", cause: "timeout" });
      expect(trafficOutcome(r as never)).toBe("timeout");
    }
  });
});
