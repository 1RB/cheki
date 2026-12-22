/**
 * Temporary public-key pins for bank receipt hosts whose certificate has
 * expired but is otherwise valid.
 *
 * On 2026-12-02 Hijra's (receipt.hijradigital.com, since 2026-11-10) and
 * Rammis' (invoice.rammisbank.et, since 2026-11-22) receipt hosts served
 * expired certificates. Node rejects them with CERT_HAS_EXPIRED, so cheki
 * could not verify any receipt from either bank.
 *
 * For these two exact hostnames only, and only until PIN_END, a connection
 * whose ONLY problem is an expired leaf is accepted when the leaf's public
 * key is the key we saw on 2026-12-02. Everything else is still checked:
 *
 *   - the chain must verify, signature by signature, up to a root in Node's
 *     bundled CA store, and every certificate above the leaf must be in date;
 *   - the leaf must match the hostname (tls.checkServerIdentity);
 *   - the leaf must be usable for a TLS server: an extended key usage, when
 *     present, has to include serverAuth (a clientAuth-only leaf fails);
 *   - the leaf's SHA-256 SubjectPublicKeyInfo hash must equal the pin, so only
 *     the holder of the bank's private key can pass;
 *   - after PIN_END the pin is ignored and an expired certificate fails again,
 *     and safeFetch stops sending requests through the pinned agent at all
 *     (pinActive), so a connection opened before the cutoff carries nothing
 *     after it.
 *
 * A certificate Node accepts normally (the bank renewed it) passes exactly as
 * it would without the pin, so the pin stops mattering once the bank renews.
 * No other host ever goes through this agent: safeFetch only uses it for a
 * pinned hostname, and the connector refuses any other.
 */
import { X509Certificate, createHash } from "node:crypto";
import * as tls from "node:tls";
import { Agent, buildConnector } from "undici";

/**
 * Hard end of every pin below (UTC). Remove this file after it passes.
 * Moved from 2027-01-01 on 2026-12-22: both hosts still served the same
 * expired certificates, with the same keys.
 */
export const PIN_END = new Date("2027-03-01T00:00:00Z");

/** Exact hostname -> base64 SHA-256 of the leaf's DER SubjectPublicKeyInfo. */
export const EXPIRED_CERT_PINS: Readonly<Record<string, string>> = Object.freeze({
  // CN=*.hijradigital.com, Sectigo DV R36, notAfter 2026-11-10.
  // hex 41fa50587f0fe8d38ccccf96d38b44779a3dd41da44585097cae7288ec340a9d
  "receipt.hijradigital.com": "QfpQWH8P6NOMzM+W04tEd5o91B2kRYUJfK5yiOw0Cp0=",
  // CN=*.rammisbank.et, RapidSSL TLS RSA CA G1, notAfter 2026-11-22.
  // hex 1132656aefb7113c7daa83bfd79df3f9a687cc741db22ffc8ab605ae7b5deafd
  "invoice.rammisbank.et": "ETJlau+3ETx9qoO/153z+aaHzHQdsi/8irYFrntd6v0=",
});

export function isPinnedHost(hostname: string): boolean {
  return Object.prototype.hasOwnProperty.call(EXPIRED_CERT_PINS, hostname);
}

/** True while the pins may still be used (before PIN_END). */
export function pinActive(now: number = Date.now()): boolean {
  return now < PIN_END.getTime();
}

/** OID of the TLS server authentication extended key usage. */
export const SERVER_AUTH_OID = "1.3.6.1.5.5.7.3.1";
/** OID of anyExtendedKeyUsage. */
const ANY_EKU_OID = "2.5.29.37.0";

/**
 * Whether a certificate may be used for a TLS server. No extended key usage
 * extension means no restriction; when it is present it must list serverAuth
 * (or anyExtendedKeyUsage). Node's own check reports INVALID_PURPOSE for this,
 * but it reports one error per connection, so for an expired leaf the purpose
 * is checked again here.
 */
export function allowsServerAuth(cert: X509Certificate): boolean {
  // Node >= 23.5 names it extKeyUsage; keyUsage is the older name for the same list.
  const eku = (cert as X509Certificate & { extKeyUsage?: string[] }).extKeyUsage ?? cert.keyUsage;
  if (eku === undefined || eku === null) return true;
  return eku.includes(SERVER_AUTH_OID) || eku.includes(ANY_EKU_OID);
}

