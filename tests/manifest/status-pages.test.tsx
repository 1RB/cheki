// @vitest-environment jsdom
/**
 * /status and /endpoints after the pass-3 redesign: the user's answer first,
 * dots not pills, every bank still in the server HTML (crawlable, no
 * client-only content), every /endpoints#<bank> anchor kept, and the state
 * mapping honest about what a cloud probe outside Ethiopia can see.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getEndpointRows } from "@/lib/manifest/endpoints";
import { isSupportedFormat, secondaryFormats } from "@/lib/manifest/formats";
import { bankState, isStale, listNames, measuredFrom, measuredFromLine, stateMeaning, vantageFor, vantages, summarize, STALE_AFTER_MS, STALE_AFTER_DAILY_MS, STATE_LABEL, STATE_HINT } from "@/lib/status-view";
import { StatusView } from "@/components/status/StatusView";
import EndpointsPage from "@/app/endpoints/page";
import { statusFile } from "@/lib/status-data";
import type { StatusFile } from "@/lib/health";

// Pages read the live status model; in tests they get the bundled file.
vi.mock("@/lib/status/source", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/status/source")>();
  return { ...real, loadStatus: async () => ({ status: real.bundledStatus, source: "bundled" as const }) };
});

vi.mock("@/components/Chrome", () => ({ Nav: () => null, Footer: () => null }));
vi.mock("next/link", () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children: React.ReactNode; prefetch?: boolean }) => <a href={href} {...rest}>{children}</a> }));

const root = resolve(__dirname, "../..");
const read = (f: string) => readFileSync(resolve(root, f), "utf8");

describe("status-view", () => {
  const live = { status: "live" as const, geoBlocked: false };
  it("maps probe outcomes to the reader's words", () => {
    expect(bankState(live, "live")).toBe("working");
    // One failed run is degraded, never down; down needs two in a row.
    expect(bankState(live, "degraded")).toBe("degraded");
    expect(bankState(live, "degraded", "unreachable")).toBe("degraded");
    expect(bankState(live, "down")).toBe("down");
    expect(bankState(live, "down", "unexpected-response")).toBe("down");
    // No answer at all is "unreachable", not "bank down", and the hover says why.
    expect(bankState(live, "down", "unreachable")).toBe("unreachable");
    expect(STATE_LABEL.unreachable).toBe("Unreachable");
    expect(STATE_HINT.unreachable).toMatch(/network between our checker and the bank/);
    expect(stateMeaning("unreachable", "Siinqee", "GitHub's cloud")).toMatch(/network between our checker and the bank/);
    expect(stateMeaning("degraded", "Awash", "GitHub's cloud", "unreachable")).toMatch(/often a blip/);
    expect(bankState({ status: "live", geoBlocked: true }, "not-checked")).toBe("geo");
    // An unanswered probe on a bank that is not geo-blocked is neither green nor red.
    expect(bankState({ status: "live" }, "not-checked")).toBe("unknown");
    expect(bankState({ status: "in-development" }, "live")).toBe("unsupported");
    expect(bankState({ status: "in-development" }, "degraded")).toBe("unsupported");
    expect(bankState({ status: "in-development" }, "down")).toBe("unsupported");
  });

  it("the headline counts live banks only, and turns amber when one is down", () => {
    expect(summarize(["working", "working", "geo", "unsupported"])).toMatchObject({ live: 3, working: 2, geo: 1, down: 0, tone: "green" });
    expect(summarize(["working", "down"]).tone).toBe("amber");
    expect(summarize(["working", "degraded"])).toMatchObject({ working: 1, degraded: 1, tone: "amber" });
    expect(summarize(["working", "unreachable"])).toMatchObject({ working: 1, unreachable: 1, tone: "amber" });
    expect(summarize(["down"]).tone).toBe("red");
    expect(summarize(["unsupported"]).tone).toBe("neutral");
    // Unanswered probes are never green.
    expect(summarize(["unknown"]).tone).toBe("neutral");
    expect(summarize(["working", "unknown"]).tone).toBe("amber");
  });

  it("says where it measured from", () => {
    expect(measuredFrom("manual run (Oregon, US)")).toBe("Oregon, US");
    expect(measuredFrom("GitHub Actions (ubuntu-latest)")).toMatch(/outside Ethiopia/);
  });

  it("flags a snapshot as possibly stale after 3 hours (hourly) or 36 hours (an old daily file)", () => {
    const t = Date.parse("2026-10-10T18:08:27Z");
    expect(STALE_AFTER_MS).toBe(3 * 60 * 60 * 1000);
    expect(isStale("2026-10-10T18:08:27Z", t + STALE_AFTER_MS - 1)).toBe(false);
    expect(isStale("2026-10-10T18:08:27Z", t + STALE_AFTER_MS + 1)).toBe(true);
    expect(isStale("2026-10-10T18:08:27Z", t + STALE_AFTER_DAILY_MS - 1, "daily")).toBe(false);
    expect(isStale("2026-10-10T18:08:27Z", t + STALE_AFTER_DAILY_MS + 1, "daily")).toBe(true);
    expect(isStale(undefined, t)).toBe(true);
    expect(isStale("garbage", t)).toBe(true);
  });

  it("lists names in plain English", () => {
    expect(listNames(["Telebirr", "M-Pesa"])).toBe("Telebirr and M-Pesa");
    expect(listNames(["A", "B", "C"])).toBe("A, B and C");
  });
});

describe("server HTML", async () => {
  const status = renderToStaticMarkup(<StatusView status={statusFile} />);
  const endpoints = renderToStaticMarkup(await EndpointsPage());
  const banks = getEndpointRows().filter((r) => !r.doc.aliasOf);

  it("/status answers first, then lists every bank", () => {
    expect(status).toMatch(/\d+ of \d+ banks working/);
    for (const r of banks) expect(status, r.bank.id).toContain(`id="${r.bank.id}"`);
    expect(status).toMatch(/outside Ethiopia/);
    expect(status).toContain("only two failed runs in a row mark it");
    expect(status).toContain("<strong>unreachable</strong> rather than down");
    expect(status).not.toContain("There is no uptime history yet");
  });

  it("/endpoints keeps an anchor for every bank and its content in the HTML", () => {
    for (const r of banks) expect(endpoints, r.bank.id).toContain(`id="${r.bank.id}"`);
    // Disclosure bodies are server-rendered (crawlable), not client-only.
    expect(endpoints).toContain("Unknown-reference error shape");
    expect(endpoints).toContain("mbreciept.cbe.com.et");
    expect(endpoints).toContain('"@type":"TechArticle"');
    expect(endpoints).toContain("How to research a new bank");
  });

  it("uses dots, not tinted pills", () => {
    for (const html of [status, endpoints]) {
      expect(html).toContain('class="sd"');
      expect(html).not.toMatch(/background:\s*var\(--(green|amber)-light\)/);
    }
  });
});

describe("format tags and sections on /endpoints", async () => {
  const html = renderToStaticMarkup(await EndpointsPage());
  // What the page actually renders: non-alias rows with an endpoint (the
  // stub rows render "Reported host" lines instead of FormatSummary).
  const rendered = getEndpointRows().filter(
    (r) => !r.doc.aliasOf && /^https?:\/\//i.test(r.bank.endpointFormat ?? r.bank.endpoint)
  );
  const others = rendered.flatMap((r) => secondaryFormats(r.bank));
  const count = (needle: string) => html.split(needle).length - 1;
  const sections = (title: string) => html.split(title).slice(1).map((s) => s.split("</details>")[0]);

  it("marks exactly the formats cheki fetches as checked, and no others", () => {
    expect(count('ep-format-tag">Still checked')).toBe(others.filter((f) => isSupportedFormat(f)).length);
    expect(count('ep-format-tag">Newer, not supported yet')).toBe(
      others.filter((f) => f.status === "current" && !isSupportedFormat(f)).length
    );
    expect(count('ep-format-tag">Retired')).toBe(others.filter((f) => f.status === "deprecated").length);
    expect(count('ep-format-tag">Not checked')).toBe(
      others.filter((f) => !isSupportedFormat(f) && f.status !== "current" && f.status !== "deprecated").length
    );
  });

  it("keeps each format in the section its support justifies", () => {
    // The tags carry the truth; these check the section titles around them
    // cannot contradict it when the manifest data changes.
    const notSupported = [
      ...sections("Also reported, not supported yet"),
      ...sections("Reported receipt host, not supported yet"),
    ];
    expect(notSupported.length).toBeGreaterThan(0);
    for (const seg of notSupported) expect(seg).not.toContain("Still checked");
    for (const seg of sections("Older receipts")) expect(seg).not.toContain("Newer, not supported yet");
  });
});

describe("/status with an hourly (v2) status file", () => {
  const at = "2026-12-04T10:17:00Z";
  const v2: StatusFile = {
    ...statusFile,
    schemaVersion: 2,
    cadence: "hourly",
    generatedAt: at,
    banks: statusFile.banks.map((b) => {
      if (b.id === "awash") return { ...b, status: "degraded", failureKind: "unreachable", errorCode: "ECONNRESET", attempts: 3, consecutiveFailures: 1, lastFailure: { at, code: "ECONNRESET", kind: "unreachable" }, uptime7d: 99.4, runs7d: 168 };
      if (b.id === "siinqee") return { ...b, status: "down", failureKind: "unreachable", errorCode: "ETIMEDOUT", attempts: 3, consecutiveFailures: 2, lastFailure: { at, code: "ETIMEDOUT", kind: "unreachable" }, uptime7d: 97, runs7d: 168 };
      if (b.id === "dashen") return { ...b, status: "down", failureKind: "unexpected-response", errorCode: "HTTP_503", attempts: 3, consecutiveFailures: 4 };
      // Every other bank is healthy here, whatever the bundled file says today
      // (the daily check marks banks degraded there, which would change the
      // summary sentences this test reads).
      if (b.status === "not-checked" || b.status === "in-development") return b;
      return { ...b, status: "live", failureKind: undefined, errorCode: undefined, consecutiveFailures: 0, lastFailure: undefined, uptime7d: 100, runs7d: 168 };
    }),
  };
  const html = renderToStaticMarkup(
    <StatusView status={v2} traffic={{ cbe: { last24h: { ok: 90, notFound: 7, endpointError: 2, timeout: 1 }, lastHour: { ok: 4, notFound: 0, endpointError: 0, timeout: 0 } } }} />,
  );

  it("words one failed run, no answer, and a changed answer differently", () => {
    expect(html).toContain("Degraded");
    expect(html).toContain(">Unreachable<");
    expect(html).toContain('title="Our checker got no answer.');
    expect(html).toMatch(/Dashen<\/span> is down/);
    expect(html).toMatch(/Our checker can&#x27;t reach <span class="st-nowrap">Siinqee/);
    expect(html).toMatch(/Awash<\/span> failed the last check/);
    expect(html).toContain("Measured hourly");
  });

  it("shows 7-day uptime, the last failure's code and real-check counts", () => {
    expect(html).toContain("99.4% of 168 hourly checks answered as expected");
    expect(html).toContain("<code>ECONNRESET</code> (no answer)");
    expect(html).toContain("last 24 hours: 97% of 100 checks reached the bank · last full hour: 100% of 4");
  });
});

describe("source invariants", () => {
  it("no tracked caps or tinted pills in the reference stylesheet", () => {
    const css = read("src/components/reference/reference.css");
    expect(css).not.toMatch(/text-transform:\s*uppercase/);
    expect(css).not.toMatch(/letter-spacing:\s*0\.0[3-9]em/);
    expect(css).not.toMatch(/--(green|amber|red)-light/);
  });

  it("one owner per status reading: bankState and formatStatusTag, not copies in pages", () => {
    // /status's legacy-format dots read HealthStatus through bankState, and
    // /endpoints's format tag words come from formatStatusTag (both in
    // src/lib/status-view.ts). A page re-inlining either mapping is a second
    // reading that can drift from the first.
    const statusPage = read("src/components/status/StatusView.tsx");
    expect(statusPage).toContain("bankState(r.bank, o.status, o.failureKind)");
    expect(statusPage).not.toContain('.status === "degraded"');
    expect(statusPage).not.toContain('.status === "down"');
    const endpointsPage = read("src/app/endpoints/page.tsx");
    expect(endpointsPage).not.toContain('"Still checked"');
    expect(endpointsPage).not.toContain('"Newer, not supported yet"');
    expect(endpointsPage).not.toContain('"Retired"');
  });
});

describe("daily fallback wording (CodeRabbit #87)", () => {
  it("stateMeaning makes no hourly or 3-attempt claim for the daily file, nor a cause it does not know", () => {
    for (const state of ["working", "degraded", "down", "unreachable", "unknown"] as const) {
      const text = stateMeaning(state, "Awash", "GitHub's cloud", undefined, "daily");
      expect(text, state).not.toMatch(/hourly|3 attempts|two or more/);
      expect(text, state).toMatch(/daily/);
    }
    expect(stateMeaning("degraded", "Awash", "GitHub's cloud", undefined, "daily")).not.toMatch(/could not reach|got no answer|not in the expected shape/);
    // An hourly row with no failure kind does not assert a cause either.
    const hourlyNoKind = stateMeaning("degraded", "Awash", "GitHub's cloud");
    expect(hourlyNoKind).not.toMatch(/could not reach|3 attempts|not in the expected shape/);
    // Hourly v2 rows keep the detailed explanations.
    expect(stateMeaning("degraded", "Awash", "GitHub's cloud", "unreachable", "hourly")).toMatch(/could not reach Awash.*3 attempts/);
    expect(stateMeaning("degraded", "Awash", "GitHub's cloud", "unexpected-response", "hourly")).toMatch(/not in the expected shape \(after 3 attempts\)/);
  });

  it("a degraded row in the bundled daily file renders without hourly claims", () => {
    const daily: StatusFile = {
      generatedAt: "2026-12-04T05:17:00Z",
      runner: "GitHub Actions (ubuntu-latest)",
      checkedGeoRestricted: false,
      banks: [{ id: "awash", label: "Awash", manifestStatus: "live", status: "degraded", detail: "Unknown-reference response changed: expected HTTP 404, got 503", checkedAt: "2026-12-04T05:17:00Z" }],
    };
    const html = renderToStaticMarkup(<StatusView status={daily} />);
    const awash = html.slice(html.indexOf('id="awash"'), html.indexOf("</li>", html.indexOf('id="awash"')));
    expect(awash).toMatch(/last daily check/);
    expect(awash).not.toMatch(/hourly probe|3 attempts/);
  });
});

describe("second review round (CodeRabbit #87)", () => {
  const both = "GitHub Actions (ubuntu-latest) + self-hosted runner (Addis Ababa, ET)";

  it("keeps both vantages when the Addis reading was used", () => {
    expect(vantages(both)).toEqual(["GitHub's cloud (outside Ethiopia)", "Addis Ababa, ET"]);
    expect(vantageFor(both, false)).toBe("GitHub's cloud (outside Ethiopia)");
    expect(vantageFor(both, true)).toBe("Addis Ababa, ET");
    expect(measuredFromLine(both)).toBe("GitHub's cloud (outside Ethiopia) and Addis Ababa, ET");
    // A single vantage reads as before.
    expect(measuredFromLine("GitHub Actions (ubuntu-latest)")).toBe("GitHub's cloud (outside Ethiopia)");
    expect(measuredFromLine("manual run (Oregon, US)")).toBe("Oregon, US, outside Ethiopia");
    expect(vantageFor("GitHub Actions (ubuntu-latest)", true)).toBe("GitHub's cloud (outside Ethiopia)");
  });

  it("the page names each bank's own vantage", () => {
    const at = "2026-12-04T10:17:00Z";
    const file: StatusFile = {
      ...statusFile,
      schemaVersion: 2,
      cadence: "hourly",
      generatedAt: at,
      runner: both,
      banks: statusFile.banks.map((b) =>
        b.id === "awash" ? { ...b, status: "degraded", failureKind: "unreachable", errorCode: "ECONNRESET", attempts: 3, consecutiveFailures: 1 } : b,
      ),
    };
    const html = renderToStaticMarkup(<StatusView status={file} />);
    expect(html).toContain("Measured hourly from GitHub&#x27;s cloud (outside Ethiopia) and Addis Ababa, ET.");
    expect(html).not.toContain("Addis Ababa, ET, outside Ethiopia");
    expect(html).toContain("Our checker in GitHub&#x27;s cloud (outside Ethiopia) could not reach Awash");
  });

  it("down and unreachable text does not assume both failed runs were the same kind", () => {
    const down = stateMeaning("down", "Dashen", "GitHub's cloud (outside Ethiopia)", "unexpected-response", "hourly");
    expect(down).toMatch(/two or more hourly probes in a row failed, and on the latest one the endpoint answered differently/);
    const unreachable = stateMeaning("unreachable", "Siinqee", "GitHub's cloud (outside Ethiopia)", "unreachable", "hourly");
    expect(unreachable).toMatch(/Two or more hourly probes of Siinqee in a row failed, and on the latest one our checker/);
    expect(unreachable).not.toMatch(/got no answer from Siinqee on two or more/);
  });

  it("the pinned hosts' notes match the hourly probe", () => {
    const src = read("src/lib/manifest/endpoints.ts");
    expect(src).not.toMatch(/daily health check does not use the pin/);
    expect(src).toMatch(/hourly health check uses the same pin/);
  });
});
