/**
 * Hijra Bank and Rammis Bank: the receipt-QR link (/pdf?refNo=), the numeric
 * refNo, the shared "Transaction Receipt" PDF read by position, TNX-REF
 * matching, account masking, and the verify / health paths around them.
 * Every value is synthetic; the PDFs are built in the test
 * (tests/fixtures/pdf-receipts/build-pdf.ts).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { detectBankFromUrl } from "@/lib/adapters/url-detector";
import { HijraParser, checkRefNo, maskPdfAccount, pdfFields, parseTransactionReceipt, readTransactionReceipt, extractPdfLines } from "@/lib/parsers/hijra";
import { verificationGate } from "@/lib/core/gate";
import { RammisParser } from "@/lib/parsers/rammis";
import { getParser } from "@/lib/parsers/registry";
import { Verifier } from "@/lib";
import { isAllowedUrl } from "@/lib/security/hosts";
import { buildProbeTargets, matchExpectation } from "@/lib/health";
import { getBank } from "@/lib/manifest/loader";
import { canonicalReference } from "@/lib/reference-case";
import { CERT_EXPIRED_MESSAGE } from "@/lib/http/safe-fetch";
import { receiptPdf } from "../fixtures/pdf-receipts/build-pdf";
import "@/lib/parsers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const COMPANY: [string, string, string, string][] = [
  ["Country:", "Ethiopia", "Address:", "Test Street 1"],
  ["City:", "Addis Ababa", "Email:", "info@example.com"],
  ["Postal code:", "1000", "Tel:", "+251000000000"],
  ["SWIFT code:", "TESTETAA", "Fax:", "+251000000001"],
];

function hijraPdf(overrides: Partial<Record<string, string>> = {}): Buffer {
  const rows: [string, string][] = [
    ["Sender Account:", "*****12345"],
    ["Sender Name:", "TEST SENDER ONE"],
    ["Receiver Account:", "*****67890"],
    ["Receiver Name:", "TEST RECEIVER TWO"],
    ["Amount:", "1500"],
    ["Remark:", "test payment"],
    ["Date:", "2026-01-15"],
    ["vat:", "0.3"],
    ["serviceCharge:", "2.0"],
    ["chargeCurrency:", "ETB"],
    ["vatCurrency:", "ETB"],
    ["serviceType:", "Internal Transfer Payment"],
  ].map(([l, v]) => [l, overrides[l] ?? v] as [string, string]);
  return receiptPdf(["Hijra Bank", "Transaction Receipt", "Company Information"], COMPANY, rows, ["Thank you for banking with us"]);
}

function rammisNewPdf(tnxRef = "123456"): Buffer {
  return receiptPdf(
    ["Rammis Bank", "Transaction Receipt", "Company Information"],
    COMPANY,
    [
      ["Sender Account:", "1000000001234"],
      ["Sender Name:", "TEST SENDER THREE"],
      ["Receiver Account:", "2000000005678"],
      ["Receiver Name:", "TEST RECEIVER FOUR"],
      ["Amount:", "250.0 ETB"],
      ["TNX-REF:", tnxRef],
      ["Remark:", "rent"],
      ["Date:", "2025-12-10 10:20:30 AM"],
      ["Destination Bank:", "TEST"],
      ["External RefNo:", "TESTEXT000000000000000000000"],
      ["Channel:", "Mobile App"],
      ["Total Debit Amount:", "252.0 ETB"],
      ["Service Type:", "Other Bank Transfer Payment"],
    ]
  );
}

function rammisOldPdf(): Buffer {
  return receiptPdf(
    ["Rammis Bank", "Transaction Receipt", "Company Information"],
    COMPANY,
    [
      ["Sender Account:", "*****11111"],
      ["Sender Name:", "TEST SENDER FIVE"],
      ["Receiver Account:", "*****22222"],
      ["Receiver Name:", "TEST RECEIVER SIX"],
      ["Amount:", "75.5"],
      ["Remark:", "lunch"],
      ["Date:", "Tue Jun 17 17:59:39 EAT 2025"],
      ["serviceType:", "Internal Transfer"],
    ]
  );
}

function stubPdf(body: Buffer | string, status = 200, contentType = "application/pdf") {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(String(url));
      return new Response(typeof body === "string" ? body : new Uint8Array(body), { status, headers: { "content-type": contentType } });
    })
  );
  return calls;
}

describe("detectBankFromUrl: Hijra and Rammis receipt QR links", () => {
  it("reads the refNo from the QR link on the fixed host and path", () => {
    expect(detectBankFromUrl("https://receipt.hijradigital.com/pdf?refNo=1234567")).toEqual({ bank: "hijra", reference: "1234567" });
    expect(detectBankFromUrl("https://invoice.rammisbank.et/pdf?refNo=123456")).toEqual({ bank: "rammis", reference: "123456" });
    expect(detectBankFromUrl("https://receipt.hijradigital.com/pdf/?refNo=1234567&x=1")).toEqual({ bank: "hijra", reference: "1234567" });
  });

  it("refuses other paths, non-numeric refNos, ranges and look-alike hosts", () => {
    for (const u of [
      "https://receipt.hijradigital.com/other?refNo=1234567",
      "https://receipt.hijradigital.com/pdf?refNo=12a4567",
      "https://receipt.hijradigital.com/pdf?refNo=1-9",
      "https://receipt.hijradigital.com/pdf?refNo=1234567890123",
      "https://receipt.hijradigital.com/pdf",
      "https://receipt.hijradigital.com.evil.example/pdf?refNo=1234567",
      "https://invoice.rammisbank.et.evil.example/pdf?refNo=123456",
    ]) {
      expect(detectBankFromUrl(u)?.bank === "hijra" || detectBankFromUrl(u)?.bank === "rammis", u).toBe(false);
    }
  });
});

describe("refNo", () => {
  it("accepts digits only (spaces dropped) and rejects anything else", () => {
    expect(checkRefNo(" 1234 567 ", "Hijra Bank")).toEqual({ ok: true, value: "1234567" });
    for (const bad of ["", "abc", "12.3", "1/2", "../1", "1234567890123", 5 as unknown as string]) {
      expect(checkRefNo(bad, "Hijra Bank").ok, String(bad)).toBe(false);
    }
    expect(canonicalReference("hijra", "123 456", { compact: true })).toBe("123456");
    expect(canonicalReference("rammis", "123 456", { compact: true })).toBe("123456");
  });

  it("typed input only loses whitespace: a dash is kept, so a range-like 1-9 is rejected, not read as 19", () => {
    for (const bank of ["hijra", "rammis", "zamzam"]) {
      expect(canonicalReference(bank, "1-9", { compact: true }), bank).toBe("1-9");
      expect(canonicalReference(bank, "123\u2013456", { compact: true }), bank).toBe("123\u2013456");
      expect(canonicalReference(bank, "123 456", { compact: true }), bank).toBe("123456");
      expect(canonicalReference(bank, "123\u00a0456\u200b", { compact: true }), bank).toBe("123456");
    }
    expect(getParser("hijra")!.normalizeReference(canonicalReference("hijra", "1-9")).ok).toBe(false);
    expect(getParser("rammis")!.normalizeReference(canonicalReference("rammis", "1-9")).ok).toBe(false);
  });

  it("builds the URL on the fixed hosts, and both are allowlisted", () => {
    const h = new HijraParser().buildUrl("1234567");
    const r = new RammisParser().buildUrl("123456");
    expect(h).toBe("https://receipt.hijradigital.com/pdf?refNo=1234567");
    expect(r).toBe("https://invoice.rammisbank.et/pdf?refNo=123456");
    expect(isAllowedUrl(h)).toBe(true);
    expect(isAllowedUrl(r)).toBe(true);
    expect(() => new HijraParser().buildUrl("1&refNo=2")).toThrow();
  });

  it("the parsers are registered, PDF, and not opaque-token parsers", () => {
    for (const id of ["hijra", "rammis"]) {
      const p = getParser(id)!;
      expect(p.responseType).toBe("pdf");
      expect(p.referenceIsOpaqueToken).toBe(false);
      expect(p.referenceIsNumeric).toBe(true);
      expect(getBank(id)?.status).toBe("live");
      expect(getBank(id)?.beta).toBe(true);
    }
  });
});

describe("maskPdfAccount", () => {
  it("keeps a bank mask, masks a full number to first digit + last 4", () => {
    expect(maskPdfAccount("*****12345")).toBe("*****12345");
    expect(maskPdfAccount("1000000001234")).toBe("1********1234");
    expect(maskPdfAccount("12345")).toBe("*****");
    expect(maskPdfAccount(undefined)).toBeUndefined();
  });
});

describe("Transaction Receipt PDF (positional text)", () => {
  it("reads a Hijra receipt through real PDF extraction", async () => {
    const text = await extractPdfLines(hijraPdf());
    expect(text).toContain("Sender Name:\tTEST SENDER ONE");
    const r = HijraParser.parsePdfText(text, "1234567");
    expect(r).toMatchObject({
      verified: true,
      senderName: "TEST SENDER ONE",
      senderAccount: "*****12345",
      receiverName: "TEST RECEIVER TWO",
      receiverAccount: "*****67890",
      amount: 1500,
      currency: "ETB",
      date: "2026-01-15",
      reason: "test payment",
      serviceFee: 2,
      serviceFeeVat: 0.3,
      transactionType: "Internal Transfer Payment",
    });
    // Hijra prints no reference: nothing for the gate to compare.
    expect(r.reference).toBeUndefined();
  });

  it("the Company Information block is not read as payment fields", async () => {
    const f = pdfFields(await extractPdfLines(hijraPdf()));
    expect(f.country).toBe("Ethiopia");
    expect(f.address).toBe("Test Street 1");
    expect(f.amount).toBe("1500");
  });

  it("reads Rammis' newer layout, masks full accounts and requires TNX-REF to match", async () => {
    const text = await extractPdfLines(rammisNewPdf("123456"));
    const r = RammisParser.parsePdfText(text, "123456");
    expect(r).toMatchObject({
      verified: true,
      senderAccount: "1********1234",
      receiverAccount: "2********5678",
      amount: 250,
      reference: "123456",
      totalPaid: 252,
      paymentChannel: "Mobile App",
    });
    expect(JSON.stringify(r)).not.toContain("1000000001234");
    expect(RammisParser.parsePdfText(text, "654321").verified).toBe(false);
  });

  it("parser and gate agree: a zero-padded TNX-REF is the same refNo, different digits are not", async () => {
    const padded = await extractPdfLines(rammisNewPdf("000123"));
    const r = RammisParser.parsePdfText(padded, "123");
    expect(r).toMatchObject({ verified: true, reference: "000123" });
    const ctx = { referenceIsOpaqueToken: false, referenceIsNumeric: getParser("rammis")!.referenceIsNumeric, requestedReference: "123" };
    expect(verificationGate(r, ctx)).toEqual({ ok: true });
    // A literal (non-numeric) bank still compares the strings as they are.
    expect(verificationGate(r, { referenceIsOpaqueToken: false, requestedReference: "123" })).toMatchObject({ ok: false, reason: "reference" });
    // Different digits: the parser flags a mismatch and the gate rejects too.
    const other = readTransactionReceipt(await extractPdfLines(rammisNewPdf("1230")), "Rammis Bank", "123");
    expect(other).toMatchObject({ referenceMismatch: true, parsed: { verified: false } });
    expect(verificationGate({ ...other.parsed, verified: true }, ctx)).toMatchObject({ ok: false, reason: "reference" });
    // Unreadable is not a mismatch.
    expect(readTransactionReceipt("", "Rammis Bank", "123").referenceMismatch).toBe(false);
    expect(readTransactionReceipt(await extractPdfLines(hijraPdf({ "Amount:": "0" })), "Hijra Bank", "1").referenceMismatch).toBe(false);
  });

  it("reads Rammis' older layout (no TNX-REF)", async () => {
    const r = RammisParser.parsePdfText(await extractPdfLines(rammisOldPdf()), "123456");
    expect(r).toMatchObject({ verified: true, amount: 75.5, senderAccount: "*****11111", date: "Tue Jun 17 17:59:39 EAT 2025" });
  });

  it("refuses the other bank's receipt, a zero amount and no parties", async () => {
    expect(HijraParser.parsePdfText(await extractPdfLines(rammisOldPdf())).verified).toBe(false);
    expect(RammisParser.parsePdfText(await extractPdfLines(hijraPdf())).verified).toBe(false);
    expect(HijraParser.parsePdfText(await extractPdfLines(hijraPdf({ "Amount:": "0" }))).verified).toBe(false);
    expect(parseTransactionReceipt("", "Hijra Bank").verified).toBe(false);
    expect(parseTransactionReceipt("Hijra Bank\nTransaction Receipt\nPayment Details\nAmount:\t10", "Hijra Bank").verified).toBe(false);
    expect(await extractPdfLines(Buffer.from("not a pdf"))).toBe("");
  });
});

describe("Verifier: Hijra and Rammis", () => {
  it("a QR link verifies through the PDF", async () => {
    const calls = stubPdf(hijraPdf());
    const r = await new Verifier().verify({ bank: "", reference: "https://receipt.hijradigital.com/pdf?refNo=1234567" });
    expect(r.ok && r.value.verified).toBe(true);
    expect(calls).toEqual(["https://receipt.hijradigital.com/pdf?refNo=1234567"]);
  });

  it("a Rammis receipt whose TNX-REF differs from the refNo is a reference mismatch, not an unreadable PDF", async () => {
    stubPdf(rammisNewPdf("999999"));
    const r = await new Verifier().verify({ bank: "rammis", reference: "123456" });
    expect(r.ok && r.value.verified).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatchObject({ kind: "EXTRACTION_ERROR", code: "gate:reference" });
  });

  it("a Rammis receipt printing the refNo zero-padded verifies", async () => {
    stubPdf(rammisNewPdf("000123"));
    const r = await new Verifier().verify({ bank: "rammis", reference: "123" });
    expect(r.ok && r.value.verified).toBe(true);
  });

  it("a malformed receipt PDF stays unreadable", async () => {
    stubPdf(hijraPdf({ "Amount:": "0" }));
    const r = await new Verifier().verify({ bank: "hijra", reference: "1234567" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatchObject({ kind: "EXTRACTION_ERROR", code: "unreadable" });
  });

  it("an unknown refNo (404, empty body) is not found", async () => {
    stubPdf("", 404, "text/plain");
    const r = await new Verifier().verify({ bank: "hijra", reference: "1234567" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.kind).toBe("EXTRACTION_ERROR");
  });

  it("an expired bank certificate is reported plainly and not retried", async () => {
    const fetchSpy = vi.fn(async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("certificate has expired"), { code: "CERT_HAS_EXPIRED" }) });
    });
    vi.stubGlobal("fetch", fetchSpy);
    const r = await new Verifier().verify({ bank: "rammis", reference: "123456" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.kind).toBe("ENDPOINT_ERROR");
    expect("message" in r.error && r.error.message).toBe(CERT_EXPIRED_MESSAGE);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("a malformed refNo is rejected before any request", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r = await new Verifier().verify({ bank: "hijra", reference: "12a" });
    expect(r.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("health probe: Hijra and Rammis", () => {
  it("probes a 12-digit refNo and expects a 404", () => {
    for (const [id, host] of [["hijra", "receipt.hijradigital.com"], ["rammis", "invoice.rammisbank.et"]]) {
      const t = buildProbeTargets({ checkGeoRestricted: false }).find((x) => x.id === id)!;
      expect(t.skip).toBeUndefined();
      expect(t.url).toBe(`https://${host}/pdf?refNo=999999999999`);
      expect(matchExpectation({ status: 404, contentType: "", body: "" }, t.probe!.expect)).toEqual([]);
      expect(matchExpectation({ status: 200, contentType: "application/pdf", body: "%PDF" }, t.probe!.expect)).not.toEqual([]);
    }
  });
});
