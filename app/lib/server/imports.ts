import { database, newId, now, transaction, whenOpened } from "./db";
import { insertRecords, KEEP_REMOVED, remove, restore } from "./flights";
import { dropOriginals, originalsOf, type Original } from "./originals";
import { matchOf, type Existing } from "./import/normalize";
import type { Change, DraftRow, Fields, SourceReport } from "./import/types";

// An import is a draft until the reader saves it; saved, its flights carry
// its id, so the whole import can be taken back.

export type ImportStatus = "reading" | "ready" | "failed" | "saved" | "undone" | "discarded";
export type Progress = { stage: "reading" | "extracting" | "naming" | "checking"; done: number; total: number };
// found: flights waiting in the draft. kept: how many of its files are still here.
export type ImportSummary = { id: string; createdAt: number; status: ImportStatus; sources: SourceReport[]; found: number; left: number; added: number; updated: number; removed: number; error: string | null; kept: number; asked: boolean; back: boolean };

// A saved import keeps the flights it changed or removed as they were, so taking it back restores them.
type FlightRow = { id: string; date: string; flight: string; origin: string; destination: string; import_id: string | null; depart: string; arrive: string; arrival_day_offset: number; duration_minutes: number; time_source: string; seat: string; cabin: string } & Record<string, unknown>;
// after: what the update wrote, so undo takes back only what is still its own.
type Undo = { updated: { before: FlightRow; after: FlightRow }[]; removed: FlightRow[] };
const REVERTIBLE = ["depart", "arrive", "arrival_day_offset", "duration_minutes", "time_source", "seat", "cabin", "date", "flight", "airline", "operation", "origin", "destination", "km", "aircraft", "note"] as const;
const SET = REVERTIBLE.map((field) => `${field} = ?`).join(", ");
// The times and what follows from them go back together or not at all, and so do the two ends.
const GROUPS: (readonly (typeof REVERTIBLE)[number][])[] = [["depart", "arrive", "arrival_day_offset", "duration_minutes", "time_source"], ["seat"], ["cabin"], ["date"], ["flight", "airline", "operation"], ["origin", "destination", "km"], ["aircraft"], ["note"]];

// The reader's flights as the importer compares against them.
export const existingOf = (userId: string) => database()
  .prepare("SELECT id, date, flight, origin, destination, depart, arrive, arrival_day_offset AS arrivalDayOffset, duration_minutes AS durationMinutes, seat, cabin, aircraft, note FROM flights WHERE user_id = ?")
  .all(userId) as Existing[];
// undoneAt: when a saved import was taken back; for a month it can be put in again.
// rest: the import its unfinished rows went into when it was saved.
type Meta = { sources: SourceReport[]; error?: string | null; undo?: Undo; undoneAt?: number; taken?: string[]; rest?: string };

const progress = new Map<string, Progress>();
export const setProgress = (id: string, value: Progress) => progress.set(id, value);

type Row = { id: string; user_id: string; created_at: number; status: ImportStatus; sources: string; draft: string | null; added: number; locale: string; asked_at: number | null };
// logged: the flights in the log now, for what is still left to be checked.
const summaryOf = (row: Row, logged?: Existing[]): ImportSummary => {
  const meta = JSON.parse(row.sources) as Meta;
  const kept = originalsOf(row.id).length;
  const rows = row.status === "ready" && row.draft ? JSON.parse(row.draft) as DraftRow[] : [], found = rows.length, left = logged ? openRows(rows, logged).length : found;
  return { id: row.id, createdAt: row.created_at, status: row.status, sources: meta.sources, found, left, kept, asked: row.asked_at !== null, added: row.added, updated: meta.undo?.updated.length ?? 0, removed: meta.undo?.removed.length ?? 0, error: meta.error ?? null, back: row.status === "undone" && (meta.undoneAt ?? 0) > now() - KEEP_REMOVED };
};

