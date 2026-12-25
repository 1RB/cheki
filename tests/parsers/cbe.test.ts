/**
 * Tests for CBE PDF text parser and CBE new API JSON parser.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { Verifier } from "@/lib";
import { CBEParser, CBENewParser, CBE_NOT_RETURNED, CBE_NOT_SETTLED, cbeCouldNotRetrieve, cbeSettled } from "@/lib/parsers/cbe";
import { classifyStatus } from "@/lib/core/status";

describe("CBEParser", () => {
  const parser = new CBEParser();

  describe("buildUrl", () => {
    it("builds URL with FT ref and account suffix", () => {
      const url = parser.buildUrl("FT26SAMPLE01", "1000000006171");
      expect(url).toBe("https://apps.cbe.com.et:100/?id=FT26SAMPLE0100006171");
    });

    it("uses last 8 digits of account", () => {
      const url = parser.buildUrl("FT26SAMPLE01", "1000000006171");
      expect(url).toContain("00006171");
    });
  });

  describe("parsePdfText", () => {
    it("parses a valid CBE receipt text", () => {
      const sampleText = `Commercial Bank of Ethiopia
Payment / Transaction Information
Payer Mr Abebe Kebede Tesfaye
Account 1****1685
Receiver TIGIST ALEMU BEKELE
Account 1****6171
Transferred Amount 20,000.00 ETB
Payment Date & Time 5/20/2026, 7:29:00 PM
Reference No. (VAT Invoice No) FT26SAMPLE01
MEKANISA MICHAEL BRANC
Payment / Transaction Information
Reason / Type of service screen done via Mobile`;

      const result = CBEParser.parsePdfText(sampleText);
      expect(result.verified).toBe(true);
      expect(result.senderName).toContain("Abebe");
      expect(result.receiverName).toContain("TIGIST");
      expect(result.senderAccount).toBe("1****1685");
      expect(result.receiverAccount).toBe("1****6171");
      expect(result.amount).toBe(20000);
      expect(result.currency).toBe("ETB");
      expect(result.date).toContain("5/20/2026");
      expect(result.reference).toBe("FT26SAMPLE01");
    });

    it("returns verified=false for empty text", () => {
      const result = CBEParser.parsePdfText("");
      expect(result.verified).toBe(false);
    });

    it("returns verified=false for non-CBE text", () => {
      const result = CBEParser.parsePdfText("Some other bank receipt");
      expect(result.verified).toBe(false);
    });

    it("extracts what it can but does not verify a PDF with missing fields", () => {
      // This used to assert verified=true: the bank name plus one line was
      // enough. An error page on the CBE host would pass the same way.
      const minimal = `Commercial Bank of Ethiopia
PayerJohn Doe`;
      const result = CBEParser.parsePdfText(minimal);
      expect(result.verified).toBe(false);
      expect(result.senderName).toBe("John Doe");
      expect(result.amount).toBeUndefined();
      expect(result.date).toBeUndefined();
    });

    it("does not verify on the bank name alone", () => {
      const result = CBEParser.parsePdfText("Commercial Bank of Ethiopia\nsome error page");
      expect(result.verified).toBe(false);
    });
  });
});

/** A synthetic answer in the shape CBE's receipt page reads. No real receipt data. */
const cbeReceipt = (payment: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    payment: {
      payer: "Mr Abebe Kebede Tesfaye",
      payerAccount: "1****1685",
      receiver: "TIGIST ALEMU BEKELE",
      receiverAccount: "1****6171",
      amount: "20,000.00 ETB",
      dateTime: "5/20/2026, 7:29:00 PM",
      referenceNo: "FT26SAMPLE01",
      reason: "screen done via Mobile",
      commission: "0.50",
      vatOnCommission: "0.08",
      totalDebited: "20,000.58 ETB",
      status: "COMPLETED",
      ...payment,
    },
    customer: { name: "Mr Abebe Kebede Tesfaye", branch: "SAMPLE BRANCH" },
    amountInWords: "Twenty Thousand Birr",
    ...extra,
  });

