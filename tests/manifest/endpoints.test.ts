/**
 * Keeps /endpoints, /status and the health check in step with banks.json.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { getAllBanks } from "@/lib/manifest/loader";
import { changelogFor, endpointDocs, getEndpointRows } from "@/lib/manifest/endpoints";
import { buildProbeTargets, describeResponse, evaluate, isoNow, matchExpectation } from "@/lib/health";
import status from "../../public/status.json";

const root = resolve(__dirname, "../..");

describe("endpoint docs", () => {
  it("has exactly one entry per manifest bank", () => {
    const ids = getAllBanks().map((b) => b.id).sort();
    expect(endpointDocs.map((d) => d.id).sort()).toEqual(ids);
    expect(getEndpointRows()).toHaveLength(ids.length);
  });

  it("links only to parser sources and fixtures that exist", () => {
    for (const d of endpointDocs) {
      if (d.parserSource) expect(existsSync(resolve(root, d.parserSource)), d.parserSource).toBe(true);
      if (d.fixture) expect(existsSync(resolve(root, d.fixture)), d.fixture).toBe(true);
    }
  });

  it("gives every bank with a known endpoint a probe", () => {
    for (const { bank, doc } of getEndpointRows()) {
      const known = /^https?:\/\//.test(bank.endpointFormat ?? bank.endpoint);
      expect("skip" in doc.probe, bank.id).toBe(!known);
    }
  });

  it("documents the confirmed Zemen token: payer account last 8 + reference, link preferred", () => {
    const zemen = endpointDocs.find((d) => d.id === "zemen")!;
    expect(zemen.preferLink).toBe(true);
    expect(zemen.placeholders.every((p) => p.confirmed)).toBe(true);
    expect(zemen.placeholders[0].name).toBe("{LAST_8_DIGITS_OF_PAYER_ACCOUNT}");
    expect(zemen.redactedExample).toContain("/ft/");
  });

  it("records the Dashen host change (manifest endpointHistory) and the FT Ref trap", () => {
    const dashen = endpointDocs.find((d) => d.id === "dashen")!;
    const row = getEndpointRows().find((r) => r.bank.id === "dashen")!;
    // Endpoint moves are data in banks.json, shown through changelogFor.
    expect(row.bank.endpointHistory?.some((h) => h.date === "2026-10-10" && /receipts\.dashenbanksc\.com/.test(h.change))).toBe(true);
    expect(changelogFor(row).some((c) => c.date === "2026-10-10" && /receipts\.dashenbanksc\.com/.test(c.note))).toBe(true);
    const dates = changelogFor(row).map((c) => c.date);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(dashen.placeholders[0].traps).toMatch(/Transaction Ref/);
    expect(dashen.gotchas.join(" ")).toMatch(/receipt\.dashensuperapp\.com.*502/);
  });

  it("uses no em-dashes in user-facing copy", () => {
    const files = [
      "src/lib/manifest/endpoints.ts",
      "src/app/endpoints/page.tsx",
      "src/app/status/page.tsx",
      "src/components/ContributeBox.tsx",
      "src/components/StatusDot.tsx",
      "src/lib/status-view.ts",
      "src/lib/contribute.ts",
      "src/app/api/contribute/route.ts",
      ".github/ISSUE_TEMPLATE/bank-request.yml",
    ];
    for (const f of files) expect(readFileSync(resolve(root, f), "utf8"), f).not.toContain("\u2014");
  });
});

describe("health check", () => {
  it("skips geo-restricted banks unless asked to check them", () => {
    const off = buildProbeTargets({ checkGeoRestricted: false });
    expect(off.find((t) => t.id === "telebirr")?.skip).toBe("geo-restricted");
    expect(off.find((t) => t.id === "mpesa")?.skip).toBe("geo-restricted");
    const on = buildProbeTargets({ checkGeoRestricted: true });
    expect(on.find((t) => t.id === "telebirr")?.url).toContain("transactioninfo.ethiotelecom.et");
  });

  it("builds probe URLs with the real parsers", () => {
    const t = buildProbeTargets({ checkGeoRestricted: false });
    expect(t.find((x) => x.id === "dashen")?.url).toBe("https://receipts.dashenbanksc.com/receipt/CHEKIPROBE000000");
    expect(t.find((x) => x.id === "zemen")?.url).toBe("https://share.zemenbank.com/ft/00000000CHEKIPROBE000000/pdf");
    expect(t.find((x) => x.id === "cbebirr")?.url).toContain("cbepay1.cbe.com.et/aureceipt?TID=");
    expect(t.find((x) => x.id === "cbe-new")?.url).toBe("https://mbreciept.cbe.com.et/api/receipt/chekiprobe000");
    expect(t.find((x) => x.id === "cbe-new")?.headers?.Referer).toBe("https://mbreciept.cbe.com.et/");
  });

  it("reads CBE's 502 'could not retrieve' as the expected answer and the old host's 403 as a change", () => {
    const cbe = buildProbeTargets({ checkGeoRestricted: false }).find((x) => x.id === "cbe")!;
    const envelope = JSON.stringify({ error: true, url: cbe.url, statusCode: 502, statusMessage: "Could not retrieve the transaction. Please try again later.", message: "Could not retrieve the transaction. Please try again later." });
    expect(evaluate(cbe, { response: { status: 502, contentType: "application/json", body: envelope } }, "x").status).toBe("live");
    const suspended = JSON.stringify({ type: "APP_IS_SUSPENDED", detail: "Application Suspended", status: 403 });
    expect(evaluate(cbe, { response: { status: 403, contentType: "application/json", body: suspended } }, "x").status).toBe("degraded");
    expect(evaluate(cbe, { response: { status: 502, contentType: "text/plain", body: "Bad Gateway" } }, "x").status).toBe("degraded");
  });

  it("probes CBE's current format first and its legacy format as a separate, non-failing row", () => {
    const t = buildProbeTargets({ checkGeoRestricted: false });
    const cbe = t.find((x) => x.id === "cbe")!;
    expect(cbe.url).toMatch(/^https:\/\/mbreciept\.cbe\.com\.et\/api\/receipt\//);
    expect(cbe.headers?.["X-App-ID"]).toBeUndefined();
    expect(cbe.formatStatus).toBeUndefined();
    const legacy = t.find((x) => x.id === "cbe:cbe-ft-pdf")!;
    expect(legacy.formatStatus).toBe("legacy");
    expect(legacy.url).toContain("apps.cbe.com.et:100/?id=");
    // A legacy host going down is reported, but the row is marked so --strict ignores it.
    expect(evaluate(legacy, { error: "connect failed" }, "x")).toMatchObject({ status: "degraded", formatStatus: "legacy" });
    expect(t.indexOf(cbe)).toBeLessThan(t.indexOf(legacy));
  });

  it("matches the Dashen unknown-reference shape and flags a change", () => {
    const t = buildProbeTargets({ checkGeoRestricted: false }).find((x) => x.id === "dashen")!;
    const good = { status: 400, contentType: "application/json; charset=utf-8", body: '{"statusCode":400,"message":"Transaction not found"}' };
    expect(matchExpectation(good, t.probe!.expect)).toEqual([]);
    expect(evaluate(t, { response: good }, "x").status).toBe("live");
    expect(describeResponse(good)).toBe('400 application/json "Transaction not found"');
    const moved = { status: 502, contentType: "text/html", body: "<title>502 Bad Gateway</title>" };
    expect(evaluate(t, { response: moved }, "x").status).toBe("degraded");
    expect(evaluate(t, { error: "timeout" }, "x").status).toBe("degraded");
  });

  it("Siinqee: probes a fake reference on port 871 and treats a server error or no answer as degraded", () => {
    const t = buildProbeTargets({ checkGeoRestricted: false }).find((x) => x.id === "siinqee")!;
    expect(t.url).toBe("https://receipts.siinqeebank.com:871/generate/000A000000000000");
    // The unknown-reference shape is unconfirmed, so any answer below 500 counts.
    expect(evaluate(t, { response: { status: 200, contentType: "text/html", body: "<title>C B</title>" } }, "x").status).toBe("live");
    expect(evaluate(t, { response: { status: 404, contentType: "text/plain", body: "Not Found" } }, "x").status).toBe("live");
    // HTTP 502 "Receipt Unavailable" was all that was ever seen (2026-11-17): a server error is not an answer.
    expect(evaluate(t, { response: { status: 502, contentType: "text/html", body: "<title>Siinqee Bank - Receipt Unavailable</title>" } }, "x").status).toBe("degraded");
    // No answer is an outage: the runner does reach port 871 (it got the 502 page above).
    expect(evaluate(t, { error: "connect ETIMEDOUT" }, "x")).toMatchObject({ status: "degraded" });
    // The legacy eBirr route has docs but no probe row.
    expect(buildProbeTargets({ checkGeoRestricted: false }).some((x) => x.id.startsWith("siinqee:"))).toBe(false);
  });

  it("keeps in-development banks in development when their shape matches", () => {
    const t = buildProbeTargets({ checkGeoRestricted: false }).find((x) => x.id === "ahadu")!;
    const r = evaluate(t, { response: { status: 200, contentType: "text/html", body: "<html>Not Found Page</html>" } }, "x");
    expect(r.status).toBe("in-development");
    // Zemen went live on 2026-12-01, so the same expected shape reads as live.
    const z = buildProbeTargets({ checkGeoRestricted: false }).find((x) => x.id === "zemen")!;
    const zr = evaluate(z, { response: { status: 404, contentType: "application/json", body: '{"messages":"Transaction not found.","status":"404"}' } }, "x");
    expect(zr.status).toBe("live");
  });

  it("writes ISO timestamps", () => {
    expect(isoNow(new Date(Date.UTC(2026, 9, 10, 18, 8, 5)))).toBe("2026-10-10T18:08:05Z");
  });

  it("has a committed status.json covering every bank (plus one row per probed legacy format)", () => {
    const ids = getAllBanks().map((b) => b.id).sort();
    const legacyIds = buildProbeTargets({ checkGeoRestricted: false }).filter((t) => t.formatStatus).map((t) => t.id).sort();
    expect(status.banks.filter((b) => !b.id.includes(":")).map((b) => b.id).sort()).toEqual(ids);
    expect(status.banks.filter((b) => b.id.includes(":")).map((b) => b.id).sort()).toEqual(legacyIds);
    expect(status.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    for (const b of status.banks) expect(["live", "in-development", "degraded", "not-checked"]).toContain(b.status);
  });
});
