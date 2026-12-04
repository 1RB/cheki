import { describe, expect, it } from "vitest";
import { X509Certificate } from "node:crypto";
import {
  allowsServerAuth,
  decidePinnedConnection,
  EXPIRED_CERT_PINS,
  isPinnedHost,
  pinActive,
  PIN_END,
  verifyChainIgnoringLeafExpiry,
  type PinInput,
} from "@/lib/http/cert-pin";
import { LEAF_CLIENT_AUTH_ONLY, LEAF_NO_EKU, LEAF_SERVER_AUTH } from "../fixtures/eku-certs";

const HIJRA = "receipt.hijradigital.com";
const RAMMIS = "invoice.rammisbank.et";
const BEFORE_END = new Date("2026-12-02T12:00:00Z");

/** An expired-but-otherwise-valid connection to `hostname` presenting its pinned key. */
function expired(hostname: string, over: Partial<PinInput> = {}): PinInput {
  return {
    hostname,
    authorized: false,
    authorizationError: "CERT_HAS_EXPIRED",
    spkiSha256: EXPIRED_CERT_PINS[hostname],
    chainOk: true,
    hostnameOk: true,
    purposeOk: true,
    now: BEFORE_END,
    ...over,
  };
}

describe("temporary key pin for expired bank certificates", () => {
  it("pins exactly the two hosts, with the keys seen on 2026-12-02, until 2027-01-01", () => {
    expect(Object.keys(EXPIRED_CERT_PINS).sort()).toEqual([RAMMIS, HIJRA].sort());
    const hex = (b: string) => Buffer.from(b, "base64").toString("hex");
    expect(hex(EXPIRED_CERT_PINS[HIJRA])).toBe("41fa50587f0fe8d38ccccf96d38b44779a3dd41da44585097cae7288ec340a9d");
    expect(hex(EXPIRED_CERT_PINS[RAMMIS])).toBe("1132656aefb7113c7daa83bfd79df3f9a687cc741db22ffc8ab605ae7b5deafd");
    expect(PIN_END.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(isPinnedHost("hijradigital.com")).toBe(false);
    expect(isPinnedHost("x.receipt.hijradigital.com")).toBe(false);
    expect(isPinnedHost("toString")).toBe(false);
  });

  it("allows a pinned host whose only failure is expiry and whose key matches the pin", () => {
    expect(decidePinnedConnection(expired(HIJRA))).toEqual({ allow: true, via: "pin" });
    expect(decidePinnedConnection(expired(RAMMIS))).toEqual({ allow: true, via: "pin" });
  });

  it("rejects a different key on a pinned host's expired certificate", () => {
    const d = decidePinnedConnection(expired(HIJRA, { spkiSha256: EXPIRED_CERT_PINS[RAMMIS] }));
    expect(d).toEqual({ allow: false, code: "CERT_HAS_EXPIRED" });
    expect(decidePinnedConnection(expired(RAMMIS, { spkiSha256: undefined })).allow).toBe(false);
  });

  it("rejects an expired certificate on any other host, even with a pinned key", () => {
    for (const hostname of ["example.com", "hijradigital.com", "evil.rammisbank.et", "RECEIPT.HIJRADIGITAL.COM"]) {
      expect(decidePinnedConnection(expired(hostname, { spkiSha256: EXPIRED_CERT_PINS[HIJRA] })).allow).toBe(false);
    }
  });

  it("rejects a pinned host with any other verification failure", () => {
    for (const code of ["DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_NOT_YET_VALID"]) {
      expect(decidePinnedConnection(expired(HIJRA, { authorizationError: code }))).toEqual({ allow: false, code });
    }
    expect(decidePinnedConnection(expired(HIJRA, { authorizationError: null })).allow).toBe(false);
    // Expired, but the leaf does not match the hostname, or the chain does not verify to a trusted root.
    expect(decidePinnedConnection(expired(HIJRA, { hostnameOk: false }))).toEqual({ allow: false, code: "ERR_TLS_CERT_ALTNAME_INVALID" });
    expect(decidePinnedConnection(expired(RAMMIS, { chainOk: false }))).toEqual({ allow: false, code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" });
  });

  it("rejects an expired leaf whose extended key usage does not allow a TLS server", () => {
    // Node reports one authorizationError per connection, so CERT_HAS_EXPIRED
    // can hide a clientAuth-only leaf: the purpose is checked separately.
    expect(decidePinnedConnection(expired(HIJRA, { purposeOk: false }))).toEqual({ allow: false, code: "INVALID_PURPOSE" });
    expect(decidePinnedConnection(expired(RAMMIS, { purposeOk: undefined as unknown as boolean })).allow).toBe(false);
  });

  it("allowsServerAuth: no EKU or one listing serverAuth passes; a clientAuth-only EKU fails", () => {
    expect(allowsServerAuth(new X509Certificate(LEAF_SERVER_AUTH))).toBe(true);
    expect(allowsServerAuth(new X509Certificate(LEAF_NO_EKU))).toBe(true);
    expect(allowsServerAuth(new X509Certificate(LEAF_CLIENT_AUTH_ONLY))).toBe(false);
    // The chain walk refuses such a leaf before looking any further.
    expect(verifyChainIgnoringLeafExpiry([new X509Certificate(LEAF_CLIENT_AUTH_ONLY)], new Date(Date.now() + 86_400_000))).toBe(false);
  });

  it("pinActive is true strictly before PIN_END", () => {
    expect(pinActive(PIN_END.getTime() - 1)).toBe(true);
    expect(pinActive(PIN_END.getTime())).toBe(false);
  });

  it("rejects after the pin's end date", () => {
    expect(decidePinnedConnection(expired(HIJRA, { now: PIN_END }))).toEqual({ allow: false, code: "CERT_HAS_EXPIRED" });
    expect(decidePinnedConnection(expired(RAMMIS, { now: new Date("2027-03-01T00:00:00Z") })).allow).toBe(false);
    expect(decidePinnedConnection(expired(RAMMIS, { now: new Date("2026-12-31T23:59:59Z") })).allow).toBe(true);
  });

  it("passes a normally valid certificate through untouched (bank renewed), with or without the pin", () => {
    const renewed = expired(HIJRA, { authorized: true, authorizationError: null, spkiSha256: "other" });
    expect(decidePinnedConnection(renewed)).toEqual({ allow: true, via: "normal" });
    expect(decidePinnedConnection({ ...renewed, now: new Date("2028-01-01T00:00:00Z") })).toEqual({ allow: true, via: "normal" });
  });
});
