/**
 * The Telegram text for a bank going down or coming back. The request names
 * banks by id and gives an error code; every word in the message is ours.
 */
export const WATCHED_BANKS: Record<string, string> = {
  cbe: "CBE",
  telebirr: "Telebirr",
  mpesa: "M-Pesa",
  cbebirr: "CBE Birr",
  boa: "Bank of Abyssinia",
  awash: "Awash Bank",
  dashen: "Dashen Bank",
};

export interface AlertRequest {
  down: { id: string; code: string }[];
  back: string[];
  test: boolean;
}

/** Reads the request body; unknown banks and malformed codes are refused. Null when nothing valid is asked for. */
export function parseAlert(body: unknown): AlertRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { down = [], back = [], test = false } = body as { down?: unknown; back?: unknown; test?: unknown };
  if (!Array.isArray(down) || !Array.isArray(back) || typeof test !== "boolean") return null;
  const known = (id: unknown): id is string => typeof id === "string" && Object.hasOwn(WATCHED_BANKS, id);
  const okDown = down.every((d) => d && typeof d === "object" && known(d.id) && typeof d.code === "string" && /^[A-Z0-9_]{1,40}$/.test(d.code));
  if (!okDown || !back.every(known)) return null;
  if (!test && down.length + back.length === 0) return null;
  return { down, back, test };
}

export function alertText(a: AlertRequest): string {
  const lines: string[] = [];
  if (a.test) lines.push("Test from cheki: bank alerts work.");
  for (const { id, code } of a.down) {
    const name = WATCHED_BANKS[id];
    // HTTP_* and SHAPE_CHANGED: the bank answered, but not as before.
    const changed = code.startsWith("HTTP_4") || code === "SHAPE_CHANGED";
    lines.push(
      `🔴 ${name} is down (${code})`,
      changed ? `${name} changed how it answers. We may need to fix cheki.` : `cheki can't get an answer. Usually ${name}'s side.`,
    );
  }
  for (const id of a.back) lines.push(`🟢 ${WATCHED_BANKS[id]} is working again`);
  if (a.down.length) lines.push("https://cheki.et/status");
  return lines.join("\n");
}
