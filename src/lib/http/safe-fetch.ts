/**
 * The one HTTP client for bank receipt fetches.
 *
 *   - Only allowlisted hosts (see security/hosts.ts), checked on every hop.
 *   - Redirects are followed manually (max 3) so each Location is re-checked.
 *   - One total deadline for the whole request, body included.
 *   - The body is read with a byte cap; past it the stream is cancelled.
 *   - Error messages are fixed strings, so a network error can't be used as a
 *     port-scan oracle.
 *   - TLS is verified normally. The only exception is cert-pin.ts: for two
 *     exact bank hostnames, until 2027-03-01, an expired leaf whose public key
 *     matches a pin (chain, signatures and hostname still checked).
 */
import { assertAllowedUrl, HostNotAllowedError } from "../security/hosts";
import { isPinnedHost, pinActive, pinnedDispatcher, retirePinnedDispatcher } from "./cert-pin";

export const MAX_TEXT_BYTES = 2 * 1024 * 1024; // HTML / JSON receipts
export const MAX_PDF_BYTES = 5 * 1024 * 1024; // PDF receipts
const MAX_REDIRECTS = 3;

export class ResponseTooLargeError extends Error {
  constructor() {
    super("The bank response was larger than expected.");
    this.name = "ResponseTooLargeError";
  }
}

export interface SafeResponse {
  status: number;
  contentType: string;
  body: Buffer;
  url: string;
}

export interface SafeFetchOptions {
  headers?: Record<string, string>;
  timeoutMs: number;
  maxBytes: number;
}

/** Read a fetch Response body into a Buffer, aborting past `maxBytes`. */
export async function readCapped(resp: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(resp.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await resp.body?.cancel().catch(() => {});
    throw new ResponseTooLargeError();
  }
  if (!resp.body) return Buffer.alloc(0);
  const reader = resp.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new ResponseTooLargeError();
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

export async function safeFetch(url: string, opts: SafeFetchOptions): Promise<SafeResponse> {
  const signal = AbortSignal.timeout(opts.timeoutMs);
  let current = url;
  let headers = opts.headers;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertAllowedUrl(current);
    const resp = await fetch(current, {
      headers,
      redirect: "manual",
      signal,
      ...pinnedDispatcherFor(current),
    });
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get("location");
      await resp.body?.cancel().catch(() => {});
      if (!location) {
        return { status: resp.status, contentType: "", body: Buffer.alloc(0), url: current };
      }
      const next = new URL(location, current);
      // Like a browser: credentials never follow a redirect to another
      // origin, even an allowlisted one (ZamZam's Basic header, for one).
      if (headers && next.origin !== new URL(current).origin) headers = withoutCredentials(headers);
      current = next.href;
      continue;
    }
    const body = await readCapped(resp, opts.maxBytes);
    return {
      status: resp.status,
      contentType: resp.headers.get("content-type") || "",
      body,
      url: current,
    };
  }
  throw new Error("Too many redirects.");
}

/**
 * The temporary key-pin dispatcher (cert-pin.ts) for an exact pinned hostname
 * on the default https port, before PIN_END; nothing (Node's normal TLS) for
 * every other URL. Chosen per hop, so a redirect off a pinned host gets normal
 * TLS again. Checked per request: from PIN_END on, the pinned agent is closed
 * and never used again, so a connection it accepted earlier carries nothing.
 */
export function pinnedDispatcherFor(url: string, now: number = Date.now()): { dispatcher?: unknown } {
  const u = new URL(url);
  if (u.protocol !== "https:" || u.port !== "" || !isPinnedHost(u.hostname.toLowerCase())) return {};
  if (!pinActive(now)) {
    retirePinnedDispatcher();
    return {};
  }
  return { dispatcher: pinnedDispatcher() };
}

/** A copy of `headers` without Authorization, Cookie or Proxy-Authorization (any case). */
export function withoutCredentials(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!/^(authorization|proxy-authorization|cookie)$/i.test(k)) out[k] = v;
  }
  return out;
}

/**
 * TLS certificate failures Node reports (on `error.cause.code`). These only
 * pick a clearer fixed message. Seen on 2026-12-02: Hijra's and Rammis'
 * receipt hosts served expired certificates; those two are verified through a
 * temporary key pin until 2027-03-01 (cert-pin.ts), and any expired or
 * unverifiable certificate the pin does not accept still fails with these.
 */
