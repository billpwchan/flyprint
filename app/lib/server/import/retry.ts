import { accountUi } from "../../copy-account";
import type { Locale } from "../../i18n";
import { userById } from "../auth";
import { database, now, whenOpened } from "../db";
import { importOf } from "../imports";
import { mailConfigured, sendMail } from "../mail";
import { modelAvailable } from "./claude";
import { readAgain } from "./desk";
import { OURS, type SourceReport } from "./types";

// A read that failed on this side (the service was down, the day's reads were
// used up, the server restarted) is run again by itself, less and less often,
// and its owner hears of it once there is something to check.

const MINUTE = 60_000, HOUR = 60 * MINUTE;
const WAITS = [10 * MINUTE, HOUR, 6 * HOUR, 24 * HOUR];
const MOST = 12;
// A file that takes the server down with it is not tried for long.
const MOST_HERE = 2;

type Row = { id: string; user_id: string; created_at: number; sources: string; tries: number; tried_at: number | null };
export function dueImport(): Row | null {
  const rows = database().prepare(`SELECT id, user_id, created_at, sources, tries, tried_at FROM imports
    WHERE status IN ('ready', 'failed') AND (draft IS NULL OR draft = '[]') AND tries < ? AND EXISTS (SELECT 1 FROM originals WHERE import_id = imports.id) ORDER BY COALESCE(tried_at, created_at)`).all(MOST) as Row[];
  return rows.find((row) => {
    const { sources, error } = JSON.parse(row.sources) as { sources: SourceReport[]; error?: string };
    const here = !!error && OURS.has(error), away = sources.some((source) => source.error && OURS.has(source.error));
    if (!here && !away) return false;
    if (here ? row.tries >= MOST_HERE : !modelAvailable()) return false;
    return now() - (row.tried_at ?? row.created_at) >= WAITS[Math.min(row.tries, WAITS.length - 1)];
  }) ?? null;
}

let running = false;
export async function retryDue() {
  if (running) return;
  running = true;
  try {
    const row = dueImport();
    if (!row) return;
    // Counted before it runs: a read that never returns was still a try.
    database().prepare("UPDATE imports SET tries = tries + 1, tried_at = ? WHERE id = ?").run(now(), row.id);
    const read = readAgain(row.user_id, row.id);
    // Not even begun: someone else's files are being read.
    if (read === "busy" || read === "site_busy") database().prepare("UPDATE imports SET tries = ?, tried_at = ? WHERE id = ?").run(row.tries, row.tried_at, row.id);
    if (typeof read === "string") return;
    await read.finished;
    await tell(row.user_id, read.id);
  } finally { running = false; }
}

// One letter an import, and only when it holds something new.
export async function tell(userId: string, id: string) {
  const user = userById(userId), item = importOf(userId, id);
  if (!user || user.guest || !mailConfigured() || item?.status !== "ready") return false;
  const count = item.rows.filter((row) => row.state !== "duplicate" && row.state !== "cancelled").length;
  if (!count || !database().prepare("UPDATE imports SET told_at = ? WHERE id = ? AND told_at IS NULL").run(now(), id).changes) return false;
  const locale = (item.locale in accountUi ? item.locale : "zh-Hans") as Locale, words = accountUi[locale].import.mail;
  return sendMail({ to: user.email, subject: words.subject, text: words.body(String(count), `${process.env.FLYPRINT_ORIGIN}/import?id=${id}`) });
}

whenOpened(() => { setInterval(() => { retryDue().catch((error) => console.error("read again failed:", error)); }, 5 * MINUTE).unref(); });
