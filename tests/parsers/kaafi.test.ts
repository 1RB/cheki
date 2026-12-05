/**
 * KAAFI Microfinance: eBirr receipt links under the kaafimf tenant, eBirr's
 * bilingual receipt page, wallet masking, and the verify / health paths.
 * Every value is synthetic (tests/fixtures/kaafi/receipt.ts).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { detectBankFromUrl } from "@/lib/adapters/url-detector";
import { KaafiParser, isBilingualEbirrReceipt, parseEbirrBilingual } from "@/lib/parsers/kaafi";
import { EBirrParser } from "@/lib/parsers/ebirr";
import { getParser } from "@/lib/parsers/registry";
import { Verifier } from "@/lib";
import { isAllowedUrl } from "@/lib/security/hosts";
import { buildProbeTargets, matchExpectation } from "@/lib/health";
import { getBank } from "@/lib/manifest/loader";
import "@/lib/parsers";
import {
  SYNTH_KAAFI_LINK,
  SYNTH_KAAFI_NOT_FOUND,
  SYNTH_KAAFI_RECEIPT_NO,
  SYNTH_KAAFI_RECEIVER_WALLET,
  SYNTH_KAAFI_SENDER_WALLET,
  SYNTH_KAAFI_TOKEN,
  kaafiPage,
} from "../fixtures/kaafi/receipt";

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

describe("KAAFI links", () => {
  it("a kaafimf link is KAAFI, rebuilt on the fixed host", () => {
    expect(detectBankFromUrl(SYNTH_KAAFI_LINK)).toEqual({ bank: "kaafi", reference: `kaafimf/${SYNTH_KAAFI_TOKEN}` });
    const p = new KaafiParser();
    expect(p.buildUrl(`kaafimf/${SYNTH_KAAFI_TOKEN}`)).toBe(SYNTH_KAAFI_LINK);
    expect(p.buildUrl(SYNTH_KAAFI_TOKEN)).toBe(SYNTH_KAAFI_LINK);
    expect(isAllowedUrl(SYNTH_KAAFI_LINK)).toBe(true);
  });

  it("refuses another tenant's token", () => {
    expect(() => new KaafiParser().buildUrl(`nib/${SYNTH_KAAFI_TOKEN}`)).toThrow();
    expect(new KaafiParser().normalizeReference(`coopay/${SYNTH_KAAFI_TOKEN}`).ok).toBe(false);
  });

  it("is live (beta) and an opaque-token parser", () => {
    expect(getBank("kaafi")).toMatchObject({ status: "live", beta: true, parser: "kaafi" });
    expect(getParser("kaafi")!.referenceIsOpaqueToken).toBe(true);
  });
});

describe("eBirr bilingual receipt page", () => {
  it("reads the page cell by cell and masks both wallets, also inside the reason", () => {
    const html = kaafiPage();
    expect(isBilingualEbirrReceipt(html)).toBe(true);
    const r = new KaafiParser().parse(html, "text/html");
    expect(r).toMatchObject({
      verified: true,
      senderName: "TEST SENDER KAAFI",
      receiverName: "TEST RECEIVER KAAFI",
      amount: 500,
      currency: "ETB",
      date: "2026-05-07 13:09:25 +0300 EAT",
      reference: SYNTH_KAAFI_RECEIPT_NO,
      transactionStatus: "Completed",
      totalPaid: 500,
      paymentChannel: "Mobile App",
      bankAccountName: "KAAFI Microfinance",
    });
    const out = JSON.stringify(r);
    expect(out).not.toContain(SYNTH_KAAFI_SENDER_WALLET);
    expect(out).not.toContain(SYNTH_KAAFI_RECEIVER_WALLET);
    expect(r.senderAccount).toMatch(/\*/);
    expect(r.reason).toMatch(/\*/);
  });

  it("the shared eBirr parser hands the bilingual layout over", () => {
    const r = new EBirrParser().parse(kaafiPage(), "text/html");
    expect(r.verified).toBe(true);
    expect(r.amount).toBe(500);
  });

  it("KAAFI's parser requires KAAFI's issuer; the Not Found Page and a zero amount fail", () => {
    expect(new KaafiParser().parse(kaafiPage({ issuer: "Some Other Institution" }), "text/html").verified).toBe(false);
    expect(new KaafiParser().parse(SYNTH_KAAFI_NOT_FOUND, "text/html").verified).toBe(false);
    expect(new KaafiParser().parse(kaafiPage({ amount: "ETB 0" }), "text/html").verified).toBe(false);
    expect(parseEbirrBilingual("").verified).toBe(false);
  });
});

describe("Verifier: KAAFI", () => {
  it("a link verifies on the fixed host under the kaafimf tenant", async () => {
    const calls = stubHtml(kaafiPage());
    const r = await new Verifier().verify({ bank: "", reference: SYNTH_KAAFI_LINK });
    expect(r.ok && r.value.verified).toBe(true);
    expect(calls).toEqual([SYNTH_KAAFI_LINK]);
  });

  it("the Not Found Page is not verified", async () => {
    stubHtml(SYNTH_KAAFI_NOT_FOUND);
    const r = await new Verifier().verify({ bank: "kaafi", reference: `kaafimf/${SYNTH_KAAFI_TOKEN}` });
    expect(r.ok && r.value.verified).toBe(false);
  });
});

describe("health probe: KAAFI", () => {
  it("probes the kaafimf tenant and expects the Not Found Page", () => {
    const t = buildProbeTargets({ checkGeoRestricted: false }).find((x) => x.id === "kaafi")!;
    expect(t.url).toBe("https://receipt.ebirr.com/kaafimf/chekiprobe000000");
    expect(matchExpectation({ status: 200, contentType: "text/html", body: SYNTH_KAAFI_NOT_FOUND }, t.probe!.expect)).toEqual([]);
    expect(matchExpectation({ status: 200, contentType: "text/html", body: kaafiPage() }, t.probe!.expect)).not.toEqual([]);
  });
});