// An import the server was reading when it stopped will never finish; one that
// was being read again goes back to what it had. The files it had not got to
// say so, and whether they are still here.
const FELL = "status = CASE WHEN draft IS NULL OR draft = '[]' THEN 'failed' ELSE 'ready' END";
whenOpened(() => {
  const db = database(), fell = db.prepare(`UPDATE imports SET ${FELL}, sources = ? WHERE id = ?`);
  for (const { id, sources } of db.prepare("SELECT id, sources FROM imports WHERE status = 'reading'").all() as { id: string; sources: string }[]) {
    const meta = JSON.parse(sources) as Meta, kept = new Set(originalsOf(id).map((original) => original.position));
    meta.sources.forEach((source, position) => { if (!source.format && !source.error) source.error = kept.has(position) ? "interrupted" : "gone_file"; });
    fell.run(JSON.stringify({ ...meta, error: "interrupted" }), id);
  }
});

export function startImport(userId: string, sources: SourceReport[], { byAdmin = false, locale }: { byAdmin?: boolean; locale: string }) {
  const id = newId("i_");
  database().prepare("INSERT INTO imports (id, user_id, created_at, status, sources, draft, added, by_admin, locale) VALUES (?, ?, ?, 'reading', ?, NULL, 0, ?, ?)").run(id, userId, now(), JSON.stringify({ sources }), byAdmin ? 1 : 0, locale);
  progress.set(id, { stage: "reading", done: 0, total: sources.length });
  return id;
}

// Reading again: what was found stays in the draft until the new read is done.
export function reopenImport(id: string, sources: SourceReport[]) {
  database().prepare("UPDATE imports SET status = 'reading', sources = ? WHERE id = ?").run(JSON.stringify({ sources }), id);
  progress.set(id, { stage: "reading", done: 0, total: sources.length });
}

export function askAbout(userId: string, id: string, note: string): number | null {
  const at = now();
  return database().prepare("UPDATE imports SET asked_at = ?, note = ?, told_at = NULL WHERE id = ? AND user_id = ? AND status IN ('ready', 'failed', 'saved') AND EXISTS (SELECT 1 FROM originals WHERE import_id = imports.id)").run(at, note || null, id, userId).changes ? at : null;
}

// The latest draft of the last month that holds flights nobody has saved.
export function draftWaiting(userId: string) {
  const drafts = database().prepare("SELECT id, draft FROM imports WHERE user_id = ? AND status = 'ready' AND json_valid(draft) AND created_at > ? ORDER BY created_at DESC LIMIT 10").all(userId, now() - 30 * 86_400_000) as { id: string; draft: string }[];
  if (!drafts.length) return null;
  const logged = existingOf(userId);
  for (const { id, draft } of drafts) {
    const count = openRows(JSON.parse(draft) as DraftRow[], logged).length;
    if (count) return { id, count };
  }
  return null;
}
// Rows already logged, or cancelled, are nobody's to check; nor are those the
// same file, read again later, has brought in since.
const openRows = (rows: DraftRow[], logged: Existing[]) => rows.filter((row) => row.state !== "duplicate" && row.state !== "cancelled" && !(row.state === "new" && matchOf(row.fields, logged)?.likely === false));

export const busy = (userId: string) => !!database().prepare("SELECT 1 FROM imports WHERE user_id = ? AND status = 'reading'").get(userId);

export function finishImport(id: string, sources: SourceReport[], rows: DraftRow[]) {
  database().prepare("UPDATE imports SET status = 'ready', sources = ?, draft = ? WHERE id = ? AND status = 'reading'").run(JSON.stringify({ sources }), JSON.stringify(rows), id);
  progress.delete(id);
}

export function failImport(id: string, sources: SourceReport[], error: string) {
  database().prepare(`UPDATE imports SET ${FELL}, sources = ? WHERE id = ?`).run(JSON.stringify({ sources, error }), id);
  progress.delete(id);
}

function rowOf(userId: string, id: string) {
  return database().prepare("SELECT * FROM imports WHERE id = ? AND user_id = ?").get(id, userId) as Row | undefined;
}

export function importOf(userId: string, id: string) {
  const row = rowOf(userId, id);
  if (!row) return null;
  return { ...summaryOf(row), rest: restOf(userId, row), locale: row.locale, originals: originalsOf(id) as Original[], rows: row.draft ? JSON.parse(row.draft) as DraftRow[] : [], progress: progress.get(id) ?? null };
}

// What a saved import could not take in and is still waiting to be put right.
function restOf(userId: string, row: Row) {
  const id = (JSON.parse(row.sources) as Meta).rest, rest = id ? rowOf(userId, id) : undefined;
  return rest?.status === "ready" ? { id: rest.id, count: summaryOf(rest).found } : null;
}

