import Link from "next/link";
import { IntentLink } from "@/components/IntentLink";
import { BankLogoByName } from "@/components/BankLogo";
import { StatusDot } from "@/components/StatusDot";
import { RelativeTime } from "@/components/RelativeTime";
import { Chevron } from "@/components/reference/Chevron";
import { StaleNote } from "@/components/reference/StaleNote";
import { getEndpointRows } from "@/lib/manifest/endpoints";
import { primaryFormat } from "@/lib/manifest/formats";
import type { StatusFile } from "@/lib/health";
import { getBankHealth, healthStateFor } from "@/lib/status-data";
import { bankState, formatPct, healthFormatId, legacyHealth, measuredFromLine, stateMeaning, vantageFor, vantages, summarize, type BankState } from "@/lib/status-view";
import { answeredPct, totalChecks, type BankTraffic } from "@/lib/status/traffic";
import { formatAbsolute, parseTimestamp } from "@/lib/time/relative";

/** English absolute time, computed once on the server so hydration matches. */
function abs(iso: string | undefined): string | undefined {
  const p = parseTimestamp(iso);
  return p ? formatAbsolute(p, "en") : undefined;
}

const ORDER: BankState[] = ["down", "unreachable", "degraded", "unknown", "geo", "working"];

/** What to do instead, when the state calls for it. */
function workaround(state: BankState, label: string): React.ReactNode {
  if (state === "geo") {
    return (
      <p className="st-tip">
        <strong>If a check can&apos;t reach {label}:</strong> the checker offers paste-first. Open the receipt on {label}&apos;s own page, copy its text and paste it back. Pasted text is read, not confirmed by the bank.
      </p>
    );
  }
  if (state === "down" || state === "unreachable") {
    return (
      <p className="st-tip">
        <strong>Until it&apos;s back:</strong> open the receipt link from {label}&apos;s SMS yourself and compare the amount, the receiver and the date before you hand over goods.
      </p>
    );
  }
  return null;
}

const KIND_WORDS = { unreachable: "no answer", "unexpected-response": "unexpected answer" } as const;

function trafficLine(t: BankTraffic | undefined): string | undefined {
  const day = answeredPct(t?.last24h);
  if (day === undefined) return undefined;
  const hour = answeredPct(t?.lastHour);
  const parts = [`last 24 hours: ${formatPct(day)} of ${totalChecks(t?.last24h)} checks reached the bank`];
  if (hour !== undefined) parts.push(`last full hour: ${formatPct(hour)} of ${totalChecks(t?.lastHour)}`);
  return parts.join(" · ");
}

