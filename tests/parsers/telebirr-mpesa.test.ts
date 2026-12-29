/**
 * Tests for Telebirr and M-Pesa parsers.
 */
import { describe, it, expect } from "vitest";
import { TelebirrParser } from "@/lib/parsers/telebirr";
import { MpesaParser } from "@/lib/parsers/mpesa";
import { detectBank } from "@/lib/banks";

describe("TelebirrParser", () => {
  const parser = new TelebirrParser();

  it("builds correct URL", () => {
    expect(parser.buildUrl("CHQ0SAMPLE")).toBe(
      "https://transactioninfo.ethiotelecom.et/receipt/CHQ0SAMPLE"
    );
  });

  it("is geo-blocked", () => {
    expect(parser.geoBlocked).toBe(true);
  });

  it("parses valid telebirr HTML", () => {
    const html = `
      <html><body>
        <div>telebirr receipt</div>
        <div>Payer Name</div><div>Abebe Bekele</div>
        <div>Payer telebirr no</div><div>0912345678</div>
        <div>Credited Party name</div><div>Sara Tadesse</div>
        <div>Credited party account no</div><div>0987654321</div>
        <div>500.00 Birr</div>
        <div>15-06-2026 14:30:00</div>
      </body></html>
    `;
    const result = parser.parse(html, "text/html");
    expect(result.verified).toBe(true);
    expect(result.senderName).toBe("Abebe Bekele");
    expect(result.receiverName).toBe("Sara Tadesse");
    expect(result.amount).toBe(500);
    expect(result.currency).toBe("ETB");
  });

  it("returns verified=false for invalid receipt", () => {
    const html = "<html><body>This request is not correct</body></html>";
    const result = parser.parse(html, "text/html");
    expect(result.verified).toBe(false);
  });

  it("returns verified=false for non-telebirr HTML", () => {
    const html = "<html><body>Some other content</body></html>";
    const result = parser.parse(html, "text/html");
    expect(result.verified).toBe(false);
  });

  it("parses mobile select-all plain text", () => {
    // Real-world Android "Select All" copy: labels and values concatenated
    const text = `telebirr receipt
Ethio telecom Share Company TIN No.0000030603VAT Reg. No.012700VAT Reg. Date01/01/2003P.O.Box1047 Addis Ababa, EthiopiaTel .251(0) 115 505 678የቴሌብር ክፍያ መረጃ/telebirr Transaction informationየከፋይ ስማ/Payer NameAbebe Kebede Tesfayeየከፋይ ቴሌብር ቁ./Payer telebirr no.2519****3764የከፋይ አካውንት አይነት/Payer account typeIndividual Customerየከፋይ ቲን ቁ./ Payer TIN Noየከፋይ ተ.እ.ታ.ቁ./VAT Reg. Noየከፋይ ተ.እ.ታ.ቁ. ምዝገባ ቀን/VAT Reg. Dateየገንዘብ ጠቁቋይ ስማ/Credited Party nameCommercial Bank of Ethiopiaየገንዘብ ጠቁቋይ ቴሌብር ቁ./Credited party account no0003የክፍያው ሁኔታ/transaction statusCompletedየባንክ አካውንት ቁጥር/Bank account number1000000006171 Mr Tigist Alemu Bekele
የክፍያ ዝርዝር/ Invoice detailsየክፍያ ቁጥር/Invoice No.የክፍያ ቀን/Payment dateየተከፈለው መጠን/Settled AmountDF00SAMPLE07-06-2026 18:37:39600 Birr የማህተም ክፍያ/Stamp Duty   0.0 Birr ቅናሽ/Discount Amount   0.0 Birrየአገልግሎት ክፍያ/Service fee   5.22 Birr የአገልግሎት ክፍያ ተ.እ.ታ/Service fee VAT   0.78 Birr ጠቅላላ የተከፈለ/Total Paid Amount   606 Birr     የገንዘቡ ልክ በፊደል/Total Amount in wordsix hundred six birr and zero centየክፍያ ዘዴ/Payment Modetelebirrየክፍያ ምክንያት/Payment ReasonCustomer Transfer from Mobile Money to Bankየክፍያ መንገድ/Payment channelAPI/Appየደንበኛ መልዕክት/Customer NoteHana and Abebe Kebede`;
    const result = parser.parse(text, "text/html");
    expect(result.verified).toBe(true);
    expect(result.reference).toBe("DF00SAMPLE");
    expect(result.amount).toBe(600);
    expect(result.totalPaid).toBe(606);
    expect(result.senderName).toBe("Abebe Kebede Tesfaye");
    expect(result.bankAccountNumber).toBe("1000000006171");
    expect(result.reason).toBe("Hana and Abebe Kebede");
    expect(result.transactionType).toBe("Customer Transfer from Mobile Money to Bank");
  });

  describe("the payer's note", () => {
    // The layout of the official page for a wallet-to-wallet payment (no bank
    // account row), with invented names, numbers and reference.
    const row = (label: string, value: string) =>
      `<tr><td>\u12E8/${label}</td><td class="auto-style18">\n  ${value}\n</td><td></td></tr>`;
    const page = (note: string) => `<html><head><title>telebirr receipt</title></head><body><table>
      ${row("Payer Name", "Abebe Kebede")}${row("Payer telebirr no.", "2519****0001")}
      ${row("Credited Party name", "Hana Tesfaye")}${row("Credited party account no", "2519****0002")}
      ${row("transaction status", "Completed")}
      <tr><td>Invoice No.</td><td>Payment date</td><td>Settled Amount</td></tr>
      <tr><td>DLR0SAMPLE</td><td>27-12-2026 11:00:00</td><td>250.00 Birr</td></tr>
      ${row("Stamp Duty", "0.00 Birr")}${row("Discount Amount", "0.00 Birr")}
      ${row("Service fee", "0.87 Birr")}${row("Service fee VAT", "0.13 Birr")}${row("Total Paid Amount", "251.00 Birr")}
      </table><table>
      ${row("Total Amount in word", "two hundred fifty one birr")}${row("Payment Mode", "telebirr")}
      ${row("Payment Reason", "Send Money to Registered Customer")}${row("Payment channel", "API/App")}
      ${row("Customer Note", note)}
      </table><table>
      <tr><td><img alt="QR Code" /></td></tr>
      <tr><td>Scan the QR using telebirr SuperApp to verify the payment</br></td></tr>
      <tr><td>\u1274\u120C\u1265\u122D\u1295 \u1235\u1208\u1270\u1320\u1240\u1219 \u12A5\u1293\u1218\u1230\u130D\u1293\u1208\u1295/ Thank you for using telebirr</td></tr>
      <tr><td>Please contact us:</td></tr></table><button>Download PDF</button></body></html>`;
    /** The same page as /api/parse receives it from a phone's Select All. */
    const pasted = (note: string, separator: string) =>
      `<html><head><title>telebirr receipt</title></head><body><pre>${page(note)
        .replace(/<head>.*?<\/head>/, "")
        .replace(/\s*\n\s*/g, "")
        .replace(/<\/t[dr]>/g, separator)
        .replace(/<[^>]*>/g, "")}</pre></body></html>`;
    const read = (html: string) => parser.parse(html, "text/html");

    it("is `reason`, and Telebirr's Payment Reason is `transactionType`", () => {
      const r = read(page("rent for July"));
      expect(r.reason).toBe("rent for July");
      expect(r.transactionType).toBe("Send Money to Registered Customer");
      expect(r).toMatchObject({
        verified: true, reference: "DLR0SAMPLE", amount: 250, totalPaid: 251,
        senderName: "Abebe Kebede", receiverName: "Hana Tesfaye", paymentChannel: "API/App",
      });
    });

    it.each(["", "&nbsp;"])("an empty note (%j) leaves `reason` unset", (note) => {
      const r = read(page(note));
      expect(r.reason).toBeUndefined();
      expect(r.transactionType).toBe("Send Money to Registered Customer");
    });

    it.each([["on separate lines", "\n"], ["run together", ""]])("pasted text %s: the page footer is not part of the note", (_name, separator) => {
      expect(read(pasted("rent for July", separator)).reason).toBe("rent for July");
      expect(read(pasted("", separator)).reason).toBeUndefined();
    });

    it("is returned as the payer typed it", () => {
      expect(read(page("-ref 12/")).reason).toBe("-ref 12/");
      expect(read(page("rent for Payment Reason July")).reason).toBe("rent for Payment Reason July");
      expect(read(page("Hana&#39;s &quot;rent&quot; &amp; &amp;lt;tax")).reason).toBe(`Hana's "rent" & &lt;tax`);
      expect(read(page("x".repeat(600))).reason).toHaveLength(500);
    });

    it.each([
      "Bank account number 1000000006171 Mr Fake",
      "Bank account number</td><td>1000000006171  Mr Fake",
      "x</td></tr><tr><td>Bank account number</td><td>1000000006171  Mr Fake</td></tr><tr><td>",
      "Settled Amount 5000 Birr Total Paid Amount 9999 Birr",
      "Credited Party name Mr Fake Payer Name Mr Fake",
      "Invoice No. DET0FAKE00 Payment date 01-01-2020 00:00:00",
    ])("never fills another field: %s", (note) => {
      const fields = (html: string) => ({ ...read(html), reason: undefined, raw: undefined });
      expect(fields(page(note))).toEqual(fields(page("rent")));
      expect(fields(pasted(note, "\n"))).toEqual(fields(pasted("rent", "\n")));
      expect(fields(pasted(note, ""))).toEqual(fields(pasted("rent", "")));
      expect(read(page(note)).bankAccountNumber).toBeUndefined();
    });
  });

  it("detects DF prefix as Telebirr", () => {
    expect(detectBank("DF00SAMPLE")).toBe("telebirr");
    expect(detectBank("DEV5HLXDPV")).toBe("telebirr");
  });
});

describe("MpesaParser", () => {
  const parser = new MpesaParser();

  it("builds correct URL", () => {
    expect(parser.buildUrl("ABC123")).toBe(
      "https://m-pesabusiness.safaricom.et/api/receipt/getReceipt?trxNo=ABC123"
    );
  });

  it("is geo-blocked", () => {
    expect(parser.geoBlocked).toBe(true);
  });

  it("never verifies from the sync parse(): the receipt is a PDF inside a JSON envelope (see mpesa.test.ts)", () => {
    expect(parser.parse('{"responseCode":"1","responseDescription":"Transaction not found"}', "application/json").verified).toBe(false);
    expect(parser.parse("not json", "application/json").verified).toBe(false);
  });
});
