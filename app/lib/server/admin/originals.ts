import { database, now } from "../db";
import { originalData, originalResponse } from "../originals";
import { runs } from "./audit";

// Someone's file, opened by the admin. Each opening is written down, once an
// hour for the same file.
export async function openOriginal(id: string, position: number, adminId: string) {
  const [run] = runs("WHERE id = ?", id);
  const file = run && Number.isInteger(position) ? await originalData(id, position) : null;
  if (!file) return null;
  if (run.owner !== adminId) {
    const db = database(), detail = JSON.stringify({ run: id, file: position + 1 });
    if (!db.prepare("SELECT 1 FROM admin_log WHERE action = 'import.open' AND user_id = ? AND detail = ? AND at > ?").get(run.owner, detail, now() - 3_600_000))
      db.prepare("INSERT INTO admin_log (at, user_id, action, detail) VALUES (?, ?, 'import.open', ?)").run(now(), run.owner, detail);
  }
  return originalResponse(file);
}