export function StatusView({ status, traffic }: { status: StatusFile; traffic?: Record<string, BankTraffic> }) {
  const cadence = status.cadence ?? "daily";
  // One row per bank (its current format); parser aliases are folded into their bank.
  const rows = getEndpointRows()
    .filter((r) => !r.doc.aliasOf)
    .map((r) => {
      const health = getBankHealth(r.bank.id, status);
      const state = healthStateFor(r.bank, status);
      return { ...r, health, state, format: primaryFormat(r.bank)?.label };
    });
  const live = rows.filter((r) => r.state !== "unsupported").sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const dev = rows.filter((r) => r.state === "unsupported");
  const sum = summarize(rows.map((r) => r.state));
  const pick = (s: BankState) => live.filter((r) => r.state === s).map((r) => r.doc.label);
  const down = pick("down");
  const unreachable = pick("unreachable");
  const degraded = pick("degraded");
  const geo = pick("geo");
  const unknown = pick("unknown");
  const is = (list: string[]) => (list.length === 1 ? "is" : "are");
  // Names never break inside themselves ("M-Pesa" at its hyphen).
  const names = (list: string[]) =>
    list.flatMap((n, i) => [i === 0 ? null : i === list.length - 1 ? " and " : ", ", <span key={n} className="st-nowrap">{n}</span>]);
  const clean = down.length + unreachable.length + degraded.length + unknown.length === 0;
  const sub = (
    <>
      {down.length > 0 ? <>{names(down)} {is(down)} down. </> : null}
      {unreachable.length > 0 ? <>Our checker can&apos;t reach {names(unreachable)}, which may be the network rather than the bank. </> : null}
      {degraded.length > 0 ? <>{names(degraded)} failed the last check; one more failed run and {degraded.length === 1 ? "it shows" : "they show"} as down. </> : null}
      {sum.live > 0 && clean ? "Every bank we can reach answered as expected. " : null}
      {unknown.length > 0 ? <>{names(unknown)} didn&apos;t answer the probe, so {unknown.length === 1 ? "its" : "their"} state is unknown. </> : null}
      {geo.length > 0 ? <>{names(geo)} only answer{geo.length === 1 ? "s" : ""} Ethiopian networks, so we can&apos;t see {geo.length === 1 ? "it" : "them"} from here.</> : null}
    </>
  );

  return (
    <>
      {live.length === 0 ? (
        <p className="st-empty">No status has been recorded yet. The hourly check writes it to <a href="/status.json" className="ref-link">status.json</a>.</p>
      ) : (
        <>
          <p className="st-answer" data-tone={sum.tone}>
            <span className="st-answer-dot" aria-hidden="true" />
            <span>{sum.working} of {sum.live} banks working</span>
          </p>
          <p className="st-sub">{sub}</p>
          <p className="st-meta">Measured {cadence} from {measuredFromLine(status.runner)}.</p>
          <p className="st-meta st-when">
            Last run <RelativeTime value={status.generatedAt} absolute={abs(status.generatedAt)} />
            <StaleNote generatedAt={status.generatedAt} cadence={cadence} />
          </p>

          <ul className="st-list" aria-label="Banks cheki checks">
            {live.map((r) => {
              const label = r.doc.label;
              const h = r.health;
              const older = legacyHealth(status.banks, r.bank.id);
              const real = trafficLine(traffic?.[r.bank.id]);
              return (
                <li key={r.bank.id} id={r.bank.id}>
                  <details className="st-row">
                    <summary>
                      <BankLogoByName code={r.bank.id} size={28} />
                      <span className="st-name">
                        <span className="st-bank">{label}</span>
                        {r.format && <span className="st-format">{r.format}</span>}
                      </span>
                      <StatusDot state={r.state} />
                      <Chevron />
                    </summary>
                    <div className="st-body ref-disclose">
                      <p>{stateMeaning(r.state, label, vantageFor(status.runner, r.bank.geoBlocked), h?.failureKind, cadence)}</p>
                      {workaround(r.state, label)}
                      <dl className="st-facts">
                        {h?.detail && (
                          <div><dt>What we saw</dt><dd>{h.detail}{h.attempts && h.attempts > 1 ? ` (${h.attempts} attempts)` : ""}</dd></div>
                        )}
                        {h?.observed && (
                          <div><dt>Unknown-reference response</dt><dd className="st-observed">{h.observed}</dd></div>
                        )}
                        {h?.uptime7d !== undefined && h.runs7d ? (
                          <div><dt>Last 7 days</dt><dd>{formatPct(h.uptime7d)} of {h.runs7d} {cadence} checks answered as expected</dd></div>
                        ) : null}
                        {h?.lastFailure && (
                          <div>
                            <dt>Last failure</dt>
                            <dd>
                              <code>{h.lastFailure.code}</code> ({KIND_WORDS[h.lastFailure.kind] ?? "failed"}),{" "}
                              <RelativeTime value={h.lastFailure.at} absolute={abs(h.lastFailure.at)} />
                            </dd>
                          </div>
                        )}
                        {real && (
                          <div><dt>Real checks</dt><dd>{real}</dd></div>
                        )}
                        <div>
                          <dt>Recorded</dt>
                          <dd>{h?.checkedAt ? <RelativeTime value={h.checkedAt} absolute={abs(h.checkedAt)} /> : "Not checked yet"}</dd>
                        </div>
                        {older.map((o) => {
                          const fid = healthFormatId(o.id);
                          const f = r.bank.formats?.find((x) => x.id === fid);
                          // A format's own probe, read with the same words
                          // as the bank's row: status-view owns every
                          // HealthStatus -> BankState reading, so the two
                          // dots on one bank can never disagree.
                          const s = bankState(r.bank, o.status, o.failureKind);
                          return (
                            <div key={o.id}>
                              <dt>Older receipts</dt>
                              <dd>{f?.label ?? fid}: <StatusDot state={s} quiet /></dd>
                            </div>
                          );
                        })}
                      </dl>
                      <p className="st-links">
                        <Link href={`/banks/${r.bank.id}`} prefetch={false}>Check a {label} receipt</Link>
                        <Link href={`/endpoints#${r.bank.id}`} prefetch={false}>{label} endpoint reference</Link>
                      </p>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {dev.length > 0 && (
        <details className="st-more">
          <summary>
            <span>Not supported yet <span className="st-more-count">· {dev.length} banks</span></span>
            <Chevron />
          </summary>
          <div className="ref-disclose">
            <ul className="st-dev">
              {dev.map((r) => (
                <li key={r.bank.id} id={r.bank.id}>
                  <Link href={`/endpoints#${r.bank.id}`} prefetch={false} className="st-dev-link">
                    <span>{r.doc.label}</span>
                    <span>{/^https?:\/\//i.test(r.bank.endpointFormat ?? r.bank.endpoint) ? "Endpoint known" : "No endpoint yet"}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </details>
      )}

      <section className="st-method" aria-labelledby="how-measured">
        <h2 id="how-measured" className="ref-h2">How this is measured</h2>
        <p>
          Every hour, CI sends each bank a fake reference and checks that the error comes back in the shape we expect. A changed shape usually means the bank moved its endpoint. Each bank gets up to 3 attempts a few seconds apart, and the error code of a failure (a reset, a refusal, a timeout, a certificate problem, an HTTP status) is recorded. {vantages(status.runner).length > 1 ? (
            <>The check runs from {vantageFor(status.runner, false)}; banks that only answer Ethiopian networks are probed from {vantageFor(status.runner, true)} instead, when that reading is less than 2 hours old.</>
          ) : (
            <>The check runs from {measuredFromLine(status.runner)}, so banks that only answer Ethiopian networks show as geo-restricted rather than working or down.</>
          )}
        </p>
        <p>
          One failed run marks a bank <strong>degraded</strong>; only two failed runs in a row mark it <strong>down</strong>, and one good run brings it back. When our checker gets no answer at all, the bank shows as <strong>unreachable</strong> rather than down: the problem may be the network between the checker and the bank, not the bank. The last 7 days of runs give each bank its uptime.
        </p>
        <p>
          This is about the endpoints, not about any receipt. <strong>Working</strong> means cheki checks receipts for that bank and its endpoint answered as expected; a receipt only counts as verified when the bank&apos;s own record confirms it. <strong>In development</strong> banks are not checked by cheki yet, whatever their endpoint does.
        </p>
        <p>
          Where the server records them, <strong>real checks</strong> show how often the bank answered cheki&apos;s own verifications, counted per bank per hour: only the bank, the hour and whether it answered, never a reference, an amount, a name or an IP address. For a fresh reading, <code>GET /api/health</code> probes the live banks with the same retries and the same rule (cached for 5 minutes).
        </p>
        <p>
          Raw data: <a href="/status.json" className="ref-link">status.json</a> and <a href="/status-history.json" className="ref-link">status-history.json</a>. Placeholders, error shapes and changelogs per bank: <IntentLink href="/endpoints" className="ref-link">endpoint reference</IntentLink>.
        </p>
      </section>
    </>
  );
}
