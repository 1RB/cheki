/**
 * Checks that a request comes from this repository's own health check.
 *
 * GitHub signs a short-lived token for each workflow run (OIDC). It names the
 * repository, branch and workflow file, so the alert route needs no shared
 * secret: nobody else can get a token that says these things.
 */
import { createPublicKey, verify as verifySignature, type JsonWebKey } from "node:crypto";

const ISSUER = "https://token.actions.githubusercontent.com";
const JWKS_URL = `${ISSUER}/.well-known/jwks`;
export const ALERT_AUDIENCE = "https://cheki.et/api/status/alert";
export const REFRESH_AUDIENCE = "https://cheki.et/api/status/refresh";
const REPOSITORY = "1RB/cheki";
const REF = "refs/heads/main";
const WORKFLOW_REF = `${REPOSITORY}/.github/workflows/endpoint-health.yml@${REF}`;
const MAX_TOKEN = 8192;
const SKEW_S = 60;

type Jwk = JsonWebKey & { kid?: string };

function decode(part: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** GitHub's current signing keys. Fixed URL, never taken from the token. */
async function githubKeys(): Promise<Jwk[]> {
  const resp = await fetch(JWKS_URL, { signal: AbortSignal.timeout(5000), redirect: "error" });
  if (!resp.ok) return [];
  const doc = (await resp.json()) as { keys?: unknown };
  return Array.isArray(doc.keys) ? (doc.keys as Jwk[]) : [];
}

/** True only for an unexpired token GitHub signed for the health check on main. */
export async function isHealthCheckToken(
  token: string,
  now = Date.now(),
  keys: () => Promise<Jwk[]> = githubKeys,
  audience: typeof ALERT_AUDIENCE | typeof REFRESH_AUDIENCE = ALERT_AUDIENCE,
): Promise<boolean> {
  if (!token || token.length > MAX_TOKEN) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const header = decode(parts[0]);
  const claims = decode(parts[1]);
  if (!header || !claims || header.alg !== "RS256" || typeof header.kid !== "string") return false;

  // The cheap checks first, so a made-up token costs no request to GitHub.
  const s = now / 1000;
  if (claims.iss !== ISSUER || claims.aud !== audience) return false;
  if (claims.repository !== REPOSITORY || claims.ref !== REF || claims.workflow_ref !== WORKFLOW_REF) return false;
  if (typeof claims.exp !== "number" || claims.exp < s - SKEW_S) return false;
  if (typeof claims.nbf === "number" && claims.nbf > s + SKEW_S) return false;

  try {
    const jwk = (await keys()).find((k) => k.kid === header.kid && k.kty === "RSA");
    if (!jwk) return false;
    const key = createPublicKey({ key: jwk, format: "jwk" });
    return verifySignature("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"));
  } catch {
    return false;
  }
}
