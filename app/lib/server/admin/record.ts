import type { DatabaseSync } from "node:sqlite";
import { database, now, transaction, whenOpened } from "../db";

// Every change made from the admin pages is written down with the rows as
// they were before and after, so the log can say what changed and put it
// back. One mechanism for all of them: compare the rows concerned before and
// after the work.

export type Row = Record<string, string | number | null>;
export type Change = { table: Table; before: Row | null; after: Row | null };
export type Table = "users" | "sessions" | "imports" | "flights" | "companions" | "arrivals";

// In the order rows are put back: what others point at comes first.
const SHAPES: Record<Table, { key: string[]; where: string }> = {
  users: { key: ["id"], where: "id = ?1" },
  sessions: { key: ["token"], where: "user_id = ?1" },
  imports: { key: ["id"], where: "user_id = ?1" },
  flights: { key: ["user_id", "id"], where: "user_id = ?1" },
  companions: { key: ["user_id", "companion_id"], where: "user_id = ?1 OR companion_id = ?1" },
  arrivals: { key: ["day", "ref"], where: "?1 IS NOT NULL" },
};
const ORDER = Object.keys(SHAPES) as Table[];
const KEEP_DAYS = 30;
// A deleted account is gone from the backups in a week; its copy here goes with them.
const KEEP_DELETED_DAYS = 7;

type Snapshot = Map<Table, Map<string, Row>>;
const keyOf = (table: Table, row: Row) => SHAPES[table].key.map((column) => row[column]).join("\u0000");
const same = (a: Row, b: Row) => Object.keys(a).every((column) => a[column] === b[column]);

function snapshot(tables: Table[], userId: string): Snapshot {
  const db = database();
  return new Map(tables.map((table) => [table, new Map((db.prepare(`SELECT * FROM ${table} WHERE ${SHAPES[table].where}`).all(userId) as Row[]).map((row) => [keyOf(table, row), row]))]));
}

function changesSince(before: Snapshot, userId: string): Change[] {
  const after = snapshot([...before.keys()], userId);
  const changes: Change[] = [];
  for (const [table, rows] of before) {
    const now = after.get(table)!;
    for (const [key, row] of rows) {
      const current = now.get(key);
      if (!current) changes.push({ table, before: row, after: null });
      else if (!same(row, current)) changes.push({ table, before: row, after: current });
    }
    for (const [key, row] of now) if (!rows.has(key)) changes.push({ table, before: null, after: row });
  }
  return changes;
}

function writeDown(entry: { userId: string | null; action: string; detail?: Record<string, unknown> }, changes: Change[]) {
  if (!changes.length) return;
  database().prepare("INSERT INTO admin_log (at, user_id, action, detail, changes) VALUES (?, ?, ?, ?, ?)")
    .run(now(), entry.userId, entry.action, JSON.stringify(entry.detail ?? {}), JSON.stringify(changes));
}

// Something done that leaves nothing to put back.
export const noted = (userId: string | null, action: string, detail: Record<string, unknown> = {}) =>
  database().prepare("INSERT INTO admin_log (at, user_id, action, detail) VALUES (?, ?, ?, ?)").run(now(), userId, action, JSON.stringify(detail));

// The entries written since a point, so the page can offer to undo what it just did.
export const lastEntry = () => (database().prepare("SELECT COALESCE(MAX(id), 0) AS id FROM admin_log").get() as { id: number }).id;
export const entriesSince = (id: number) => (database().prepare("SELECT id FROM admin_log WHERE id > ? AND changes IS NOT NULL ORDER BY id").all(id) as { id: number }[]).map((row) => row.id).join(",");
export const LOG_HEADER = "x-flyprint-log";

export function recorded<T>(entry: { userId: string | null; action: string; detail?: Record<string, unknown> }, tables: Table[], work: () => T): T {
  const before = snapshot(tables, entry.userId ?? "");
  const result = work();
  writeDown(entry, changesSince(before, entry.userId ?? ""));
  return result;
}

// Puts the rows back as they were before these entries, the latest first, or
// changes nothing at all when one of the rows has moved on since. Entries put
// back already are passed over.
export function undo(ids: number[]): "undone" | "gone" | "changed" {
  const find = database().prepare("SELECT id, changes FROM admin_log WHERE id = ? AND changes IS NOT NULL AND undone_at IS NULL");
  const entries = [...new Set(ids)].sort((a, b) => b - a).map((id) => find.get(id) as { id: number; changes: string } | undefined).filter((entry) => !!entry);
  if (!entries.length) return "gone";
  try {
    return transaction((db) => {
      for (const entry of entries) {
        putBack(db, JSON.parse(entry.changes) as Change[]);
        // The copy of a deleted account is needed no longer once it is back.
        db.prepare("UPDATE admin_log SET undone_at = ?, changes = CASE WHEN action = 'account.delete' THEN NULL ELSE changes END WHERE id = ?").run(now(), entry.id);
      }
      return "undone";
    });
  } catch (error) {
    if (!(error instanceof Moved)) console.error("undo failed:", error instanceof Error ? error.message : error);
    return "changed";
  }
}

function putBack(db: DatabaseSync, list: Change[]) {
  const changes = list.sort((a, b) => ORDER.indexOf(a.table) - ORDER.indexOf(b.table));
  const match = (table: Table) => SHAPES[table].key.map((column) => `${column} = ?`).join(" AND ");
  const keys = (table: Table, row: Row) => SHAPES[table].key.map((column) => row[column]);
  for (const { table, before, after } of changes) {
    const row = (after ?? before)!;
    const current = db.prepare(`SELECT * FROM ${table} WHERE ${match(table)}`).get(...keys(table, row)) as Row | undefined;
    if (after ? !current || !same(after, current) : current) throw new Moved();
  }
  for (const { table, before, after } of [...changes].reverse()) if (!before) db.prepare(`DELETE FROM ${table} WHERE ${match(table)}`).run(...keys(table, after!));
  const here = db.prepare("SELECT 1 FROM users WHERE id = ?");
  for (const { table, before, after } of changes) {
    if (!before) continue;
    // Someone they were linked with has closed their account since.
    if (table === "companions" && !(here.get(before.user_id) && here.get(before.companion_id))) continue;
    const columns = Object.keys(before);
    if (after) db.prepare(`UPDATE ${table} SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE ${match(table)}`).run(...columns.map((column) => before[column]), ...keys(table, before));
    else db.prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...columns.map((column) => before[column]));
  }
}
class Moved extends Error {}

// What an account leaves here goes with it: entries about an account that no
// longer exists, except the one that says it was deleted from these pages
// and still holds it. One put back and then closed by its owner goes too.
export function tidyLog() {
  const db = database(), day = 86_400_000;
  db.prepare("DELETE FROM admin_log WHERE user_id IS NOT NULL AND NOT (action = 'account.delete' AND undone_at IS NULL) AND user_id NOT IN (SELECT id FROM users)").run();
  db.prepare("UPDATE admin_log SET changes = NULL, detail = '{}' WHERE action = 'account.delete' AND at < ?").run(now() - KEEP_DELETED_DAYS * day);
  db.prepare("UPDATE admin_log SET changes = NULL WHERE at < ?").run(now() - KEEP_DAYS * day);
}
whenOpened(() => {
  tidyLog();
  setInterval(() => { try { tidyLog(); } catch (error) { console.error("admin log sweep failed", error); } }, 3_600_000).unref();
});
