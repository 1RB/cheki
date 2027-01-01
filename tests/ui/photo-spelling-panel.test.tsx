// @vitest-environment jsdom
/**
 * A photo without a QR whose reference was misread by one character (synthetic
 * receipt): the panel and the batch list ask the bank for the other spelling,
 * and accept it only for an amount printed in the photo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, act } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/context";
import { VerifyPanel } from "@/components/verify/VerifyPanel";
import BatchPanel from "@/components/verify/BatchPanel";
import { HISTORY_KEY } from "@/lib/verify/history";

vi.mock("next/link", () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children: React.ReactNode; prefetch?: boolean }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/lib/qr/decode", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/qr/decode")>()),
  decodeQrFromImage: vi.fn(async () => null),
}));

const READ = "B22WDTI2600100W0";
const REAL = "B22WDTI2600100WO";
vi.mock("@/lib/ocr", () => ({
  extractTextFromImage: vi.fn(async () => {
    const rawText = "Dashen Bank\n6,300.00 ETB\nFT Ref: B22WDTI2600100W0\nTotal: 6,300.00 ETB";
    return { text: rawText, parsed: { reference: "B22WDTI2600100W0", bank: "dashen", confidence: "high", rawText } };
  }),
}));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sent = (m: ReturnType<typeof vi.fn>) => m.mock.calls.map((c) => JSON.parse(c[1].body).reference);

/** A bank that holds one receipt, under REAL. */
let fetchMock: ReturnType<typeof vi.fn>;
let amount = 6300;
beforeEach(() => {
  localStorage.clear();
  amount = 6300;
  fetchMock = vi.fn(async (_url: string, init: { body: string }) =>
    JSON.parse(init.body).reference === REAL
      ? json({ success: true, verified: true, bankCode: "dashen", reference: REAL, amount, currency: "ETB", receiverName: "SYNTHETIC STRANGER" })
      : json({ success: false, code: "notFound", error: "Dashen has no receipt for this reference." }, 422)
  );
  vi.stubGlobal("fetch", fetchMock);
  window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const image = () => new File([new Uint8Array([137, 80, 78, 71])], "receipt.png", { type: "image/png" });

async function readPhoto() {
  const { container } = render(<I18nProvider><VerifyPanel /></I18nProvider>);
  const input = screen.getByLabelText("Receipt link, reference or QR") as HTMLInputElement;
  await act(async () => { fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [image()] } }); });
  await waitFor(() => expect(input.value).toBe(READ));
  return { input, submit: () => act(async () => { fireEvent.submit(container.querySelector("form")!); }) };
}

describe("a misread reference from a photo", () => {
  it("is confirmed under its other spelling, and the page says so", async () => {
    const { input, submit } = await readPhoto();
    await submit();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Verified with Dashen" })).toBeTruthy());
    expect(sent(fetchMock)).toEqual([READ, REAL]);
    expect(input.value).toBe(REAL);
    expect(screen.getByText(/The photo read as B22WDTI2600100W0/)).toBeTruthy();
    const saved = localStorage.getItem(HISTORY_KEY)!;
    expect(saved).toContain(REAL);
    expect(saved).not.toContain(READ);
  });

  it("stays not found when the other receipt is for an amount the photo does not show", async () => {
    amount = 450;
    const { input, submit } = await readPhoto();
    await submit();
    await waitFor(() => expect(sent(fetchMock).length).toBeGreaterThan(1));
    await waitFor(() => expect(document.querySelector("#vc-title")).toBeTruthy());
    expect(screen.queryByRole("heading", { name: "Verified with Dashen" })).toBeNull();
    expect(document.body.textContent).not.toContain("SYNTHETIC STRANGER");
    expect(input.value).toBe(READ);
    expect(localStorage.getItem(HISTORY_KEY) ?? "").not.toContain(REAL);
  });

  it("a reference typed over the one from the photo is checked as typed, once", async () => {
    const { input, submit } = await readPhoto();
    fireEvent.change(input, { target: { value: "B22WDTI2600100V0" } });
    await submit();
    await waitFor(() => expect(document.querySelector("#vc-title")).toBeTruthy());
    expect(sent(fetchMock)).toEqual(["B22WDTI2600100V0"]);
  });

  it("the same reference typed by hand after the photo is checked as typed", async () => {
    const { input, submit } = await readPhoto();
    fireEvent.change(input, { target: { value: "B22" } });
    fireEvent.change(input, { target: { value: READ } });
    await submit();
    await waitFor(() => expect(document.querySelector("#vc-title")).toBeTruthy());
    expect(sent(fetchMock)).toEqual([READ]);
  });

  it("works for several photos at once", async () => {
    const t = ((k: string) => k) as never;
    const files = [image()];
    const { container } = render(<I18nProvider><BatchPanel files={files} t={t} onClear={() => {}} onPick={() => {}} /></I18nProvider>);
    await waitFor(() => expect(container.textContent).toContain("verify.batch.noQr"));
    const row = container.querySelector<HTMLButtonElement>("li button, tr button")!;
    await act(async () => { fireEvent.click(row); });
    await act(async () => { fireEvent.click(screen.getByText("verify.batch.readText")); });
    await waitFor(() => expect(sent(fetchMock)).toEqual([READ, REAL]));
    await waitFor(() => expect(container.textContent).toContain(REAL));
    expect(container.textContent).toContain("6,300");
    expect(container.querySelector(".bp-note")?.textContent).toBe("verify.photo.respelled");
  });
});