describe("CBENewParser", () => {
  const parser = new CBENewParser();

  it("reads CBE's receipt JSON at mbreciept.cbe.com.et/api/receipt", () => {
    expect(parser.buildUrl("fHCxExample")).toBe("https://mbreciept.cbe.com.et/api/receipt/fHCxExample");
    expect(parser.buildUrl("v2-hfHCxExample0001")).toBe("https://mbreciept.cbe.com.et/api/receipt/v2-hfHCxExample0001");
  });

  it("sends no app headers (CBE's page sends none)", () => {
    const h = parser.probeHeaders();
    expect(h["X-App-ID"]).toBeUndefined();
    expect(h.Accept).toBe("application/json");
  });

  it("parses the payment object", () => {
    const result = parser.parse(cbeReceipt(), "application/json");
    expect(result).toMatchObject({
      verified: true,
      senderName: "Mr Abebe Kebede Tesfaye",
      senderAccount: "1****1685",
      receiverName: "TIGIST ALEMU BEKELE",
      receiverAccount: "1****6171",
      amount: 20000,
      currency: "ETB",
      date: "5/20/2026, 7:29:00 PM",
      reference: "FT26SAMPLE01",
      reason: "screen done via Mobile",
      branch: "SAMPLE BRANCH",
      transactionStatus: "COMPLETED",
      serviceFee: 0.5,
      serviceFeeVat: 0.08,
      totalPaid: 20000.58,
      amountInWords: "Twenty Thousand Birr",
    });
  });

  it("reads a numeric amount and a currency field", () => {
    const r = parser.parse(cbeReceipt({ amount: 260, currency: "usd" }), "");
    expect(r).toMatchObject({ verified: true, amount: 260, currency: "USD" });
  });

  it("takes the receiver from the other-bank block when the payment has none", () => {
    const r = parser.parse(
      cbeReceipt({ receiver: null, receiverAccount: null, otherBank: { bankName: "Sample Bank", accountHolderName: "SELAM T", accountNumber: "1****9999" } }),
      "",
    );
    expect(r).toMatchObject({ verified: true, receiverName: "SELAM T", receiverAccount: "1****9999" });
  });

  it.each([
    ["status FAILED", { status: "FAILED" }],
    ["statusDesc FAILURE", { status: undefined, statusDesc: "FAILURE" }],
    ["an other-bank leg that did not land", { status: undefined, thirdPartyStatus: "PENDING", platformTransactionType: "EXTERNAL_BANK" }],
  ])("marks %s as failed", (_name, p) => {
    expect(classifyStatus(parser.parse(cbeReceipt(p), "").transactionStatus)).toBe("failure");
  });

  it("reads a CBE-to-CBE receipt the way CBE writes it (shape of a real one, 2026-12-25)", () => {
    const r = parser.parse(
      cbeReceipt({ dateTime: "Oct 3, 2026, 9:05 AM", amount: "250.00 ETB", commission: "0.00 ETB", vatOnCommission: "0.00 ETB", totalDebited: "250.00 ETB", platformTransactionType: "A2A", billPayment: { paymentType: "A2A" } }),
      "",
    );
    expect(r).toMatchObject({ verified: true, amount: 250, currency: "ETB", serviceFee: 0, totalPaid: 250, date: "Oct 3, 2026, 9:05 AM", transactionStatus: "COMPLETED", transactionType: "A2A" });
  });

  it.each([
    ["COMPLETED", { status: "COMPLETED" }, true],
    ["no status at all", { status: undefined }, true],
    ["a landed other-bank leg", { status: undefined, thirdPartyStatus: "SUCCESS", platformTransactionType: "EXTERNAL_BANK" }, true],
    ["CBE-to-CBE with an unexplained third-party status", { thirdPartyStatus: "N/A", platformTransactionType: "A2A" }, false],
    ["a status word CBE's page does not count", { status: "QUEUED" }, false],
    ["FAILED", { status: "FAILED" }, false],
    ["statusDesc FAILURE", { statusDesc: "FAILURE" }, false],
  ])("counts only what CBE's page stamps: %s", (_name, p, settled) => {
    const payment = JSON.parse(cbeReceipt(p)).payment;
    expect(cbeSettled(payment)).toBe(settled);
  });

  it.each([
    ["invalid JSON", "not json"],
    ["no payment", JSON.stringify({ foo: "bar" })],
    ["the old flat shape", JSON.stringify({ id: "FT26SAMPLE01", amountCredited: "1.00", creditAccountHolder: "B" })],
    ["no referenceNo", cbeReceipt({ referenceNo: "" })],
    ["no amount", cbeReceipt({ amount: null })],
    ["no party", cbeReceipt({ payer: null, payerAccount: null, receiver: null, receiverAccount: null })],
  ])("does not verify %s", (_name, body) => {
    expect(parser.parse(body, "application/json").verified).toBe(false);
  });
});

