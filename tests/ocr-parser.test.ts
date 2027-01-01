import { describe, it, expect } from "vitest";
import { parseReceiptText, detectBankFromText, ambiguousReferenceCandidates } from "@/lib/ocr-parser";

describe("ocr parser", () => {
  it("extracts a CBE FT reference from receipt text", () => {
    const text = "Commercial Bank of Ethiopia\nTransaction Reference: FT26SAMPLE01\nAmount: 20,000 ETB\nDate: 20-May-2026";
    const result = parseReceiptText(text);
    expect(result).not.toBeNull();
    expect(result!.reference).toBe("FT26SAMPLE01");
    expect(result!.bank).toBe("cbe");
    expect(result!.confidence).toBe("high");
  });

  it("extracts a Telebirr reference from receipt text", () => {
    const text = "Ethio Telecom Telebirr\nTransaction ID: CHQ0SAMPLE\nStatus: Success\nAmount: 500 ETB";
    const result = parseReceiptText(text);
    expect(result).not.toBeNull();
    expect(result!.reference).toBe("CHQ0SAMPLE");
    expect(result!.bank).toBe("telebirr");
  });

  it("extracts a Dashen reference from receipt text", () => {
    const text = "Dashen Bank\nReference: B12ABCD123456789\nAmount: 1,000 ETB";
    const result = parseReceiptText(text);
    expect(result).not.toBeNull();
    expect(result!.bank).toBe("dashen");
  });

  // A Dashen app screenshot sent through a chat app: small, so the OCR leaves
  // stray marks where the background pattern shows between label and value.
  const dashenApp = (ftRef: string, transactionRef: string, next = "Service-Charge: 0.00 ETB") =>
    `Dashen Bank\nMoney Successfully Sent!\nService Type Transfer to Dashen Bank\nDate: Dec 31, 2026 09:27 PM\n${ftRef}\n${transactionRef}\n${next}\nTotal: 6,300.00 ETB`;

  it.each(["FT Ref:", "FT Ref:   (  ", "FT Ref:   2N  ", "FT Ref:  - |  "])("reads the Dashen FT Ref after %j", (label) => {
    const result = parseReceiptText(dashenApp(`${label} B22WDTI00SAMPLE1`, "Transaction Ref:   - | WDTI43300000000000000000"));
    expect(result).toMatchObject({ bank: "dashen", reference: "B22WDTI00SAMPLE1" });
  });

  it.each(["Service-Charge: 0.00 ETB", "Service-Charge 0.00 ETB", "VAT(15%): 0.00 ETB", "VAT(15%) 0.00 ETB"])(
    "never takes the row below for the reference: %s",
    (next) => {
      const result = parseReceiptText(dashenApp("FT Ref:", "Transaction Ref:", next));
      expect(result?.reference ?? null).toBeNull();
    }
  );

  it("a misread FT Ref that looks like a BOA reference is still Dashen's", () => {
    const result = parseReceiptText(dashenApp("FT Ref: BI4WDTI2600100W0", "Transaction Ref: WDTI43300000000000000000"));
    expect(result).toMatchObject({ bank: "dashen", reference: "BI4WDTI2600100W0" });
  });

  it("still reads a reference printed on the line below its label", () => {
    const result = parseReceiptText("Dashen Bank\nFT Ref:\nB22WDTI00SAMPLE1 Date: Dec 31, 2026");
    expect(result).toMatchObject({ bank: "dashen", reference: "B22WDTI00SAMPLE1" });
  });

  it("does not search a sentence after a label for something like a reference", () => {
    const result = parseReceiptText("Dashen Bank\nReference: payment to account 1000000000001\nAmount: 500 ETB");
    expect(result?.reference ?? null).not.toBe("1000000000001");
  });

  it("returns null when no reference is found", () => {
    const text = "Thank you for your payment. No transaction number here.";
    const result = parseReceiptText(text);
    expect(result).toBeNull();
  });

  it("handles uppercase and noisy text", () => {
    const text = "CBE RECEIPT\nREF: ft26sample01\nACCOUNT: 1000000006171";
    const result = parseReceiptText(text);
    expect(result).not.toBeNull();
    expect(result!.reference).toBe("FT26SAMPLE01");
  });

  it("detects Awash Bank from the logo text and numeric transaction ID", () => {
    const text = "AwashBank\nTransaction Successful\nTransaction ID 260328171000007\nAmount 1000 ETB";
    const result = parseReceiptText(text);
    expect(result).not.toBeNull();
    expect(result!.reference).toBe("260328171000007");
    expect(result!.bank).toBe("awash");
    expect(result!.message).toContain("share link or QR code");
  });

  it("extracts an Awash share URL from receipt text when present", () => {
    const text = "Awash Bank\nTransaction ID 260328171000007\nhttps://awashpay.awashbank.com:8225/-2KDL95XE81-4U0000\nAmount 1000 ETB";
    const result = parseReceiptText(text);
    expect(result).not.toBeNull();
    expect(result!.bank).toBe("awash");
    expect(result!.reference).toBe("2KDL95XE81-4U0000");
    expect(result!.shareUrl).toBe("https://awashpay.awashbank.com:8225/-2KDL95XE81-4U0000");
    expect(result!.confidence).toBe("high");
  });

  it("does not mistake a person's name for a BOA reference", () => {
    const text = "Beneficiary name BETELHEM ASSEFA GEBRETSION\nTransaction ID 260328171000007";
    const result = parseReceiptText(text);
    expect(result).not.toBeNull();
    expect(result!.bank).toBe("awash");
  });

  it("detects bank from Amharic/English text clues", () => {
    expect(detectBankFromText("Commercial Bank of Ethiopia receipt")).toBe("cbe");
    expect(detectBankFromText("Awash Bank transaction")).toBe("awash");
    expect(detectBankFromText("Telebirr payment")).toBe("telebirr");
  });

  it("generates 0/O candidates for ambiguous references", () => {
    const candidates = ambiguousReferenceCandidates("FT26DEMOPPON");
    expect(candidates).toContain("FT26DEMOPPON");
    expect(candidates).toContain("FT26DEMOPP0N");
  });
});

describe("detectBankFromText: a receiving bank's name never overrides the issuer", () => {
  it("a CBE receipt naming Abay or Amhara as the receiver stays CBE, and its FT reference is still read", () => {
    for (const receiver of ["ABAY BANK", "AMHARA BANK"]) {
      const text = `CBE\nFT26001SAMPL\nReceiver Bank: ${receiver}`;
      expect(detectBankFromText(text), receiver).toBe("cbe");
      const r = parseReceiptText(text);
      expect(r, receiver).toMatchObject({ bank: "cbe", reference: "FT26001SAMPL" });
    }
  });

  it("an Abay-only or Amhara-header-first receipt is still that bank", () => {
    expect(detectBankFromText("Abay Bank\nReference No: 000FTRM250000001")).toBe("abay");
    expect(detectBankFromText("AMHARA BANK\nFT26001SAMPL\nReceiver Bank: Commercial Bank of Ethiopia")).toBe("amhara");
    expect(detectBankFromText("Amhara Bank\nTransaction FT26001SAMPL")).toBe("amhara");
  });

  it("one bank named is that bank; none is null", () => {
    expect(detectBankFromText("Ethio Telecom Telebirr\nTransaction ID: CHQ0SAMPLE")).toBe("telebirr");
    expect(detectBankFromText("Thank you")).toBeNull();
  });
});
