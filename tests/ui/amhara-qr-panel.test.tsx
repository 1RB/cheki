// @vitest-environment jsdom
/**
 * VerifyPanel with an Amhara Bank receipt QR (synthetic JSON payload): a
 * paste or an upload fills the FT reference only, chooses Amhara and checks
 * it. The raw JSON (which carries the credit account) is never shown or sent.
 * Also: a recent check is replayed with the bank it was confirmed with.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, act } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/context";
import { VerifyPanel } from "@/components/verify/VerifyPanel";
import { HISTORY_KEY } from "@/lib/verify/history";
import { SYNTH_AMHARA_QR, SYNTH_AMHARA_REF_OUT } from "../fixtures/amhara/records";

vi.mock("next/link", () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children: React.ReactNode; prefetch?: boolean }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));

const decoded = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("@/lib/qr/decode", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/qr/decode")>()),
  decodeQrFromImage: vi.fn(async () => decoded.value),
}));
vi.mock("@/lib/ocr", () => ({ extractTextFromImage: vi.fn(async () => { throw new Error("OCR should not run"); }) }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ACCOUNT = JSON.parse(SYNTH_AMHARA_QR).creditAccountNo as string;

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  decoded.value = SYNTH_AMHARA_QR;
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup(props: { lockedBank?: string } = {}) {
  const { container } = render(<I18nProvider><VerifyPanel {...props} /></I18nProvider>);
  const input = screen.getByLabelText("Receipt link, reference or QR") as HTMLInputElement;
  const file = container.querySelector('input[type="file"]') as HTMLInputElement;
  return { input, file };
}

async function upload(file: HTMLInputElement) {
  const img = new File([new Uint8Array([137, 80, 78, 71])], "receipt.png", { type: "image/png" });
  await act(async () => { fireEvent.change(file, { target: { files: [img] } }); });
}

async function paste(target: Element, text: string) {
  const ev = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  ev.clipboardData = { items: [], getData: () => text };
  await act(async () => { target.dispatchEvent(ev); });
}

const verified = () => json({ success: true, verified: true, bankCode: "amhara", reference: SYNTH_AMHARA_REF_OUT, amount: 500 });

describe("VerifyPanel: Amhara Bank receipt QR", () => {
  it("an uploaded QR fills the FT reference only, chooses Amhara and checks it; the JSON and account are never shown or sent", async () => {
    fetchMock.mockResolvedValue(verified());
    const { input, file } = setup();
    await upload(file);
    await waitFor(() => expect(input.value).toBe(SYNTH_AMHARA_REF_OUT));
    expect(screen.getByLabelText("Bank").getAttribute("data-value")).toBe("amhara");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ bank: "amhara", reference: SYNTH_AMHARA_REF_OUT });
    expect(document.body.textContent).not.toContain(ACCOUNT);
    expect(document.body.textContent).not.toContain("transactionId");
    expect(screen.getByText(/not proof of payment/)).toBeTruthy();
    expect(localStorage.getItem(HISTORY_KEY) ?? "").not.toContain(ACCOUNT);
  });

  it("QR text pasted into the field is swapped for the FT reference", async () => {
    fetchMock.mockResolvedValue(verified());
    const { input } = setup();
    await paste(input, SYNTH_AMHARA_QR);
    await waitFor(() => expect(input.value).toBe(SYNTH_AMHARA_REF_OUT));
    expect(input.value).not.toContain(ACCOUNT);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ bank: "amhara", reference: SYNTH_AMHARA_REF_OUT });
  });

  it("on the Amhara page it fills the FT reference too", async () => {
    fetchMock.mockResolvedValue(verified());
    const { input, file } = setup({ lockedBank: "amhara" });
    await upload(file);
    await waitFor(() => expect(input.value).toBe(SYNTH_AMHARA_REF_OUT));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ bank: "amhara", reference: SYNTH_AMHARA_REF_OUT });
    expect(document.body.textContent).not.toContain(ACCOUNT);
  });

  it("on another bank's page it is never sent to that bank", async () => {
    const { file } = setup({ lockedBank: "boa" });
    await upload(file);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(fetchMock.mock.calls.every((c) => JSON.parse(c[1].body).bank !== "boa")).toBe(true);
  });
});

describe("VerifyPanel: recent checks replay with their bank", () => {
  it("a recent Amhara check is sent to Amhara again, not re-detected as CBE", async () => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify([{ bank: "amhara", ref: SYNTH_AMHARA_REF_OUT, checkedAt: new Date(Date.UTC(2026, 9, 1, 10)).toISOString() }]));
    fetchMock.mockResolvedValue(verified());
    setup();
    await waitFor(() => screen.getByText("Recent checks"));
    await act(async () => { screen.getByRole("button", { name: `Check ${SYNTH_AMHARA_REF_OUT} again` }).click(); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ bank: "amhara", reference: SYNTH_AMHARA_REF_OUT });
    expect(screen.getByLabelText("Bank").getAttribute("data-value")).toBe("amhara");
  });

  it("on a bank-locked page the page's own bank is used", async () => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify([{ bank: "amhara", ref: SYNTH_AMHARA_REF_OUT, checkedAt: new Date(Date.UTC(2026, 9, 1, 10)).toISOString() }]));
    fetchMock.mockResolvedValue(json({ success: true, verified: true, bankCode: "cbe", reference: SYNTH_AMHARA_REF_OUT, amount: 5, senderName: "A" }));
    setup({ lockedBank: "cbe" });
    await waitFor(() => screen.getByText("Recent checks"));
    await act(async () => { screen.getByRole("button", { name: `Check ${SYNTH_AMHARA_REF_OUT} again` }).click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    for (const c of fetchMock.mock.calls) expect(JSON.parse(c[1].body).bank).not.toBe("amhara");
  });
});
