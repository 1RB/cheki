import { describe, expect, it, vi } from "vitest";
import type { VerifyResult } from "@/lib/banks";
import { amountsIn, confirmOtherSpelling, MAX_SPELLINGS, otherSpellings } from "@/lib/verify/spellings";

const missing: VerifyResult = { success: false, code: "notFound" };
const receipt = (amount: number): VerifyResult => ({ success: true, verified: true, bankCode: "dashen", amount });
const text = "Dashen Bank\n6,300.00 ETB\nFT Ref: B22WDTI2600100W0\nService-Charge: 0.00 ETB\nTotal: 6,300.00 ETB";
const photo = { reference: "B22WDTI2600100W0", text };
/** A bank that holds exactly these receipts. */
const bank = (held: Record<string, VerifyResult>) => vi.fn(async (ref: string) => held[ref] ?? missing);

describe("otherSpellings", () => {
  it("tries the letter O for a zero at the end first", () => {
    expect(otherSpellings("dashen", "B22WDTI2600100W0")[0]).toBe("B22WDTI2600100WO");
  });
  it("finds a reference with two misread characters", () => {
    expect(otherSpellings("dashen", "BI4WDTI2600100W0")).toContain("B14WDTI2600100WO");
  });
  it("corrects letters in the date and digits in the product code outright", () => {
    expect(otherSpellings("dashen", "D220BTI26OOI00WX")[0]).toBe("D22OBTI2600100WX");
  });
  it("leaves the zeros that pad the running number alone", () => {
    expect(otherSpellings("dashen", "B22WDTI2600100WX")).toEqual([]);
  });
  it("reads a CBE reference both ways", () => {
    expect(otherSpellings("cbe", "FT26001BOBXX")).toEqual(["FT26001B0BXX"]);
  });
  it("never returns the reference itself or more than the limit", () => {
    const all = otherSpellings("cbe", "FT26001O0O0O");
    expect(all).toHaveLength(MAX_SPELLINGS);
    expect(all).not.toContain("FT26001O0O0O");
  });
  it.each([["telebirr", "CHQ0SAMPLE"], ["cbe", "v2-SampleSampleO0"], ["dashen", "WDTI4330000000000000"], ["nope", "FT26001BOBXX"]])("has nothing to offer for %s %s", (b, ref) => {
    expect(otherSpellings(b, ref)).toEqual([]);
  });
});

describe("amountsIn", () => {
  it("reads printed amounts and leaves zero out", () => {
    expect(amountsIn("ETB 300.00 debited, ETB0.00 fee, total 1,234,567.50.")).toEqual([300, 1234567.5]);
  });
  it.each(["31.12.2026", "2026.12.31", "09.27", "11.45 PM", "11.45pm", "1.2.3.45", "12,34.50", "300.005", "192.168.10.25"])("does not take %s for an amount", (other) => {
    expect(amountsIn(`Date: ${other}\nAmount: 6,300.00ETB`)).toEqual([6300]);
  });
});

describe("confirmOtherSpelling", () => {
  it("returns the spelling the bank confirms for the amount in the photo", async () => {
    const lookup = bank({ B22WDTI2600100WO: receipt(6300) });
    expect(await confirmOtherSpelling("dashen", photo, missing, lookup)).toEqual({ reference: "B22WDTI2600100WO", result: receipt(6300) });
    expect(lookup).toHaveBeenCalledTimes(1);
  });
  it("never returns someone else's receipt: the amount is not in the photo", async () => {
    expect(await confirmOtherSpelling("dashen", photo, missing, bank({ B22WDTI2600100WO: receipt(450) }))).toBeNull();
  });
  it("does not accept a receipt without an amount, or one the bank did not confirm", async () => {
    const noAmount = { success: true, verified: true } as VerifyResult;
    expect(await confirmOtherSpelling("dashen", photo, missing, bank({ B22WDTI2600100WO: noAmount }))).toBeNull();
    expect(await confirmOtherSpelling("dashen", photo, missing, bank({ B22WDTI2600100WO: { ...receipt(6300), verified: false } }))).toBeNull();
  });
  it.each([
    ["the bank confirmed it as read", receipt(6300)],
    ["the bank is down", { success: false, httpStatus: 502 } as VerifyResult],
    ["the bank refused the receipt", { success: false, code: "gate:status" } as VerifyResult],
  ])("asks nothing more when %s", async (_n, first) => {
    const lookup = bank({});
    expect(await confirmOtherSpelling("dashen", photo, first, lookup)).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });
  it("asks nothing more when the photo shows no amount", async () => {
    const lookup = bank({});
    expect(await confirmOtherSpelling("dashen", { ...photo, text: "FT Ref: B22WDTI2600100W0" }, missing, lookup)).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });
  it("stops at the first answer that is not 'not found'", async () => {
    const lookup = vi.fn(async () => ({ success: false, httpStatus: 429 }) as VerifyResult);
    expect(await confirmOtherSpelling("dashen", photo, missing, lookup)).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});
