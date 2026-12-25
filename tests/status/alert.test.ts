import { readFileSync } from "node:fs";
import { generateKeyPairSync, sign } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { alertText, parseAlert, WATCHED_BANKS } from "@/lib/status/alert";
import { ALERT_AUDIENCE, isHealthCheckToken } from "@/lib/status/github-oidc";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };
const keys = async () => [jwk];
const good = () => ({
  iss: "https://token.actions.githubusercontent.com",
  aud: ALERT_AUDIENCE,
  repository: "1RB/cheki",
  ref: "refs/heads/main",
  workflow_ref: "1RB/cheki/.github/workflows/endpoint-health.yml@refs/heads/main",
  exp: Math.floor(Date.now() / 1000) + 300,
});
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
function jwt(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}, key = privateKey) {
  const body = `${b64({ alg: "RS256", kid: "k1", ...header })}.${b64({ ...good(), ...claims })}`;
  return `${body}.${sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
}

describe("isHealthCheckToken", () => {
  it("accepts the health check on main", async () => {
    expect(await isHealthCheckToken(jwt(), Date.now(), keys)).toBe(true);
  });

  it.each([
    ["another repository", { repository: "someone/cheki" }],
    ["another branch", { ref: "refs/heads/x" }],
    ["a pull request", { ref: "refs/pull/1/merge" }],
    ["another workflow", { workflow_ref: "1RB/cheki/.github/workflows/ci.yml@refs/heads/main" }],
    ["another audience", { aud: "https://example.com" }],
    ["another issuer", { iss: "https://example.com" }],
    ["an expired token", { exp: Math.floor(Date.now() / 1000) - 600 }],
    ["no expiry", { exp: undefined }],
  ])("refuses %s", async (_n, claims) => {
    expect(await isHealthCheckToken(jwt(claims), Date.now(), keys)).toBe(false);
  });

  it("refuses a token signed by someone else, an unsigned one, and junk", async () => {
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    expect(await isHealthCheckToken(jwt({}, {}, other), Date.now(), keys)).toBe(false);
    expect(await isHealthCheckToken(jwt({}, { alg: "none" }), Date.now(), keys)).toBe(false);
    expect(await isHealthCheckToken(jwt({}, { kid: "k2" }), Date.now(), keys)).toBe(false);
    for (const t of ["", "a.b.c", "x", "a".repeat(9000)]) expect(await isHealthCheckToken(t, Date.now(), keys)).toBe(false);
  });

  it("asks GitHub for keys only when the claims fit", async () => {
    const spy = vi.fn(keys);
    await isHealthCheckToken(jwt({ repository: "someone/cheki" }), Date.now(), spy);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("alert text", () => {
  it("says what happened in our own words", () => {
    const text = alertText(parseAlert({ down: [{ id: "cbe", code: "HTTP_403" }, { id: "awash", code: "ETIMEDOUT" }], back: ["boa"] })!);
    expect(text).toContain("🔴 CBE is down (HTTP_403)\nCBE changed how it answers. We may need to fix cheki.");
    expect(text).toContain("🔴 Awash Bank is down (ETIMEDOUT)\ncheki can't get an answer. Usually Awash Bank's side.");
    expect(text).toContain("🟢 Bank of Abyssinia is working again");
  });

  it.each([null, [], {}, { down: [] }, { down: [{ id: "nope", code: "X" }] }, { down: [{ id: "cbe", code: "hi there" }] }, { back: ["toString"] }, { down: "cbe" }])("refuses %j", (b) => {
    expect(parseAlert(b)).toBeNull();
  });

  it("the script watches the same banks", () => {
    const script = readFileSync(".github/scripts/outage-alert.sh", "utf8");
    expect(JSON.parse(/^WATCHED='(.+)'$/m.exec(script)![1])).toEqual(Object.keys(WATCHED_BANKS));
  });
});

describe("POST /api/status/alert", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const post = async (token: string | null, body: unknown) => {
    const { POST } = await import("@/app/api/status/alert/route");
    return POST(new NextRequest(ALERT_AUDIENCE, { method: "POST", body: JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} }));
  };
  const stub = () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "T");
    vi.stubEnv("TELEGRAM_CONTRIB_CHAT_ID", "42");
    const fn = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => Response.json(String(url).includes("jwks") ? { keys: [jwk] } : { ok: true }));
    vi.stubGlobal("fetch", fn);
    return fn;
  };

  it("sends one Telegram message for the health check", async () => {
    const fn = stub();
    expect((await post(jwt(), { down: [{ id: "cbe", code: "HTTP_403" }] })).status).toBe(200);
    const sent = fn.mock.calls.filter(([u]) => String(u).includes("api.telegram.org"));
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String(sent[0][1]?.body))).toMatchObject({ chat_id: "42", text: expect.stringContaining("CBE is down") });
  });

  it("sends nothing without a valid token or a valid body", async () => {
    const fn = stub();
    expect((await post(null, { test: true })).status).toBe(401);
    expect((await post(jwt({ ref: "refs/heads/x" }), { test: true })).status).toBe(401);
    expect((await post(jwt(), { down: [{ id: "x", code: "y" }] })).status).toBe(400);
    expect(fn.mock.calls.some(([u]) => String(u).includes("api.telegram.org"))).toBe(false);
  });
});