export function importsOf(userId: string, limit = 20): ImportSummary[] {
  const rows = database().prepare("SELECT * FROM imports WHERE user_id = ? AND status NOT IN ('discarded') ORDER BY created_at DESC LIMIT ?").all(userId, limit) as Row[];
  const logged = rows.some((row) => row.status === "ready") ? existingOf(userId) : [];
  return rows.map((row) => summaryOf(row, logged));
}

export function draftOf(userId: string, id: string) {
  const row = rowOf(userId, id);
  return row?.status === "ready" && row.draft ? JSON.parse(row.draft) as DraftRow[] : null;
}

export function saveDraft(userId: string, id: string, rows: DraftRow[]) {
  database().prepare("UPDATE imports SET draft = ? WHERE id = ? AND user_id = ? AND status = 'ready'").run(JSON.stringify(rows), id, userId);
}

type Records = Parameters<typeof insertRecords>[1];
export type Update = { id: string; record: Records[number]; changes: Change[] };

export function commitImport(userId: string, id: string, rows: DraftRow[], records: Records, updates: Update[] = [], removals: string[] = []) {
  return transaction((db) => {
    // Two saves at once: only the first finds the draft still ready.
    const claimed = Number(db.prepare("UPDATE imports SET status = 'saved' WHERE id = ? AND user_id = ? AND status = 'ready'").run(id, userId).changes);
    if (!claimed) return null;
    // Checked once more inside the write, against the log and against each other.
    const logged = db.prepare("SELECT date, flight, origin, destination FROM flights WHERE user_id = ?").all(userId) as { date: string; flight: string; origin: string; destination: string }[];
    const fresh: typeof records = [];
    for (const record of records) {
      if (matchOf(record, logged)?.likely === false) continue;
      fresh.push(record);
      logged.push(record);
    }
    const added = insertRecords(userId, fresh, id);
    const undo: Undo = { updated: [], removed: [] };
    const read = db.prepare("SELECT * FROM flights WHERE user_id = ? AND id = ?");
    const write = db.prepare(`UPDATE flights SET ${SET}, updated_at = ? WHERE user_id = ? AND id = ?`);
    const touched = new Set<string>();
    for (const { id: flightId, record, changes } of updates) {
      const before = read.get(userId, flightId) as FlightRow | undefined;
      if (!before || touched.has(flightId)) continue;
      touched.add(flightId);
      const changed = new Set(changes.map((change) => change.field));
      const next: Record<string, unknown> = { ...before };
      // Moved to another day or route, the flight still takes the times it has, if it has them.
      const moved = changed.has("date") || changed.has("origin") || changed.has("destination");
      if (changed.has("depart") || changed.has("arrive") || (moved && record.depart && record.arrive) || (moved && !before.depart && !before.arrive)) Object.assign(next, { depart: record.depart, arrive: record.arrive, arrival_day_offset: record.arrivalDayOffset, duration_minutes: record.durationMinutes, time_source: record.timeSource });
      if (changed.has("seat")) next.seat = record.seat;
      if (changed.has("cabin")) next.cabin = record.cabin;
      if (changed.has("date")) next.date = record.date;
      if (changed.has("flight")) Object.assign(next, { flight: record.flight, airline: record.airline });
      // Who really flew it belongs to the number and day it was read with.
      if (changed.has("date") || (changed.has("flight") && before.flight)) next.operation = null;
      if (changed.has("origin") || changed.has("destination")) Object.assign(next, { origin: record.origin, destination: record.destination, km: record.km });
      if (changed.has("aircraft") && record.aircraft) next.aircraft = JSON.stringify(record.aircraft);
      if (changed.has("note")) next.note = record.note || null;
      write.run(...REVERTIBLE.map((field) => next[field] as string | number | null), now(), userId, flightId);
      undo.updated.push({ before, after: read.get(userId, flightId) as FlightRow });
    }
    const drop = db.prepare("DELETE FROM flights WHERE user_id = ? AND id = ?");
    for (const flightId of removals) {
      const before = read.get(userId, flightId) as FlightRow | undefined;
      if (!before || touched.has(flightId)) continue;
      touched.add(flightId);
      drop.run(userId, flightId);
      undo.removed.push(before);
    }
    // A flight short of its day or an airport is not dropped with the rest of the draft: it waits in one of its own.
    const left = rows.filter((row) => row.state === "problem");
    let rest: { id: string; count: number } | null = null;
    if (left.length) {
      rest = { id: newId("i_"), count: left.length };
      const parent = db.prepare("SELECT sources, by_admin, locale FROM imports WHERE id = ?").get(id) as { sources: string; by_admin: number; locale: string };
      const from = new Set(left.flatMap((row) => row.sources)), sources = (JSON.parse(parent.sources) as Meta).sources.filter((source) => from.has(source.name)).map((source) => ({ name: source.name, size: source.size, format: source.format, flights: left.filter((row) => row.sources.includes(source.name)).length, error: null }));
      db.prepare("INSERT INTO imports (id, user_id, created_at, status, sources, draft, added, by_admin, locale) VALUES (?, ?, ?, 'ready', ?, ?, 0, ?, ?)").run(rest.id, userId, now(), JSON.stringify({ sources }), JSON.stringify(left), parent.by_admin, parent.locale);
    }
    db.prepare("UPDATE imports SET added = ?, draft = ?, sources = json_set(sources, '$.undo', json(?), '$.rest', ?) WHERE id = ? AND user_id = ?").run(added, JSON.stringify(rest ? rows.filter((row) => row.state !== "problem") : rows), JSON.stringify(undo), rest?.id ?? null, id, userId);
    return { added, updated: undo.updated.length, removed: undo.removed.length, ...(rest ? { rest } : {}) };
  });
}

