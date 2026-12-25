/**
 * Amhara Bank: the FT reference, the receipt link on both hosts, the receipt
 * QR (JSON), the JSON record (direction-specific party fields, masking), the
 * HTTP 500 "not found" envelope, and that a bare FT reference is still CBE's.
 * All data is synthetic (tests/fixtures/amhara/records.ts).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { detectBankFromUrl } from "@/lib/adapters/url-detector";
import { AMHARA_UNCONFIRMED, AmharaParser, amharaDate, checkAmharaReference, maskAmharaAccount } from "@/lib/parsers/amhara";
import { parseAmharaQr } from "@/lib/qr/amhara";
import { readQrPayload } from "@/lib/qr/chain";
import { getParser } from "@/lib/parsers/registry";
import { Verifier } from "@/lib";
import { isAllowedUrl } from "@/lib/security/hosts";
import { buildProbeTargets } from "@/lib/health";
import { detectInput, referenceCandidates } from "@/lib/verify/detect";
import { getBank } from "@/lib/manifest/loader";
import { selectFormat } from "@/lib/manifest/formats";
import { canonicalReference } from "@/lib/reference-case";
import { parseQrReference } from "@/lib/server-ocr";
import "@/lib/parsers";
import {
  SYNTH_AMHARA_API_OUT,
  SYNTH_AMHARA_INCOMING,
  SYNTH_AMHARA_INVALID,
  SYNTH_AMHARA_NOT_FOUND,
  SYNTH_AMHARA_OUTGOING,
  SYNTH_AMHARA_PAGE_OUT,
  SYNTH_AMHARA_QR,
  SYNTH_AMHARA_REF_IN,
  SYNTH_AMHARA_REF_OUT,
  json,
} from "../fixtures/amhara/records";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** fetch stub answering every request with `body` and `status`, recording URL and method. */
function stubFetch(body: string, status = 200) {
  const calls: { url: string; method: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      calls.push({ url, method: (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase() });
      return new Response(body, { status, headers: { "content-type": "application/json; charset=utf-8" } });
    })
  );
  return calls;
}

describe("Amhara FT reference", () => {
  it("accepts FT + 5 digits + 5 letters and digits, uppercased and compacted", () => {
    expect(checkAmharaReference(SYNTH_AMHARA_REF_OUT)).toEqual({ ok: true, value: SYNTH_AMHARA_REF_OUT });
    expect(checkAmharaReference(" ft26001sampl ")).toEqual({ ok: true, value: SYNTH_AMHARA_REF_OUT });
    expect(checkAmharaReference("FT26 001-SAMPL")).toEqual({ ok: true, value: SYNTH_AMHARA_REF_OUT });
  });

  it("rejects every other shape before a request", () => {
    for (const bad of ["FT26SAMPLE01", "FT2600SAMPL", "FT26001SAMPLE", "BN26337AB1CD0000", "FT26001SAMP/", "../FT26001SAMPL", ""]) {
      expect(checkAmharaReference(bad).ok, bad).toBe(false);
    }
    expect(() => getParser("amhara")!.buildUrl("FT26SAMPLE01")).toThrow();
  });

  it("builds only the GET data URL on the allowlisted host", () => {
    const url = getParser("amhara")!.buildUrl(SYNTH_AMHARA_REF_OUT);
    expect(url).toBe(SYNTH_AMHARA_API_OUT);
    expect(isAllowedUrl(url)).toBe(true);
    expect(url).not.toMatch(/createTransaction/i);
  });

  it("is uppercased like the other capital-letter banks", () => {
    expect(canonicalReference("amhara", "ft26001sampl")).toBe(SYNTH_AMHARA_REF_OUT);
  });
});