export interface PinInput {
  /** The exact hostname that was connected to. */
  hostname: string;
  /** socket.authorized: Node's own verification passed. */
  authorized: boolean;
  /** socket.authorizationError when not authorized. */
  authorizationError?: string | null;
  /** base64 SHA-256 of the leaf's DER SPKI. */
  spkiSha256?: string;
  /** The chain verified up to a trusted root with only the leaf out of date. */
  chainOk: boolean;
  /** tls.checkServerIdentity passed for the hostname. */
  hostnameOk: boolean;
  /** The leaf may be used for a TLS server (allowsServerAuth). */
  purposeOk: boolean;
  now: Date;
}

export type PinDecision =
  | { allow: true; via: "normal" | "pin" }
  | { allow: false; code: string };

/**
 * Pure decision for one TLS connection made through the pinned agent.
 * `code` on a rejection is the TLS error code the fetch fails with, so the
 * existing fixed messages in safe-fetch.ts (expired / could not be verified)
 * still apply.
 */
export function decidePinnedConnection(i: PinInput): PinDecision {
  if (!isPinnedHost(i.hostname)) return { allow: false, code: i.authorizationError || "ERR_TLS_CERT_ALTNAME_INVALID" };
  // Node accepted it on its own (chain, dates, and hostname): nothing to relax.
  if (i.authorized) return { allow: true, via: "normal" };
  const code = i.authorizationError || "UNABLE_TO_VERIFY_LEAF_SIGNATURE";
  if (code !== "CERT_HAS_EXPIRED") return { allow: false, code };
  if (!(i.now.getTime() < PIN_END.getTime())) return { allow: false, code };
  if (!i.hostnameOk) return { allow: false, code: "ERR_TLS_CERT_ALTNAME_INVALID" };
  if (i.purposeOk !== true) return { allow: false, code: "INVALID_PURPOSE" };
  if (!i.chainOk) return { allow: false, code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" };
  if (!i.spkiSha256 || i.spkiSha256 !== EXPIRED_CERT_PINS[i.hostname]) return { allow: false, code };
  return { allow: true, via: "pin" };
}

/** base64 SHA-256 of a certificate's DER SubjectPublicKeyInfo. */
export function spkiSha256(cert: X509Certificate): string {
  const der = cert.publicKey.export({ type: "spki", format: "der" });
  return createHash("sha256").update(der).digest("base64");
}

let trustedRoots: X509Certificate[] | null = null;
function roots(): X509Certificate[] {
  if (!trustedRoots) {
    trustedRoots = [];
    for (const pem of tls.rootCertificates) {
      try {
        trustedRoots.push(new X509Certificate(pem));
      } catch {
        /* skip an unparsable root */
      }
    }
  }
  return trustedRoots;
}

function inDate(c: X509Certificate, now: Date): boolean {
  return new Date(c.validFrom).getTime() <= now.getTime() && now.getTime() <= new Date(c.validTo).getTime();
}

function signedBy(child: X509Certificate, issuer: X509Certificate): boolean {
  try {
    return child.checkIssued(issuer) && child.verify(issuer.publicKey);
  } catch {
    return false;
  }
}

/**
 * Re-verify a presented chain ourselves: every signature up to a root in
 * Node's bundled CA store, every certificate above the leaf in date, the
 * leaf already valid (notBefore passed) and its only date problem being
 * notAfter, and the leaf usable for a TLS server (allowsServerAuth). Node
 * reports a single authorizationError per connection, so CERT_HAS_EXPIRED
 * alone does not prove expiry was the only failure; this walk is what does.
 */
export function verifyChainIgnoringLeafExpiry(chain: X509Certificate[], now: Date): boolean {
  if (chain.length === 0) return false;
  const leaf = chain[0];
  if (new Date(leaf.validFrom).getTime() > now.getTime()) return false;
  if (leaf.ca) return false;
  if (!allowsServerAuth(leaf)) return false;
  const trusted = roots();
  let current = leaf;
  for (let depth = 0; depth < 8; depth++) {
    if (depth > 0 && !inDate(current, now)) return false;
    // Signed directly by (or identical to) a trusted root: done.
    if (depth > 0 && trusted.some((r) => r.fingerprint256 === current.fingerprint256)) return true;
    const root = trusted.find((r) => signedBy(current, r));
    if (root) return inDate(root, now);
    const next = chain[depth + 1];
    if (!next || !next.ca || !signedBy(current, next)) return false;
    current = next;
  }
  return false;
}

/** The presented chain, leaf first, as X509Certificate objects. */
function peerChain(socket: tls.TLSSocket): X509Certificate[] {
  const out: X509Certificate[] = [];
  const seen = new Set<string>();
  let c: tls.DetailedPeerCertificate | undefined = socket.getPeerCertificate(true);
  while (c && c.raw && out.length < 10) {
    const x = new X509Certificate(c.raw);
    if (seen.has(x.fingerprint256)) break;
    seen.add(x.fingerprint256);
    out.push(x);
    c = c.issuerCertificate;
  }
  return out;
}

function tlsError(code: string): Error {
  return Object.assign(new Error("TLS certificate rejected"), { code });
}

/** Inspect a connected socket and decide; exported for the live check only. */
export function decideSocket(hostname: string, socket: tls.TLSSocket, now = new Date()): PinDecision {
  if (!isPinnedHost(hostname)) return { allow: false, code: "ERR_TLS_CERT_ALTNAME_INVALID" };
  if (socket.authorized) return decidePinnedConnection({ hostname, authorized: true, chainOk: true, hostnameOk: true, purposeOk: true, now });
  const authorizationError = String(socket.authorizationError ?? "");
  // Only compute the expensive parts when they can change the answer.
  if (authorizationError !== "CERT_HAS_EXPIRED" || !pinActive(now.getTime())) {
    return decidePinnedConnection({ hostname, authorized: false, authorizationError, chainOk: false, hostnameOk: false, purposeOk: false, now });
  }
  let chain: X509Certificate[] = [];
  try {
    chain = peerChain(socket);
  } catch {
    chain = [];
  }
  const peer = socket.getPeerCertificate();
  const hostnameOk = !!peer && tls.checkServerIdentity(hostname, peer) === undefined;
  return decidePinnedConnection({
    hostname,
    authorized: false,
    authorizationError,
    spkiSha256: chain[0] ? spkiSha256(chain[0]) : undefined,
    purposeOk: !!chain[0] && allowsServerAuth(chain[0]),
    chainOk: verifyChainIgnoringLeafExpiry(chain, now),
    hostnameOk,
    now,
  });
}

let pinnedAgent: Agent | null = null;

/**
 * Close the pinned agent and every connection it holds (from PIN_END on, or
 * in tests). The next pinnedDispatcher() call builds a fresh one.
 */
export function retirePinnedDispatcher(): void {
  const agent = pinnedAgent;
  pinnedAgent = null;
  if (agent) void agent.destroy().catch(() => {});
}

/**
 * The undici dispatcher used for pinned hostnames only, and only while
 * pinActive(): safeFetch checks that for every request, so after PIN_END no
 * request (not even one reusing an open connection) goes through it. Node's own chain check
 * runs as usual; it reports instead of aborting (the one place cheki sets
 * rejectUnauthorized to false), and decideSocket destroys every connection
 * it does not accept before a byte of the request is written.
 */
export function pinnedDispatcher(): Agent {
  if (pinnedAgent) return pinnedAgent;
  const base = buildConnector({ rejectUnauthorized: false, maxCachedSessions: 0 });
  pinnedAgent = new Agent({
    connect: (opts, cb) => {
      const hostname = String(opts.hostname || "").toLowerCase();
      if (opts.protocol !== "https:" || !isPinnedHost(hostname)) {
        cb(tlsError("ERR_TLS_CERT_ALTNAME_INVALID"), null);
        return;
      }
      // SNI and the identity check use the exact pinned hostname.
      base({ ...opts, servername: hostname }, (err, socket) => {
        if (err || !socket) {
          cb(err ?? tlsError("UNABLE_TO_VERIFY_LEAF_SIGNATURE"), null);
          return;
        }
        const decision = decideSocket(hostname, socket as tls.TLSSocket);
        if (!decision.allow) {
          socket.destroy();
          cb(tlsError(decision.code), null);
          return;
        }
        cb(null, socket);
      });
    },
  });
  return pinnedAgent;
}
