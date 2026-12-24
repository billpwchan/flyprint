import { database } from "./db";
import { serviceFindings } from "./admin/audit";

let written = 0;

// What someone outside should be told about: no model key works, no backup
// was made in a day and a half, the disk is nearly full, or the database
// cannot be written.
export function serviceState(): { ok: boolean; failing: string[] } {
  const failing: string[] = [];
  try {
    const db = database();
    const now = Date.now();
    if (now - written > 300_000) {
      db.prepare("INSERT INTO facts (key, value) VALUES ('health', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(String(now));
      written = now;
    }
    for (const finding of serviceFindings()) {
      if (finding.kind === "key" ? !finding.covered : true) failing.push(finding.kind);
    }
  } catch { failing.push("database"); }
  return { ok: !failing.length, failing: [...new Set(failing)] };
}