describe("Amhara receipt links", () => {
  it("reads ?trx= on both hosts", () => {
    expect(detectBankFromUrl(SYNTH_AMHARA_PAGE_OUT)).toEqual({ bank: "amhara", reference: SYNTH_AMHARA_REF_OUT });
    expect(detectBankFromUrl(`https://transaction.amharabank.com.et/?trx=${SYNTH_AMHARA_REF_OUT}`)).toEqual({ bank: "amhara", reference: SYNTH_AMHARA_REF_OUT });
    expect(detectBankFromUrl(`https://receipt.amharabank.com.et?trx=${SYNTH_AMHARA_REF_OUT.toLowerCase()}`)).toEqual({ bank: "amhara", reference: SYNTH_AMHARA_REF_OUT });
  });

  it("ignores other paths, other hosts and malformed references", () => {
    expect(detectBankFromUrl(`https://receipt.amharabank.com.et/createTransaction?trx=${SYNTH_AMHARA_REF_OUT}`)).toBeNull();
    expect(detectBankFromUrl(`https://evil.amharabank.com.et/?trx=${SYNTH_AMHARA_REF_OUT}`)).toBeNull();
    expect(detectBankFromUrl("https://receipt.amharabank.com.et/?trx=FT26SAMPLE01")).toBeNull();
    expect(detectBankFromUrl("https://receipt.amharabank.com.et/receipt/SAMPLE")).toBeNull();
  });

  it("a link is detected as Amhara in the input", () => {
    const d = detectInput(SYNTH_AMHARA_PAGE_OUT);
    expect(d.kind).toBe("url");
    expect(d.bank?.code).toBe("amhara");
    expect(d.urlReference).toBe(SYNTH_AMHARA_REF_OUT);
    expect(d.beta).toBe(true);
    expect(d.needsAccount).toBe(false);
  });
});

describe("Amhara receipt QR", () => {
  it("reads only transactionId", () => {
    expect(parseAmharaQr(SYNTH_AMHARA_QR)).toEqual({ ok: true, reference: SYNTH_AMHARA_REF_OUT });
    expect(parseAmharaQr(JSON.stringify({ transactionId: SYNTH_AMHARA_REF_OUT }))).toEqual({ ok: true, reference: SYNTH_AMHARA_REF_OUT });
    expect(readQrPayload(SYNTH_AMHARA_QR)).toEqual({ format: "amhara", reference: SYNTH_AMHARA_REF_OUT });
    expect(parseQrReference(SYNTH_AMHARA_QR)).toEqual({ bank: "amhara", reference: SYNTH_AMHARA_REF_OUT });
  });

  it("rejects anything that is not exactly that JSON shape", () => {
    for (const bad of [
      "",
      "not json",
      "[]",
      JSON.stringify({ creditAccountNo: "1000000000002" }),
      JSON.stringify({ transactionId: "FT26SAMPLE01" }),
      JSON.stringify({ transactionId: SYNTH_AMHARA_REF_OUT, url: "https://evil.example" }),
      JSON.stringify({ transactionId: 12 }),
      `{"transactionId":"${SYNTH_AMHARA_REF_OUT}"${" ".repeat(600)}}`,
    ]) {
      expect(parseAmharaQr(bad).ok, bad.slice(0, 40)).toBe(false);
    }
  });

  it("a scanned QR is detected as Amhara with its FT reference", () => {
    const d = detectInput(SYNTH_AMHARA_QR);
    expect(d.kind).toBe("amharaQr");
    expect(d.bank?.code).toBe("amhara");
    expect(d.value).toBe(SYNTH_AMHARA_REF_OUT);
  });
});

describe("a bare FT reference is still CBE's", () => {
  it("auto-detection is unchanged: CBE only, legacy FT format, account asked for", () => {
    for (const ref of [SYNTH_AMHARA_REF_OUT, "FT26SAMPLE01"]) {
      const d = detectInput(ref);
      expect(d.bank?.code, ref).toBe("cbe");
      expect(d.format?.id, ref).toBe("cbe-ft-pdf");
      expect(d.needsAccount, ref).toBe(true);
      expect(d.candidates.map((b) => b.code), ref).not.toContain("amhara");
      expect(referenceCandidates(ref).map((b) => b.code), ref).toContain("cbe");
      expect(referenceCandidates(ref).map((b) => b.code), ref).not.toContain("amhara");
    }
    // Amhara declares no bank-level pattern, so it can never win auto-detection.
    expect(getBank("amhara")?.refPattern).toBeUndefined();
  });

  it("choosing Amhara routes the same reference to Amhara's format, with no account", () => {
    const d = detectInput(SYNTH_AMHARA_REF_OUT, { overrideBank: "amhara" });
    expect(d.bank?.code).toBe("amhara");
    expect(d.format?.id).toBe("amhara-transaction-json");
    expect(d.needsAccount).toBe(false);
    const sel = selectFormat(getBank("amhara"), { reference: SYNTH_AMHARA_REF_OUT });
    expect(sel.ok && sel.format?.id).toBe("amhara-transaction-json");
  });
});

