import { NextRequest, NextResponse } from "next/server";
import { sendTelegramMessage } from "@/lib/contribute";
import { readTextCapped } from "@/lib/http/read-body";
import { alertText, parseAlert } from "@/lib/status/alert";
import { isHealthCheckToken } from "@/lib/status/github-oidc";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const reply = (ok: boolean, status: number) =>
  NextResponse.json({ success: ok }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * POST /api/status/alert
 *
 * The health check on GitHub calls this when a major bank goes down or comes
 * back, and it is passed on to the maintainers' Telegram chat (the one
 * /api/contribute uses). Only a token GitHub signed for that workflow on main
 * is accepted; see src/lib/status/github-oidc.ts.
 */
export async function POST(request: NextRequest) {
  const auth = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "");
  if (!auth || !(await isHealthCheckToken(auth[1]))) return reply(false, 401);

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CONTRIB_CHAT_ID;
  if (!token || !chatId) return reply(false, 503);

  let alert;
  try {
    alert = parseAlert(JSON.parse(await readTextCapped(request, 4096)));
  } catch {
    alert = null;
  }
  if (!alert) return reply(false, 400);

  const sent = await sendTelegramMessage(token, chatId, alertText(alert)).catch(() => false);
  return reply(sent, sent ? 200 : 502);
}
