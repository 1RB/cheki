/**
 * Abay Bank: share links on abaymobile.com.et, the 27-character token, the
 * Transaction Details page and its reference check, and the verify / health
 * paths. Every value is synthetic (tests/fixtures/abay/receipt.ts).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { detectBankFromUrl } from "@/lib/adapters/url-detector";
import { AbayParser, checkAbayToken, abayFields } from "@/lib/parsers/abay";
import { getParser } from "@/lib/parsers/registry";
import { Verifier } from "@/lib";
import { isAllowedUrl } from "@/lib/security/hosts";
import { buildProbeTargets, matchExpectation } from "@/lib/health";
import { getBank } from "@/lib/manifest/loader";
import "@/lib/parsers";
import { SYNTH_ABAY_LINK, SYNTH_ABAY_NOT_FOUND, SYNTH_ABAY_REFERENCE, SYNTH_ABAY_TOKEN, abayPage } from "../fixtures/abay/receipt";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubHtml(body: string, status = 200) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(String(url));
      return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });
    })
  );
  return calls;
}

describe("Abay share links", () => {
  it("reads the token from /info/ and its sibling links", () => {
    for (const path of ["info", "download-pdf", "download-png", "vat"]) {
      expect(detectBankFromUrl(`https://abaymobile.com.et/${path}/${SYNTH_ABAY_TOKEN}`)).toEqual({ bank: "abay", reference: SYNTH_ABAY_TOKEN });
    }
    expect(detectBankFromUrl(`https://abaymobile.com.et/info/${SYNTH_ABAY_TOKEN.toLowerCase()}`)?.reference).toBe(SYNTH_ABAY_TOKEN);
  });

  it("refuses the bare reference, other paths and look-alike hosts", () => {
    expect(detectBankFromUrl(`https://abaymobile.com.et/info/${SYNTH_ABAY_REFERENCE}`)).toBeNull();
    expect(detectBankFromUrl(`https://abaymobile.com.et/other/${SYNTH_ABAY_TOKEN}`)).toBeNull();
    expect(detectBankFromUrl(`https://abaymobile.com.et.evil.example/info/${SYNTH_ABAY_TOKEN}`)?.bank).not.toBe("abay");
  });

  it("validates the token and builds the URL on the fixed host", () => {
    expect(checkAbayToken(` ${SYNTH_ABAY_TOKEN.toLowerCase()} `)).toEqual({ ok: true, value: SYNTH_ABAY_TOKEN });
    for (const bad of [SYNTH_ABAY_REFERENCE, `${SYNTH_ABAY_REFERENCE}0000000012A`, `${SYNTH_ABAY_TOKEN}0`, "../x"]) {
      expect(checkAbayToken(bad).ok, bad).toBe(false);
    }
    const url = new AbayParser().buildUrl(SYNTH_ABAY_TOKEN);
    expect(url).toBe(SYNTH_ABAY_LINK);
    expect(isAllowedUrl(url)).toBe(true);
  });

  it("is live (beta) and an opaque-token parser", () => {
    expect(getBank("abay")).toMatchObject({ status: "live", beta: true, parser: "abay" });
    expect(getParser("abay")!.referenceIsOpaqueToken).toBe(true);
  });
});

describe("AbayParser.parseInfo", () => {
  it("reads the Transaction Details table", () => {
    const { parsed, miss } = AbayParser.parseInfo(abayPage(), SYNTH_ABAY_TOKEN);
    expect(miss).toBeUndefined();
    expect(parsed).toMatchObject({
      verified: true,
      senderName: "TEST PAYER ABAY",
      senderAccount: "10***********123",
      receiverName: "TEST RECEIVER ABAY",
      receiverAccount: "20***********456",
      amount: 500,
      currency: "ETB",
      date: "15/06/2025",
      reference: SYNTH_ABAY_REFERENCE,
      reason: "test & payment",
      transactionType: "Mobile Banking Account Transfer",
      serviceFee: 2,
      serviceFeeVat: 0.3,
    });
  });

  it("ignores table-like text in scripts", () => {
    expect(abayFields(abayPage()).amount).toBe("ETB 500");
  });

  it("requires the Reference No to be the token's first 16 characters and the page links to carry the token", () => {
    expect(AbayParser.parseInfo(abayPage({ reference: "000FTRM259999999" }), SYNTH_ABAY_TOKEN).miss).toBe("reference");
    expect(AbayParser.parseInfo(abayPage({ linkToken: `${SYNTH_ABAY_REFERENCE}99999999999` }), SYNTH_ABAY_TOKEN).miss).toBe("reference");
  });

  it("an unreadable page or a zero amount is not verified", () => {
    expect(AbayParser.parseInfo(SYNTH_ABAY_NOT_FOUND, SYNTH_ABAY_TOKEN)).toEqual({ parsed: { verified: false }, miss: "unreadable" });
    expect(AbayParser.parseInfo(abayPage({ amount: "ETB 0" }), SYNTH_ABAY_TOKEN).parsed.verified).toBe(false);
  });
});

describe("Verifier: Abay", () => {
  it("a share link verifies", async () => {
    const calls = stubHtml(abayPage());
    const r = await new Verifier().verify({ bank: "", reference: SYNTH_ABAY_LINK });
    expect(r.ok && r.value.verified).toBe(true);
    expect(calls).toEqual([SYNTH_ABAY_LINK]);
  });

  it("a page for another reference is refused", async () => {
    stubHtml(abayPage({ reference: "000FTRM259999999" }));
    const r = await new Verifier().verify({ bank: "abay", reference: SYNTH_ABAY_TOKEN });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect("code" in r.error && r.error.code).toBe("gate:reference");
  });

  it("an unknown token (404) is not found, and the bare reference never reaches the bank", async () => {
    stubHtml(SYNTH_ABAY_NOT_FOUND, 404);
    const r = await new Verifier().verify({ bank: "abay", reference: SYNTH_ABAY_TOKEN });
    expect(r.ok).toBe(false);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r2 = await new Verifier().verify({ bank: "abay", reference: SYNTH_ABAY_REFERENCE });
    expect(r2.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("health probe: Abay", () => {
  it("probes a 27-character token and expects Abay's 404 page", () => {
    const t = buildProbeTargets({ checkGeoRestricted: false }).find((x) => x.id === "abay")!;
    expect(t.skip).toBeUndefined();
    expect(t.url).toBe("https://abaymobile.com.et/info/000CHEK00000000000000000000");
    expect(matchExpectation({ status: 404, contentType: "text/html", body: SYNTH_ABAY_NOT_FOUND }, t.probe!.expect)).toEqual([]);
    expect(matchExpectation({ status: 200, contentType: "text/html", body: abayPage() }, t.probe!.expect)).not.toEqual([]);
  });
});