const CERT_EXPIRED_CODES = new Set(["CERT_HAS_EXPIRED"]);
/**
 * Every other certificate-verification code Node reports (OpenSSL's
 * X509_V_ERR_* names, see Node's errors docs; OUT_OF_MEM is left out), plus
 * the hostname mismatch.
 * Connection errors such as ECONNREFUSED or ECONNRESET are not here: those
 * may be transient and stay retryable.
 */
const CERT_INVALID_CODES = new Set([
  "CERT_NOT_YET_VALID",
  "CERT_SIGNATURE_FAILURE",
  "CERT_REVOKED",
  "CERT_UNTRUSTED",
  "CERT_REJECTED",
  "CERT_CHAIN_TOO_LONG",
  "CRL_SIGNATURE_FAILURE",
  "CRL_NOT_YET_VALID",
  "CRL_HAS_EXPIRED",
  "UNABLE_TO_GET_CRL",
  "UNABLE_TO_DECRYPT_CERT_SIGNATURE",
  "UNABLE_TO_DECRYPT_CRL_SIGNATURE",
  "UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY",
  "ERROR_IN_CERT_NOT_BEFORE_FIELD",
  "ERROR_IN_CERT_NOT_AFTER_FIELD",
  "ERROR_IN_CRL_LAST_UPDATE_FIELD",
  "ERROR_IN_CRL_NEXT_UPDATE_FIELD",
  "INVALID_CA",
  "INVALID_PURPOSE",
  "PATH_LENGTH_EXCEEDED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "HOSTNAME_MISMATCH",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

export const CERT_EXPIRED_MESSAGE =
  "The bank's security certificate has expired, so cheki will not connect to it. This is on the bank's side; try again once the bank renews it.";
export const CERT_INVALID_MESSAGE =
  "The bank's security certificate could not be verified, so cheki will not connect to it.";

/** The TLS error code on a fetch failure (undici puts it on `cause`), if any. */
function tlsCode(e: unknown): string | undefined {
  const cause = e instanceof Error ? (e as Error & { cause?: unknown }).cause : undefined;
  for (const x of [cause, e]) {
    const code = x && typeof x === "object" ? (x as { code?: unknown }).code : undefined;
    if (typeof code === "string" && (CERT_EXPIRED_CODES.has(code) || CERT_INVALID_CODES.has(code))) return code;
  }
  return undefined;
}

/** True when the fetch failed on the bank's TLS certificate (a retry will not help). */
export function isCertificateError(e: unknown): boolean {
  return tlsCode(e) !== undefined;
}

/**
 * True when the secure connection was never set up because the server spoke
 * plain HTTP on its HTTPS port. The request was never sent, so asking again
 * cannot count as a second view of the receipt.
 */
export function isPlainHttpOnTls(e: unknown): boolean {
  let cur: unknown = e;
  for (let depth = 0; depth < 4 && cur && typeof cur === "object"; depth++) {
    const o = cur as { code?: unknown; cause?: unknown };
    if (o.code === "ERR_SSL_WRONG_VERSION_NUMBER") return true;
    cur = o.cause;
  }
  return false;
}

/** Timeout codes Node's fetch (undici) and its sockets put on an error or its `cause`. */
const TIMEOUT_CODES = new Set(["UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "ETIMEDOUT"]);

/**
 * True when a fetch failed because a deadline passed: our own (an aborted
 * signal) or one inside undici. A connect timeout reaches us as
 * `TypeError: fetch failed` with the timeout on `cause`, so the cause chain is
 * read too (a few levels, the same chain probe.ts classifies).
 */
export function isTimeoutError(e: unknown): boolean {
  let cur: unknown = e;
  for (let depth = 0; depth < 4 && cur && typeof cur === "object"; depth++) {
    const o = cur as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown };
    if (o.name === "TimeoutError" || o.name === "AbortError") return true;
    if (typeof o.code === "string" && TIMEOUT_CODES.has(o.code)) return true;
    if (depth === 0 && typeof o.message === "string" && /timeout/i.test(o.message)) return true;
    cur = o.cause;
  }
  return false;
}

/** Fixed, non-leaky description of a fetch failure. */
export function describeFetchError(e: unknown): string {
  if (e instanceof HostNotAllowedError) return e.message;
  if (e instanceof ResponseTooLargeError) return e.message;
  const tls = tlsCode(e);
  if (tls) return CERT_EXPIRED_CODES.has(tls) ? CERT_EXPIRED_MESSAGE : CERT_INVALID_MESSAGE;
  if (isTimeoutError(e)) {
    return "The bank did not answer in time.";
  }
  return "Could not connect to the bank.";
}
