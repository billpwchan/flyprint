import { database, newId, now, transaction, whenOpened } from "./db";
import { matchOf } from "./import/normalize";
import type { FlightRecord } from "./records";

const INSERT = `INSERT INTO flights (user_id, id, date, flight, airline, origin, destination, depart, arrive, arrival_day_offset, duration_minutes, time_source, km, seat, cabin, note, aircraft, operation, import_id, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (user_id, id) DO NOTHING`;

export function insertRecords(userId: string, records: FlightRecord[], importId: string | null) {
  const statement = database().prepare(INSERT);
  const time = now();
  let added = 0;
  for (const record of records) {
    const result = statement.run(
      userId, record.id || newId("f_"), record.date, record.flight, record.airline, record.origin, record.destination,
      record.depart, record.arrive, record.arrivalDayOffset, record.durationMinutes, record.timeSource, record.km,
      record.seat, record.cabin, record.note || null, record.aircraft ? JSON.stringify(record.aircraft) : null, record.operation ? JSON.stringify(record.operation) : null,
      importId, time, time,
    );
    added += Number(result.changes);
  }
  return added;
}

// A deleted flight stays for a month where only its owner can put it back.
export const KEEP_REMOVED = 30 * 86_400_000;
const COLUMNS = ["id", "date", "flight", "airline", "origin", "destination", "depart", "arrive", "arrival_day_offset", "duration_minutes", "time_source", "km", "seat", "cabin", "note", "aircraft", "operation", "import_id", "created_at"] as const;

export const sweepRemoved = () => void database().prepare("DELETE FROM removed WHERE at < ?").run(now() - KEEP_REMOVED);
whenOpened(() => {
  const run = () => { try { sweepRemoved(); } catch (error) { console.error("removed flights not swept:", error); } };
  run();
  setInterval(run, 3_600_000).unref();
});

export const deleteFlight = (userId: string, id: string) => transaction(() => remove(userId, id));

// Inside a transaction of the caller's.
export function remove(userId: string, id: string) {
  const db = database(), row = db.prepare(`SELECT ${COLUMNS.join(", ")} FROM flights WHERE user_id = ? AND id = ?`).get(userId, id);
  if (!row) return false;
  db.prepare("DELETE FROM flights WHERE user_id = ? AND id = ?").run(userId, id);
  db.prepare("INSERT INTO removed (user_id, id, flight, at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, id) DO UPDATE SET flight = excluded.flight, at = excluded.at").run(userId, id, JSON.stringify(row), now());
  return true;
}

// Back exactly as it was, unless it has been logged again meanwhile. The import it came with may be gone since: then it
// is simply the reader's own.
export const restoreFlight = (userId: string, id: string) => transaction(() => restore(userId, id));

export function restore(userId: string, id: string): "ok" | "duplicate" | "not_found" {
  const db = database(), kept = db.prepare("SELECT flight FROM removed WHERE user_id = ? AND id = ? AND at >= ?").get(userId, id, now() - KEEP_REMOVED) as { flight: string } | undefined;
  if (!kept) return "not_found";
  const row = JSON.parse(kept.flight) as Record<(typeof COLUMNS)[number], string | number | null>;
  const logged = db.prepare("SELECT date, flight, origin, destination FROM flights WHERE user_id = ?").all(userId) as { date: string; flight: string; origin: string; destination: string }[];
  if (matchOf(row as (typeof logged)[number], logged)?.likely === false) return "duplicate";
  const live = row.import_id && db.prepare("SELECT 1 FROM imports WHERE id = ? AND user_id = ? AND status = 'saved'").get(row.import_id, userId);
  if (!live) row.import_id = null;
  const back = db.prepare(`INSERT INTO flights (user_id, ${COLUMNS.join(", ")}, updated_at) VALUES (?, ${COLUMNS.map(() => "?").join(", ")}, ?) ON CONFLICT (user_id, id) DO NOTHING`).run(userId, ...COLUMNS.map((column) => row[column] ?? null), now());
  db.prepare("DELETE FROM removed WHERE user_id = ? AND id = ?").run(userId, id);
  return Number(back.changes) > 0 ? "ok" : "not_found";
}

export function flightCount(userId: string) {
  return (database().prepare("SELECT COUNT(*) AS n FROM flights WHERE user_id = ?").get(userId) as { n: number }).n;
}