const COLUMNS = ["user_id", "id", "date", "flight", "airline", "origin", "destination", "depart", "arrive", "arrival_day_offset", "duration_minutes", "time_source", "km", "seat", "cabin", "note", "aircraft", "operation", "import_id", "created_at", "updated_at"] as const;

// Takes back a saved import's flights, or drops a draft.
export function withdrawImport(userId: string, id: string) {
  const row = rowOf(userId, id);
  if (!row) return null;
  return transaction((db) => {
    if (row.status === "saved") {
      const mine = db.prepare("SELECT id FROM flights WHERE user_id = ? AND import_id = ?").all(userId, id) as { id: string }[];
      const taken = mine.filter((flight) => remove(userId, flight.id)).map((flight) => flight.id), removed = taken.length;
      const undo = (JSON.parse(row.sources) as Meta).undo;
      let restored = 0, reverted = 0;
      if (undo) {
        const read = db.prepare("SELECT * FROM flights WHERE user_id = ? AND id = ?");
        const revert = db.prepare(`UPDATE flights SET ${SET}, updated_at = ? WHERE user_id = ? AND id = ?`);
        // What another import changed again keeps that value, and that import
        // inherits what came before this one, so undoing it later goes all the way back.
        const others = (db.prepare("SELECT id, sources FROM imports WHERE user_id = ? AND status = 'saved' AND id != ?").all(userId, id) as { id: string; sources: string }[])
          .map((other) => ({ id: other.id, meta: JSON.parse(other.sources) as Meta, dirty: false }));
        const handDown = (flightId: string, group: readonly (typeof REVERTIBLE)[number][], from: FlightRow, to: FlightRow) => {
          for (const other of others) {
            const rows = [...(other.meta.undo?.updated ?? []).map((entry) => entry.before), ...(other.meta.undo?.removed ?? [])];
            for (const held of rows) {
              if (held?.id !== flightId || !group.every((field) => held[field] === from[field])) continue;
              for (const field of group) (held as Record<string, unknown>)[field] = to[field];
              other.dirty = true;
            }
          }
        };
        for (const entry of undo.updated) {
          if (!("after" in entry) || !entry.after) continue;
          const { before, after } = entry;
          const current = read.get(userId, before.id) as FlightRow | undefined;
          const next: Record<string, unknown> = { ...current };
          for (const group of GROUPS) {
            if (current && group.every((field) => current[field] === after[field])) for (const field of group) next[field] = before[field];
            else handDown(before.id, group, after, before);
          }
          if (!current || REVERTIBLE.every((field) => next[field] === current[field])) continue;
          revert.run(...REVERTIBLE.map((field) => (next[field] ?? null) as string | number | null), now(), userId, before.id);
          reverted++;
        }
        const keep = db.prepare("UPDATE imports SET sources = ? WHERE user_id = ? AND id = ?");
        for (const other of others) if (other.dirty) keep.run(JSON.stringify(other.meta), userId, other.id);
        // A removed flight comes back unless the import that added it was undone
        // since, or the same flight is in the log again.
        const logged = db.prepare("SELECT date, flight, origin, destination FROM flights WHERE user_id = ?").all(userId) as { date: string; flight: string; origin: string; destination: string }[];
        const statusOf = db.prepare("SELECT status FROM imports WHERE user_id = ? AND id = ?");
        const putBack = db.prepare(`INSERT INTO flights (${COLUMNS.join(", ")}) VALUES (${COLUMNS.map(() => "?").join(", ")}) ON CONFLICT (user_id, id) DO NOTHING`);
        for (const before of undo.removed) {
          const origin = before.import_id ? (statusOf.get(userId, before.import_id) as { status: string } | undefined)?.status : null;
          if (origin === "undone" || matchOf(before, logged)?.likely === false) continue;
          restored += Number(putBack.run(...COLUMNS.map((column) => (before[column] ?? null) as string | number | null)).changes);
          logged.push(before);
        }
      }
      db.prepare("UPDATE imports SET status = 'undone', sources = json_set(sources, '$.undoneAt', ?, '$.taken', json(?)) WHERE id = ?").run(now(), JSON.stringify(taken), id);
      // What it left to be finished goes with it, and comes back with it.
      const rest = (JSON.parse(row.sources) as Meta).rest;
      if (rest) db.prepare("UPDATE imports SET status = 'discarded' WHERE id = ? AND user_id = ? AND status = 'ready'").run(rest, userId);
      return { status: "undone" as const, removed, restored, reverted };
    }
    if (row.status === "ready" || row.status === "failed") {
      db.prepare("UPDATE imports SET status = 'discarded', draft = NULL WHERE id = ?").run(id);
      dropOriginals(id);
      return { status: "discarded" as const, removed: 0 };
    }
    return null;
  });
}

