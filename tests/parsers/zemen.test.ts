/**
 * Zemen Bank: share.zemenbank.com/ft/{payer account last 8}{reference}/pdf.
 *
 * The text below is what unpdf extracts from a real Zemen internet-banking
 * receipt (checked 2026-12-01), with every name, account digit, reference,
 * invoice number, amount and date replaced by invented values. Labels,
 * their order, the Amharic twins and the spacing are kept as extracted,
 * since that is what the parser depends on. No real receipt is committed.
 */
import { describe, it, expect } from "vitest";
import { ZemenParser } from "@/lib/parsers/zemen";
import { detectBankFromUrl } from "@/lib/adapters/url-detector";
import { selectFormat } from "@/lib/manifest/formats";
import { getBank } from "@/lib/manifest/loader";
import { verificationGate } from "@/lib/core/gate";
import { isAllowedUrl } from "@/lib/security/hosts";

const REF = "108IBET250000001";
const SUFFIX = "12345678";
const TOKEN = SUFFIX + REF;

const zemenText = (o: { status?: string; amount?: string } = {}) =>
  "የደረሰኝ ቁጥር/Invoice No.: 000000123 ቀን/Date፡ 14-Sep-2026 የተጨማሪ እሴት ታክስ ደረሰኝ (Value Added Tax Invoice) " +
  "የእጅ በእጅ ሽያጭ (Cash Sales) Zemen Bank S.C Address: S/C Lideta W. 07, H.No: New Supplier's TIN No. 0004608547 " +
  "Supplier's VAT No. 309610003 Date of VAT Register: 22/Oct/2010 P.O.Box - 1212 Addis Ababa, Ethiopia " +
  "Phone: 011 554 00 66/53 የከፋይ ስም/ Payer name: ABEBE TEST KEBEDE አድራሻ/Address ከተማ/City ክ/ከተማ/Sub city: " +
  "ወረዳ / Woreda ቀበሌ/Kebele የቤ.ቁ/H.No: የከፋይ አካውንት ቁ./ Payer account no.: 103****5678 የከፋይ ቲን ቁ./ Payer TIN: " +
  "የከፋይ ቫት ቁ./ Payer VAT no.: የተ.እ.ታ የተመዘገበበት ቀን/Date of VAT Registration: " +
  "የገንዘብ ተቀባይ ስም/ Recipient name: TEST MERCHANT PLC " +
  "የገንዘብ ተቀባይ አካውንት ቁ./ Recipient account no.: 1****4321 COMMERCIAL BANK OF ETHIOPIA " +
  `የክፍያ ማዘዣ ቁጥር/ Payment order number: ማጣቀሻ ቁጥር/Reference No: ${REF} ` +
  `የክፍያ ሁኔታ/ Transaction status: ${o.status ?? "COMPLETED"} ተራ ቁጥር/No. የክፍያ አይነት/Transaction Detail ` +
  `የተከፈለ መጠን/ Settled Amount 1 Internet Banking ETHSWITCH ETB ${o.amount ?? "1,500.00"} ` +
  "የአገልግሎት ክፍያ/ Service Charge ETB 48.00 ቫት/ VAT 15% ETB 7.20 ጠቅላላ ክፍያ/ Total Amount Paid ETB 1,555.20 " +
  "የገንዘቡ ልክ በፊደል/ Total amount in word: ONE THOUSAND FIVE HUNDRED FIFTY-FIVE BIRR AND TWENTY CENT(S) " +
  "የክፍያ ምክንያት/ Payment reason: ETHIOPAY TRANSFER";

describe("ZemenParser.parsePdfText", () => {
  it("accepts a receipt only when its Reference No matches the lookup token's last 16 characters", () => {
    expect(ZemenParser.parsePdfText(zemenText(), `12345678${REF}`).verified).toBe(true);
    expect(ZemenParser.parsePdfText(zemenText(), REF).verified).toBe(true);
    expect(ZemenParser.parsePdfText(zemenText(), REF.toLowerCase()).verified).toBe(true);
    expect(ZemenParser.parsePdfText(zemenText(), "12345678108IBET259999999").verified).toBe(false);
    expect(ZemenParser.parsePdfText(zemenText(), "108IBET259999999").verified).toBe(false);
  });

  it("reads the bilingual VAT invoice", () => {
    const r = ZemenParser.parsePdfText(zemenText());
    expect(r).toMatchObject({
      verified: true,
      senderName: "ABEBE TEST KEBEDE",
      senderAccount: "103****5678",
      receiverName: "TEST MERCHANT PLC",
      receiverAccount: "1****4321",
      amount: 1500,
      currency: "ETB",
      date: "14-Sep-2026",
      reference: REF,
      reason: "ETHIOPAY TRANSFER",
      transactionStatus: "COMPLETED",
      invoiceNumber: "000000123",
      serviceFee: 48,
      serviceFeeVat: 7.2,
      totalPaid: 1555.2,
      amountInWords: "ONE THOUSAND FIVE HUNDRED FIFTY-FIVE BIRR AND TWENTY CENT(S)",
    });
  });

  it("takes the settled amount, not the row number or the total paid", () => {
    expect(ZemenParser.parsePdfText(zemenText({ amount: "20,000.00" })).amount).toBe(20000);
  });

  it("passes the shared gate, and a failed status does not", () => {
    const ctx = { referenceIsOpaqueToken: new ZemenParser().referenceIsOpaqueToken, requestedReference: TOKEN };
    expect(verificationGate(ZemenParser.parsePdfText(zemenText()), ctx)).toEqual({ ok: true });
    expect(verificationGate(ZemenParser.parsePdfText(zemenText({ status: "FAILED" })), ctx)).toMatchObject({ ok: false });
  });

  it("rejects text that is not a Zemen receipt, and the not-found JSON", () => {
    expect(ZemenParser.parsePdfText("").verified).toBe(false);
    expect(ZemenParser.parsePdfText('{"messages":"Transaction not found.","status":"404"}').verified).toBe(false);
    expect(ZemenParser.parsePdfText("Zemen Bank S.C").verified).toBe(false);
  });
});

describe("Zemen share token", () => {
  it("builds /ft/ from the reference and the payer account's last 8 digits", () => {
    const p = new ZemenParser();
    expect(p.buildUrl(REF, "1012345678")).toBe(`https://share.zemenbank.com/ft/${TOKEN}/pdf`);
    expect(p.buildUrl(TOKEN)).toBe(`https://share.zemenbank.com/ft/${TOKEN}/pdf`);
    // A full token already carries the account: a second one is not prepended.
    expect(p.buildUrl(TOKEN, "1099999999")).toBe(`https://share.zemenbank.com/ft/${TOKEN}/pdf`);
    expect(isAllowedUrl(p.buildUrl(REF, SUFFIX))).toBe(true);
  });

  it("detects the share link (and the receipt QR, which holds the same link)", () => {
    expect(detectBankFromUrl(`https://share.zemenbank.com/ft/${TOKEN}/pdf`)).toMatchObject({ bank: "zemen", reference: TOKEN });
  });

  it("picks the token format for a link, and asks for the payer account for a bare reference", () => {
    const bank = getBank("zemen")!;
    expect(bank.status).toBe("live");
    const byToken = selectFormat(bank, { reference: TOKEN });
    expect(byToken.ok && byToken.format?.id).toBe("zemen-share-pdf");
    const byRef = selectFormat(bank, { reference: REF, accountNumber: SUFFIX });
    expect(byRef.ok && byRef.format?.id).toBe("zemen-reference-account");
    const missing = selectFormat(bank, { reference: REF });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.message).toMatch(/payer's account/);
  });
});