describe("CBE receipt links against CBE's receipt JSON", () => {
  const original = CBENewParser.RETRY_404_MS;
  beforeEach(() => {
    CBENewParser.RETRY_404_MS = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    CBENewParser.RETRY_404_MS = original;
  });

  const couldNotRetrieve = (id = "fHCxExampleRcpt01") =>
    JSON.stringify({
      error: true,
      url: `https://mbreciept.cbe.com.et/api/receipt/${id}`,
      statusCode: 502,
      statusMessage: "Could not retrieve the transaction. Please try again later.",
      message: "Could not retrieve the transaction. Please try again later.",
    });
  const stub = (...answers: [number, string, string?][]) => {
    const fn = vi.fn();
    for (const [status, body, ct] of answers) {
      fn.mockImplementationOnce(async () => new Response(body, { status, headers: { "content-type": ct ?? "application/json" } }));
    }
    vi.stubGlobal("fetch", fn);
    return fn;
  };
  const check = (link: string) => new Verifier().verify({ bank: "cbe", reference: link });

  it("verifies a share link through the new address", async () => {
    const fn = stub([200, cbeReceipt()]);
    const r = await check("https://mbreciept.cbe.com.et/fHCxExampleRcpt01");
    expect(r).toMatchObject({ ok: true, value: { verified: true, amount: 20000, reference: "FT26SAMPLE01", sourceUrl: "https://mbreciept.cbe.com.et/fHCxExampleRcpt01" } });
    expect(String(fn.mock.calls[0][0])).toBe("https://mbreciept.cbe.com.et/api/receipt/fHCxExampleRcpt01");
  });

  it.each([
    "https://mb.cbe.com.et/api/v1/transactions/public/transaction-detail/fHCxExampleRcpt01",
    "https://mbreciept.cbe.com.et/api/receipt/fHCxExampleRcpt01",
  ])("reads %s from the new address", async (link) => {
    const fn = stub([200, cbeReceipt()]);
    const r = await check(link);
    expect(r.ok).toBe(true);
    expect(String(fn.mock.calls[0][0])).toBe("https://mbreciept.cbe.com.et/api/receipt/fHCxExampleRcpt01");
  });

  it.each([
    ["fHCxExampleRcpt01"],
    ["v2-ExampleRcpt01abc"],
  ])("%s: CBE's 502 'could not retrieve' is not confirmed, never not found", async (id) => {
    stub([502, couldNotRetrieve(id)]);
    const r = await check(`https://mbreciept.cbe.com.et/${id}`);
    expect(r).toMatchObject({ ok: false, error: { kind: "EXTRACTION_ERROR", code: "unconfirmed", message: CBE_NOT_RETURNED, checkedUrl: `https://mbreciept.cbe.com.et/${id}` } });
  });

  it("asks again once after a 404, and uses the second answer", async () => {
    const fn = stub([404, "{}"], [200, cbeReceipt()]);
    const r = await check("https://mbreciept.cbe.com.et/fHCxExampleRcpt01");
    expect(fn).toHaveBeenCalledTimes(2);
    expect(r.ok).toBe(true);
  });

  it("two 404s are not confirmed", async () => {
    const fn = stub([404, "{}"], [404, "{}"]);
    const r = await check("https://mbreciept.cbe.com.et/fHCxExampleRcpt01");
    expect(fn).toHaveBeenCalledTimes(2);
    expect(r).toMatchObject({ ok: false, error: { code: "unconfirmed" } });
  });

  it.each([
    ["the old host's 403", 403, JSON.stringify({ type: "APP_IS_SUSPENDED", detail: "Application Suspended", status: 403 })],
    ["a bare 502", 502, "Bad Gateway"],
    ["a 502 with the words only in the echoed url", 502, JSON.stringify({ error: true, url: "https://mbreciept.cbe.com.et/api/receipt/Could-not-retrieve-the-transaction", message: "Bad Gateway" })],
    ["a 503", 503, couldNotRetrieve()],
  ])("%s stays an outage", async (_name, status, body) => {
    stub([status, body]);
    const r = await check("https://mbreciept.cbe.com.et/fHCxExampleRcpt01");
    expect(r).toMatchObject({ ok: false, error: { kind: "ENDPOINT_ERROR" } });
    expect(r).not.toHaveProperty("error.checkedUrl");
  });

  it("the firewall's HTML 'Request Rejected' page is CBE not answering, not a receipt", async () => {
    stub([200, "<html><head><title>Request Rejected</title></head><body>The requested URL was rejected.</body></html>", "text/html"]);
    const r = await check("https://mbreciept.cbe.com.et/fHCxExampleRcpt01");
    expect(r).toMatchObject({ ok: false, error: { kind: "ENDPOINT_ERROR" } });
  });

  it("a JSON answer without a payment is unreadable, not not-found", async () => {
    stub([200, JSON.stringify({ something: "else" })]);
    const r = await check("https://mbreciept.cbe.com.et/fHCxExampleRcpt01");
    expect(r).toMatchObject({ ok: false, error: { kind: "EXTRACTION_ERROR", code: "unreadable" } });
  });

  it.each([
    ["A2A with a third-party status", { thirdPartyStatus: "N/A", platformTransactionType: "A2A" }],
    ["an unknown status word", { status: "QUEUED" }],
  ])("%s is not confirmed, never Paid", async (_name, p) => {
    stub([200, cbeReceipt(p)]);
    const r = await check("https://mbreciept.cbe.com.et/fHCxExampleRcpt01");
    expect(r).toMatchObject({ ok: false, error: { code: "unconfirmed", message: CBE_NOT_SETTLED } });
    expect(new CBENewParser().parse(cbeReceipt(p), "").verified).toBe(false);
  });

  it("a failed payment fails the gate on its status", async () => {
    stub([200, cbeReceipt({ status: "FAILED" })]);
    const r = await check("https://mbreciept.cbe.com.et/fHCxExampleRcpt01");
    expect(r).toMatchObject({ ok: false, error: { code: "gate:status" } });
  });
});

describe("cbeCouldNotRetrieve", () => {
  it("reads only error, message and statusMessage", () => {
    expect(cbeCouldNotRetrieve(JSON.stringify({ error: true, message: "Could not retrieve the transaction. Please try again later." }))).toBe(true);
    expect(cbeCouldNotRetrieve(JSON.stringify({ error: false, message: "Could not retrieve the transaction." }))).toBe(false);
    expect(cbeCouldNotRetrieve(JSON.stringify({ error: true, url: "/could not retrieve the transaction" }))).toBe(false);
    expect(cbeCouldNotRetrieve("not json")).toBe(false);
  });
});