// An import taken back by mistake, in again: its flights, and the changes it
// had made wherever nothing else has touched them since.
export function returnImport(userId: string, id: string) {
  const row = rowOf(userId, id);
  if (!row || !summaryOf(row).back) return null;
  return transaction((db) => {
    db.prepare("UPDATE imports SET status = 'saved', sources = json_remove(sources, '$.undoneAt', '$.taken') WHERE id = ?").run(id);
    const rest = (JSON.parse(row.sources) as Meta).rest;
    if (rest) db.prepare("UPDATE imports SET status = 'ready' WHERE id = ? AND user_id = ? AND status = 'discarded' AND draft IS NOT NULL").run(rest, userId);
    const { undo, taken } = JSON.parse(row.sources) as Meta;
    // Not a flight the reader had deleted by hand before; imports undone earlier did not note which were theirs.
    const gone = taken ?? (db.prepare("SELECT id FROM removed WHERE user_id = ? AND json_extract(flight, '$.import_id') = ?").all(userId, id) as { id: string }[]).map((flight) => flight.id);
    const added = gone.filter((flight) => restore(userId, flight) === "ok").length;
    const read = db.prepare("SELECT * FROM flights WHERE user_id = ? AND id = ?");
    const write = db.prepare(`UPDATE flights SET ${SET}, updated_at = ? WHERE user_id = ? AND id = ?`);
    for (const { before, after } of undo?.updated ?? []) {
      const current = read.get(userId, before.id) as FlightRow | undefined;
      if (!current || !after) continue;
      const next: Record<string, unknown> = { ...current };
      for (const group of GROUPS) if (group.every((field) => (current[field] ?? null) === (before[field] ?? null))) for (const field of group) next[field] = after[field];
      write.run(...REVERTIBLE.map((field) => (next[field] ?? null) as string | number | null), now(), userId, before.id);
    }
    for (const before of undo?.removed ?? []) remove(userId, before.id);
    return { added };
  });
}

// seen: the state the reader was shown, so the save does only what they saw.
// same: whether the row is the logged flight it was put beside.
export type Edit = { key: string; include: boolean; fields: Partial<Fields>; seen?: DraftRow["state"]; same?: boolean };
