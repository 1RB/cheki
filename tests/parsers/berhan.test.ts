/**
 * Berhan Bank: the receipt link (transactioninfo.berhanonline.et/ereceipt/
 * {id}.pdf), the opaque receipt id, the "Customer Advice" PDF read by
 * position, account masking, and the geo-blocked verify path. Every value is
 * synthetic; the PDFs are built in the test
 * (tests/fixtures/pdf-receipts/build-pdf.ts). Helvetica cannot draw the
 * Amharic half of each label, so a non-Latin stand-in ("§ /") takes its place:
 * the parser only reads the English half.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { detectBankFromUrl } from "@/lib/adapters/url-detector";
import { BerhanParser, berhanFields, checkBerhanId, maskBerhanAccount, parseBerhanText } from "@/lib/parsers/berhan";
import { extractPdfLines } from "@/lib/parsers/hijra";
import { getParser } from "@/lib/parsers/registry";
import { verificationGate } from "@/lib/core/gate";
import { Verifier } from "@/lib";
import { isAllowedUrl } from "@/lib/security/hosts";
import { buildProbeTargets } from "@/lib/health";
import { getBank } from "@/lib/manifest/loader";
import { buildPdf, type PdfTextItem } from "../fixtures/pdf-receipts/build-pdf";
import "@/lib/parsers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ID = "12345678901234567";
const LINK = `https://transactioninfo.berhanonline.et/ereceipt/${ID}.pdf`;

type Row = [label: string, value: string];

const ROWS: Row[] = [
  ["§ / Payer name:", "TEST PAYER ONE"],
  ["§ / Payer Account Number", "10000XXXXXX001"],
  ["§ / Payment Code and Name", ""],
  ["§ / Receiver Name", "TEST RECEIVER TWO"],
  ["§ / Receiver Account", "2000000005678"],
  ["§ / Date and Time", "15/01/2026, 10:20:30"],
  ["§ / Reference no", "900000000001"],
  ["§ / Transaction Status", "Completed"],
  ["§ / Reason", "test payment"],
  ["§ / Service Charge /Commission", "2.00"],
  ["§ / VAT on Commission", "0.30"],
  ["§ / Transaction Amount", "ETB 1,500.00"],
  ["§ / Total Transaction Amount", "ETB 1,502.30"],
  ["§ / Ethiopian Disaster Risk Response Fund", "0.0"],
  ["§ / Amount in word (ETB):", "One Thousand Five Hundred Birr Only"],
];

/** A Customer Advice laid out as two columns: labels at x=60, values at x=300. */
function berhanPdf(overrides: Partial<Record<string, string>> = {}, header = ["Customer Advice", "Berhan Bank S.C. Addis Ababa, Ethiopia"]): Buffer {
  const items: PdfTextItem[] = [];
  let y = 800;
  for (const h of header) {
    items.push({ x: 60, y, text: h });
    y -= 16;
  }
  y -= 40;
  for (const [label, value] of ROWS) {
    const v = overrides[label] ?? value;
    items.push({ x: 60, y, text: label });
    if (v) items.push({ x: 300, y, text: v });
    y -= 16;
  }
  return buildPdf(items);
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

describe("detectBankFromUrl: Berhan receipt links", () => {
  it("reads the receipt id from the link on the fixed host and path", () => {
    expect(detectBankFromUrl(LINK)).toEqual({ bank: "berhan", reference: ID });
    expect(detectBankFromUrl("https://transactioninfo.berhanonline.et/ereceipt/007SAMPLE000000000.PDF")).toEqual({ bank: "berhan", reference: "007SAMPLE000000000" });
  });

  it("ignores other paths, lookalike hosts and ids that are not letters and digits", () => {
    expect(detectBankFromUrl("https://transactioninfo.berhanonline.et/receipt/12345678901234567.pdf")).toBeNull();
    expect(detectBankFromUrl("https://transactioninfo.berhanonline.et/ereceipt/12345678901234567")).toBeNull();
    expect(detectBankFromUrl("https://transactioninfo.berhanonline.et/ereceipt/1234-5678-9012.pdf")).toBeNull();
    expect(detectBankFromUrl("https://transactioninfo.berhanonline.et.example.com/ereceipt/12345678901234567.pdf")).toBeNull();
    expect(detectBankFromUrl("https://berhanonline.et/ereceipt/12345678901234567.pdf")).toBeNull();
  });
});

describe("Berhan receipt id", () => {
  it("accepts letters and digits, drops spaces and a trailing .pdf, keeps case", () => {
    expect(checkBerhanId(ID)).toEqual({ ok: true, value: ID });
    expect(checkBerhanId(` ${ID}.pdf `)).toEqual({ ok: true, value: ID });
    expect(checkBerhanId("007Sample000000000")).toEqual({ ok: true, value: "007Sample000000000" });
  });

  it("rejects paths, URLs, short and long ids", () => {
    for (const bad of ["", "123", "../etc/passwd", LINK, "1".repeat(33), "12345678901234567/x", 42]) {
      expect(checkBerhanId(bad as unknown as string).ok, String(bad)).toBe(false);
    }
  });

  it("builds the URL on the fixed, allowlisted host", () => {
    const parser = getParser("berhan")!;
    expect(parser.buildUrl(ID)).toBe(LINK);
    expect(isAllowedUrl(parser.buildUrl(ID))).toBe(true);
    expect(() => parser.buildUrl("../x")).toThrow();
  });

  it("is an opaque lookup: the printed Reference no is not the id", () => {
    const parser = getParser("berhan")!;
    expect(parser.referenceIsOpaqueToken).toBe(true);
    const parsed = parseBerhanText("Customer Advice\nBerhan Bank S.C.\nPayer name:\tA\nTransaction Amount\tETB 10.00\nReference no\t900000000001");
    expect(verificationGate(parsed, { referenceIsOpaqueToken: true, requestedReference: ID })).toEqual({ ok: true });
  });
});

describe("Berhan account masking", () => {
  it("keeps an account Berhan already masked and masks a full one", () => {
    expect(maskBerhanAccount("10000XXXXXX001")).toBe("10000XXXXXX001");
    expect(maskBerhanAccount("1****5678")).toBe("1****5678");
    expect(maskBerhanAccount("2000000005678")).toBe("2********5678");
    expect(maskBerhanAccount("12345")).toBe("*****");
    expect(maskBerhanAccount(undefined)).toBeUndefined();
  });
});

describe("Berhan Customer Advice PDF (positional text)", () => {
  it("reads the fields by their English labels", async () => {
    const text = await extractPdfLines(berhanPdf());
    const f = berhanFields(text);
    expect(f.payerName).toBe("TEST PAYER ONE");
    expect(f.total).toBe("ETB 1,502.30");
    expect(f.amount).toBe("ETB 1,500.00");
    expect(f.vat).toBe("0.30");
    expect(f.serviceCharge).toBe("2.00");
    expect(f.paymentCode).toBeUndefined();

    const parsed = parseBerhanText(text);
    expect(parsed).toMatchObject({
      verified: true,
      senderName: "TEST PAYER ONE",
      senderAccount: "10000XXXXXX001",
      receiverName: "TEST RECEIVER TWO",
      receiverAccount: "2********5678",
      amount: 1500,
      currency: "ETB",
      date: "15/01/2026, 10:20:30",
      reference: "900000000001",
      transactionStatus: "Completed",
      reason: "test payment",
      serviceFee: 2,
      serviceFeeVat: 0.3,
      totalPaid: 1502.3,
    });
    // The full receiver account never leaves the parser.
    expect(JSON.stringify(parsed)).not.toContain("2000000005678");
  });

  it("reads a value printed in the same cell as its label", () => {
    const parsed = parseBerhanText(
      "Customer Advice\nBerhan Bank S.C.\n§ / Payer name: TEST PAYER\n§ / Transaction Amount ETB 35.00\n§ / VAT on Commission 0.0"
    );
    expect(parsed).toMatchObject({ verified: true, senderName: "TEST PAYER", amount: 35, serviceFeeVat: 0 });
  });

  it("refuses another bank's advice, a zero amount and a receipt with no party", async () => {
    expect(parseBerhanText(await extractPdfLines(berhanPdf({}, ["Customer Advice", "Another Bank S.C."])))).toEqual({ verified: false });
    expect(parseBerhanText(await extractPdfLines(berhanPdf({}, ["Transaction Receipt", "Berhan Bank S.C."])))).toEqual({ verified: false });
    expect(parseBerhanText(await extractPdfLines(berhanPdf({ "§ / Transaction Amount": "ETB 0.00" }))).verified).toBe(false);
    expect(
      parseBerhanText(await extractPdfLines(berhanPdf({ "§ / Payer name:": "", "§ / Receiver Name": "" }))).verified
    ).toBe(false);
    expect(parseBerhanText("")).toEqual({ verified: false });
  });
});

describe("Verifier: Berhan (geo-blocked)", () => {
  it("is live, beta and geo-blocked in the manifest", () => {
    const bank = getBank("berhan")!;
    expect(bank.status).toBe("live");
    expect(bank.beta).toBe(true);
    expect(bank.geoBlocked).toBe(true);
    expect(new BerhanParser().geoBlocked).toBe(true);
  });

  it("hands back the receipt link when the host does not answer", async () => {
    const fetchSpy = vi.fn(async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) });
    });
    vi.stubGlobal("fetch", fetchSpy);
    const r = await new Verifier().verify({ bank: "", reference: LINK });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatchObject({ kind: "ENDPOINT_ERROR", fallbackUrl: LINK });
    // One attempt only: a geo-block does not lift on a retry.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("verifies through the PDF on a network that reaches the host", async () => {
    const calls = stubPdf(berhanPdf());
    const r = await new Verifier().verify({ bank: "", reference: LINK });
    expect(r.ok && r.value.verified).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({ bankCode: "berhan", amount: 1500, reference: "900000000001", sourceUrl: LINK });
    expect(calls).toEqual([LINK]);
  });

  it("a failed status is not verified", async () => {
    stubPdf(berhanPdf({ "§ / Transaction Status": "Failed" }));
    const r = await new Verifier().verify({ bank: "berhan", reference: ID });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatchObject({ kind: "EXTRACTION_ERROR", code: "gate:status" });
  });

  it("an answer that is not a PDF is unreadable, never verified", async () => {
    stubPdf("<html>error</html>", 200, "text/html");
    const r = await new Verifier().verify({ bank: "berhan", reference: ID });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatchObject({ kind: "EXTRACTION_ERROR", code: "unreadable" });
  });

  it("is not probed from CI (geo-restricted)", () => {
    const t = buildProbeTargets({ checkGeoRestricted: false }).find((x) => x.id === "berhan")!;
    expect(t.skip).toBe("geo-restricted");
    const local = buildProbeTargets({ checkGeoRestricted: true }).find((x) => x.id === "berhan")!;
    expect(local.url).toMatch(/^https:\/\/transactioninfo\.berhanonline\.et\/ereceipt\/[A-Za-z0-9]+\.pdf$/);
  });
});