describe("AmharaParser.parseRecord", () => {
  it("outgoing: payer is the debited holder, payee is receiverName / reveiverAccount", () => {
    const { parsed, miss } = AmharaParser.parseRecord(json(SYNTH_AMHARA_OUTGOING), SYNTH_AMHARA_REF_OUT);
    expect(miss).toBeUndefined();
    expect(parsed).toMatchObject({
      verified: true,
      senderName: "TEST PAYER ONE",
      senderAccount: "1********0001",
      receiverName: "TEST RECEIVER TWO",
      receiverAccount: "1********0002",
      amount: 1250,
      currency: "ETB",
      date: "2026-01-01 14:30",
      reference: SYNTH_AMHARA_REF_OUT,
      transactionType: "IPS Outgoing Txn",
      serviceFee: 30,
      serviceFeeVat: 4.5,
      totalPaid: 1286,
    });
  });

  it("incoming: payer is sendorName / sendorAccount, payee is the credited holder", () => {
    const { parsed } = AmharaParser.parseRecord(json(SYNTH_AMHARA_INCOMING), SYNTH_AMHARA_REF_IN);
    expect(parsed).toMatchObject({
      verified: true,
      senderName: "TEST SENDER FOUR",
      senderAccount: "1********0003",
      receiverName: "TEST RECEIVER THREE",
      receiverAccount: "1********0004",
      amount: 800,
      date: "2026-01-02 09:15",
      transactionType: "IPS Incoming Txn",
    });
    expect(parsed.totalPaid).toBeUndefined();
  });

  it("never shows the settlement side or a full account, and keeps names and accounts out of raw", () => {
    for (const [rec, ref] of [[SYNTH_AMHARA_OUTGOING, SYNTH_AMHARA_REF_OUT], [SYNTH_AMHARA_INCOMING, SYNTH_AMHARA_REF_IN]] as const) {
      const { parsed } = AmharaParser.parseRecord(json(rec), ref);
      const out = JSON.stringify(parsed);
      expect(out).not.toMatch(/A2A Transfer/);
      expect(out).not.toMatch(/\d{13}/);
      expect(out).not.toMatch(/ETB0000000000/);
      expect(parsed.raw).not.toMatch(/TEST (PAYER|RECEIVER|SENDER)/);
      expect(parsed.raw).not.toMatch(/TEST CITY|TEST BRANCH/);
    }
    expect(maskAmharaAccount("ETB0000000000001")).toBeUndefined();
    expect(maskAmharaAccount("1000000000002")).toBe("1********0002");
  });

  it("falls back to the debitor/creditor names when the IPS fields are absent", () => {
    const rec = { status: true, data: { ...SYNTH_AMHARA_OUTGOING.data, receiverName: undefined, reveiverAccount: undefined, creditorName: "TEST LOCAL PAYEE", creditAccountId: "1000000000009", transactionDesc: "Funds Transfer" } };
    const { parsed } = AmharaParser.parseRecord(json(rec), SYNTH_AMHARA_REF_OUT);
    expect(parsed).toMatchObject({ verified: true, receiverName: "TEST LOCAL PAYEE", receiverAccount: "1********0009" });
  });

  it("requires the record's reference to equal the one asked for", () => {
    const { parsed, miss } = AmharaParser.parseRecord(json(SYNTH_AMHARA_OUTGOING), SYNTH_AMHARA_REF_IN);
    expect(parsed.verified).toBe(false);
    expect(miss).toBe("reference");
    const noRef = { status: true, data: { ...SYNTH_AMHARA_OUTGOING.data, transactionReference: undefined } };
    expect(AmharaParser.parseRecord(json(noRef), SYNTH_AMHARA_REF_OUT).miss).toBe("reference");
  });

  it("confirms only status MAT", () => {
    const rec = { status: true, data: { ...SYNTH_AMHARA_OUTGOING.data, status: "REVE" } };
    const r = AmharaParser.parseRecord(json(rec), SYNTH_AMHARA_REF_OUT);
    expect(r.parsed.verified).toBe(false);
    expect(r.miss).toBe("status");
    expect(r.detail).toBe("REVE");
  });

  it("reads the error envelope as not found and anything else as unreadable", () => {
    expect(AmharaParser.parseRecord(json(SYNTH_AMHARA_NOT_FOUND)).miss).toBe("unconfirmed");
    expect(AmharaParser.parseRecord("<html>").miss).toBe("unreadable");
    expect(AmharaParser.parseRecord(json({ status: true, data: null })).miss).toBe("unreadable");
    const noAmount = { status: true, data: { ...SYNTH_AMHARA_OUTGOING.data, amount: "0.00" } };
    expect(AmharaParser.parseRecord(json(noAmount), SYNTH_AMHARA_REF_OUT).parsed.verified).toBe(false);
  });

  it("dates: dateTime (YYMMDDHHMM) first, bookingDate as a fallback, nothing invented", () => {
    expect(amharaDate("2609060908", "20260907")).toBe("2026-09-06 09:08");
    expect(amharaDate("2613060908", "20260907")).toBe("2026-09-07");
    expect(amharaDate(undefined, "20260230")).toBeUndefined();
    expect(amharaDate("x", "y")).toBeUndefined();
  });
});

