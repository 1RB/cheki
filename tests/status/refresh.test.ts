import { readFileSync } from "node:fs";
import { generateKeyPairSync, sign } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALERT_AUDIENCE, REFRESH_AUDIENCE } from "@/lib/status/github-oidc";
import { bundledStatus, loadHistory, loadStatus, STATUS_TAG } from "@/lib/status/source";

const revalidateTag = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidateTag }));

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
function jwt(claims: Record<string, unknown> = {}) {
  const body = `${b64({ alg: "RS256", kid: "k1" })}.${b64({
    iss: "https://token.actions.githubusercontent.com",
    aud: REFRESH_AUDIENCE,
    repository: "1RB/cheki",
    ref: "refs/heads/main",
    workflow_ref: "1RB/cheki/.github/workflows/endpoint-health.yml@refs/heads/main",
    exp: Math.floor(Date.now() / 1000) + 300,
    ...claims,
  })}`;
  return `${body}.${sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url")}`;
}

beforeEach(() => revalidateTag.mockClear());
afterEach(() => vi.unstubAllGlobals());

describe("POST /api/status/refresh", () => {
  const post = async (token?: string) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ keys: [jwk] })));
    const { POST } = await import("@/app/api/status/refresh/route");
    return POST(new NextRequest(REFRESH_AUDIENCE, { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} }));
  };

  it("marks the status data out of date for the health check", async () => {
    expect((await post(jwt())).status).toBe(200);
    expect(revalidateTag.mock.calls).toEqual([[STATUS_TAG, "max"]]);
  });

  it.each([
    ["no token", undefined],
    ["another repository", jwt({ repository: "someone/cheki" })],
    ["another branch", jwt({ ref: "refs/heads/x" })],
    ["a token made for the alert route", jwt({ aud: ALERT_AUDIENCE })],
  ])("does nothing for %s", async (_name, token) => {
    expect((await post(token)).status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});

type Init = RequestInit & { next?: { revalidate?: number; tags?: string[] } };

it("every read of the status branch carries the tag the route refreshes", async () => {
  const fetchMock = vi.fn(async (_url: string, _init?: Init) => new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);
  await loadStatus();
  await loadHistory();
  expect(fetchMock).toHaveBeenCalled();
  for (const [, init] of fetchMock.mock.calls) expect(init?.next?.tags).toEqual([STATUS_TAG]);
});

it("reads once when GitHub answers, and asks for a 5-minute timer when it does not", async () => {
  const timers = (m: ReturnType<typeof vi.fn>) => m.mock.calls.map(([, init]) => (init as Init).next?.revalidate);

  const good = vi.fn(async (_url: string, _init?: Init) => Response.json({ ...bundledStatus, generatedAt: new Date().toISOString() }));
  vi.stubGlobal("fetch", good);
  expect((await loadStatus()).source).toBe("remote");
  expect(timers(good)).toEqual([3600]);

  const down = vi.fn(async (_url: string, _init?: Init) => new Response("busy", { status: 503 }));
  vi.stubGlobal("fetch", down);
  expect((await loadStatus()).source).toBe("bundled");
  expect(await loadHistory()).toBeUndefined();
  expect(timers(down)).toEqual([3600, 300, 3600, 300]);
});

it("/api/health reads GitHub once, so a slow answer leaves time for its probes", async () => {
  const down = vi.fn(async () => new Response("busy", { status: 503 }));
  vi.stubGlobal("fetch", down);
  expect((await loadStatus({ tryAgain: false })).source).toBe("bundled");
  expect(down).toHaveBeenCalledOnce();
  expect(readFileSync("src/app/api/health/route.ts", "utf8")).toContain("loadStatus({ tryAgain: false })");
});

it("/status-history.json leaves the CDN after 5 minutes, since the refresh call may not reach it", async () => {
  const { GET } = await import("@/app/api/status/history/route");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ schemaVersion: 1, windowDays: 7, runs: [] })));
  const res = await GET();
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toContain("s-maxage=300,");
});

it("/status.json is kept for an hour when live, 5 minutes when it is the bundled stand-in", async () => {
  const { GET } = await import("@/app/api/status/route");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...bundledStatus, generatedAt: new Date().toISOString() })));
  expect((await GET()).headers.get("cache-control")).toContain("s-maxage=3600");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 503 })));
  expect((await GET()).headers.get("cache-control")).toContain("s-maxage=300,");
});

it("the workflow calls the route after GitHub's 5-minute file cache has run out", () => {
  const yml = readFileSync(".github/workflows/endpoint-health.yml", "utf8");
  const job = yml.slice(yml.indexOf("\n  refresh:"), yml.indexOf("\n  alert:"));
  expect(job).toContain(`URL: ${REFRESH_AUDIENCE}`);
  expect(Number(/sleep (\d+)/.exec(job)![1])).toBeGreaterThan(300);
});