describe("Verifier: Amhara", () => {
  it("a link verifies with one GET to the data host; sourceUrl is the receipt page", async () => {
    const calls = stubFetch(json(SYNTH_AMHARA_OUTGOING));
    const r = await new Verifier().verify({ bank: "", reference: SYNTH_AMHARA_PAGE_OUT });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(calls).toEqual([{ url: SYNTH_AMHARA_API_OUT, method: "GET" }]);
    expect(r.value).toMatchObject({ verified: true, bankCode: "amhara", reference: SYNTH_AMHARA_REF_OUT, sourceUrl: SYNTH_AMHARA_PAGE_OUT, amount: 1250 });
    expect("raw" in r.value).toBe(false);
  });

  it("a typed FT reference verifies when Amhara is named", async () => {
    stubFetch(json(SYNTH_AMHARA_OUTGOING));
    const r = await new Verifier().verify({ bank: "amhara", reference: "ft26001sampl" });
    expect(r.ok && r.value.verified).toBe(true);
  });

  it("the receipt QR verifies as qrData and as a pasted reference", async () => {
    stubFetch(json(SYNTH_AMHARA_OUTGOING));
    const a = await new Verifier().verify({ bank: "", qrData: SYNTH_AMHARA_QR });
    expect(a.ok && a.value.verified).toBe(true);
    const b = await new Verifier().verify({ bank: "cbe", qrData: SYNTH_AMHARA_QR });
    expect(b.ok).toBe(false);
    if (!b.ok) expect("message" in b.error && b.error.message).toMatch(/Amhara Bank receipt/);
  });

  it("HTTP 400 'Unable to verify transaction.' is not confirmed: Amhara's service failing is not a fake receipt", async () => {
    const calls = stubFetch(json({ status: false, message: "Unable to verify transaction." }), 400);
    const r = await new Verifier().verify({ bank: "amhara", reference: SYNTH_AMHARA_REF_OUT });
    expect(r).toMatchObject({ ok: false, error: { kind: "EXTRACTION_ERROR", code: "unconfirmed", message: AMHARA_UNCONFIRMED } });
    expect(calls.length).toBe(1);
  });

  it("HTTP 500 with Amhara's envelope is not confirmed, after one request", async () => {
    const calls = stubFetch(json(SYNTH_AMHARA_NOT_FOUND), 500);
    const r = await new Verifier().verify({ bank: "amhara", reference: SYNTH_AMHARA_REF_OUT });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.kind).toBe("EXTRACTION_ERROR");
    expect("code" in r.error && r.error.code).toBe("unconfirmed");
    expect(calls.length).toBe(1);
  });

  it("HTTP 400 'Invalid input.' is not found", async () => {
    stubFetch(json(SYNTH_AMHARA_INVALID), 400);
    const r = await new Verifier().verify({ bank: "amhara", reference: SYNTH_AMHARA_REF_OUT });
    expect(!r.ok && "code" in r.error && r.error.code).toBe("notFound");
  });

  it("a 5xx without the envelope stays an endpoint error and is retried once", async () => {
    const calls = stubFetch("<html>Bad Gateway</html>", 502);
    const r = await new Verifier().verify({ bank: "amhara", reference: SYNTH_AMHARA_REF_OUT });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe("ENDPOINT_ERROR");
    expect(calls.length).toBe(2);
  });

  it("a record for another reference is a mismatch, never verified", async () => {
    stubFetch(json(SYNTH_AMHARA_INCOMING));
    const r = await new Verifier().verify({ bank: "amhara", reference: SYNTH_AMHARA_REF_OUT });
    expect(!r.ok && "code" in r.error && r.error.code).toBe("gate:reference");
  });

  it("a malformed reference is rejected before any request", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r = await new Verifier().verify({ bank: "amhara", reference: "FT26SAMPLE01" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe("REF_ERROR");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("Amhara health probe", () => {
  it("probes a well-formed fake reference and expects the 500 envelope", () => {
    const t = buildProbeTargets({ checkGeoRestricted: false }).find((x) => x.id === "amhara");
    expect(t?.url).toBe("https://transaction.amharabank.com.et/FT00000CHEKI");
    expect(t?.probe?.expect).toMatchObject({ status: 500 });
  });
});
