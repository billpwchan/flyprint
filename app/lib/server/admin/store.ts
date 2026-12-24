import { flownUse } from "../flown";
import { readdirSync, statSync, statfsSync } from "node:fs";
import { join } from "node:path";
import type { Account, Accounts, Day, Device, Held, LogEntry, LogLine, Profile, Referrer, Run, Sheet, State, Storage } from "../../admin";
import { dayIn } from "../../plan";
import { digest } from "../auth";
import { dataDir, database, now, plainRows } from "../db";
import { atlasFor, carrierFor, placeFor } from "../gazetteer";
import { DAILY_TOTAL } from "../import/claude";
import { linksOf } from "../links";
import { backups, findings, flightsIn, held, keyStates, oldFiles, owners, runs } from "./audit";
import type { Change, Row } from "./record";

// What the admin pages list: accounts, flights, imports, links, storage and
// the log of changes made here.

export function accounts(zone: string | null): Accounts {
  const db = database(), today = dayIn(now(), zone ?? "UTC");
  const list = runs();
  const landed = new Map<string, { flights: number; ahead: number }>();
  const days = new Map<string, Map<string, Day>>();
  const on = (owner: string, at: number) => {
    const own = days.get(owner) ?? days.set(owner, new Map()).get(owner)!;
    const day = dayIn(at, zone ?? "UTC");
    return own.get(day) ?? own.set(day, { day, added: 0, failed: 0, left: 0 }).get(day)!;
  };
  const date = dayIn(now(), "UTC");
  for (const row of db.prepare("SELECT user_id AS owner, COUNT(*) AS flights, SUM(date > ?) AS ahead FROM flights GROUP BY user_id").all(date) as { owner: string; flights: number; ahead: number }[]) landed.set(row.owner, row);
  for (const row of db.prepare("SELECT user_id AS owner, created_at AS at, COUNT(*) AS count FROM flights WHERE import_id IS NULL GROUP BY user_id, created_at").all() as { owner: string; at: number; count: number }[]) on(row.owner, row.at).added += row.count;
  for (const run of list) {
    if (run.outcome === "saved") on(run.owner, run.at).added += run.added;
    else if (run.outcome === "failed") on(run.owner, run.at).failed++;
    else if (run.outcome === "draft") on(run.owner, run.at).left++;
  }
  const extra = new Map((db.prepare("SELECT u.id, u.created_at, u.share, (SELECT MAX(COALESCE(seen_at, created_at)) FROM sessions s WHERE s.user_id = u.id) AS seen, (SELECT COUNT(*) FROM companions c WHERE c.user_id = u.id AND c.status = 'linked') AS links FROM users u").all() as { id: string; created_at: number; share: string | null; seen: number | null; links: number }[]).map((row) => [row.id, row]));
  const people: Account[] = owners().map((owner) => {
    const row = extra.get(owner.id)!;
    return { ...owner, createdAt: row.created_at, seenAt: Math.max(row.seen ?? 0, list.find((run) => run.owner === owner.id && !run.byAdmin)?.at ?? 0) || null, flights: landed.get(owner.id)?.flights ?? 0, ahead: landed.get(owner.id)?.ahead ?? 0, links: row.links, share: row.share, days: [...(days.get(owner.id)?.values() ?? [])].sort((a, b) => (a.day < b.day ? -1 : 1)) };
  });
  const latest = (account: Account) => Math.max(account.createdAt, account.seenAt ?? 0, ...account.days.map((day) => Date.parse(day.day)));
  return { accounts: people.sort((a, b) => latest(b) - latest(a)), today, asOf: now() };
}

export function profile(id: string, zone: string | null): (Profile & { atlas: Sheet["atlas"] }) | null {
  const account = accounts(zone).accounts.find((item) => item.id === id);
  if (!account) return null;
  const flights = held("WHERE user_id = ? ORDER BY date", id);
  const wrong = new Set(flightsIn(findings().open.filter((finding) => finding.kind === "clash" || finding.kind === "speed" || finding.kind === "twins")).map((flight) => flight.id));
  const years = new Map<number, Profile["years"][number]>();
  for (const flight of flights) {
    const start = Date.UTC(flight.year, 0, 1), length = Date.UTC(flight.year + 1, 0, 1) - start;
    const year = years.get(flight.year) ?? years.set(flight.year, { year: flight.year, days: [] }).get(flight.year)!;
    year.days.push({ at: (Date.parse(flight.date) - start) / length, id: flight.id, wrong: wrong.has(flight.id) });
  }
  const sessions = plainRows<Profile["sessions"][number]>(database().prepare("SELECT created_at AS createdAt, seen_at AS seenAt FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(seen_at, created_at) DESC").all(id, now()));
  return {
    account, runs: runs("WHERE user_id = ?", id), sessions, years: [...years.values()].sort((a, b) => a.year - b.year),
    linked: linksOf(id).map((link) => ({ id: link.id, name: link.name, label: link.label, tone: link.tone, shares: link.mine })),
    atlas: atlasFor(flights),
  };
}

const PAGE = 120;
const CONDITION: Record<State, string> = {
  all: "1 = 1",
  ahead: "f.date >= date('now')",
  untimed: "(f.depart = '' OR f.time_source = 'estimated')",
  unnumbered: "f.flight = ''",
  hand: "f.import_id IS NULL",
};
// Words are matched against what a flight shows: its number, date, codes,
// aircraft, whose it is, and the names of its cities and airline.
let namesFor: { codes: string; places: Map<string, string>; carriers: Map<string, string> } | null = null;
function codesNamed(word: string) {
  const db = database();
  const codes = (db.prepare("SELECT origin AS code FROM flights UNION SELECT destination FROM flights").all() as { code: string }[]).map((row) => row.code);
  const lines = (db.prepare("SELECT DISTINCT airline AS code FROM flights").all() as { code: string }[]).map((row) => row.code);
  const key = `${codes.join()}|${lines.join()}`;
  if (namesFor?.codes !== key) namesFor = {
    codes: key,
    places: new Map(codes.map((code) => { const place = placeFor(code); return [code, place ? [...place.city, ...place.name].join(" ").toLowerCase() : ""]; })),
    carriers: new Map(lines.map((code) => [code, carrierFor(code).join(" ").toLowerCase()])),
  };
  // Two letters are an airline's or an airport's code, not the start of a name.
  const holding = (map: Map<string, string>) => word.length < 3 && /[a-z0-9]/.test(word) ? [] : [...map].filter(([, names]) => names.includes(word)).map(([code]) => code);
  return { places: holding(namesFor.places), carriers: holding(namesFor.carriers) };
}

// at: a flight ("owner/id") the first page must reach down to.
export function sheet({ owner = "", query = "", state = "all", offset = 0, at = "" }: { owner?: string; query?: string; state?: State; offset?: number; at?: string }): Sheet {
  const where = [CONDITION[state]], values: (string | number)[] = [];
  if (owner) { where.push("f.user_id = ?"); values.push(owner); }
  for (const word of query.toLowerCase().trim().split(/\s+/).filter(Boolean).slice(0, 6)) {
    const { places, carriers } = codesNamed(word);
    const listed = (column: string, codes: string[]) => codes.length ? ` OR ${column} IN (${codes.map(() => "?").join(", ")})` : "";
    const like = `%${word.replace(/[\\%_]/g, "\\$&")}%`;
    where.push(`(lower(f.flight) LIKE ? ESCAPE '\\' OR f.date LIKE ? ESCAPE '\\' OR lower(f.origin) = ? OR lower(f.destination) = ? OR lower(COALESCE(f.aircraft, '')) LIKE ? ESCAPE '\\' OR lower(u.name) = ?${listed("f.origin", places)}${listed("f.destination", places)}${listed("f.airline", carriers)})`);
    values.push(like, like, word, word, like, word, ...places, ...places, ...carriers);
  }
  const from = `FROM flights f JOIN users u ON u.id = f.user_id WHERE ${where.join(" AND ")}`;
  const db = database();
  const all = db.prepare(`SELECT f.rowid AS at, f.user_id || '/' || f.id AS name ${from} ORDER BY f.date DESC, f.depart DESC, f.id`).all(...values) as { at: number; name: string }[];
  const down = at ? all.findIndex((row) => row.name === at) + 20 : 0;
  const ids = all.slice(offset, offset + Math.max(PAGE, down));
  const found = ids.length ? held(`WHERE rowid IN (${ids.map(() => "?").join(", ")}) ORDER BY date DESC, depart DESC, id`, ...ids.map((row) => row.at)) : [];
  return { flights: found, total: all.length, atlas: atlasFor(found) };
}

export const stateCounts = (owner = "") => Object.fromEntries((Object.keys(CONDITION) as State[]).map((state) =>
  [state, (database().prepare(`SELECT COUNT(*) AS n FROM flights f WHERE ${CONDITION[state]}${owner ? " AND f.user_id = ?" : ""}`).get(...(owner ? [owner] : [])) as { n: number }).n])) as Record<State, number>;

// Everyone who logged the same flight.
export function sameFlights(owner: string, id: string): Held[] {
  return held("WHERE flight != '' AND (date, flight) = (SELECT date, flight FROM flights WHERE user_id = ?1 AND id = ?2) AND NOT (user_id = ?1 AND id = ?2)", owner, id);
}

export function referrers(): Referrer[] {
  const rows = database().prepare("SELECT day, ref, visits, trials, signups FROM arrivals ORDER BY day").all() as { day: string; ref: string; visits: number; trials: number; signups: number }[];
  const byRef = new Map<string, Referrer>();
  for (const { ref, ...day } of rows) {
    const item = byRef.get(ref) ?? byRef.set(ref, { ref, days: [], visits: 0, trials: 0, signups: 0 }).get(ref)!;
    item.days.push(day);
    item.visits += day.visits; item.trials += day.trials; item.signups += day.signups;
  }
  return [...byRef.values()].sort((a, b) => b.visits - a.visits || (a.ref < b.ref ? -1 : 1));
}

function weigh(path: string): { bytes: number; files: number } {
  let bytes = 0, files = 0;
  try {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const at = join(path, entry.name);
      if (entry.isDirectory()) { const inner = weigh(at); bytes += inner.bytes; files += inner.files; }
      else { bytes += statSync(at).size; files++; }
    }
  } catch { /* not there yet */ }
  return { bytes, files };
}

// What a table holds that is never shown: even hashed, these open accounts.
// A change to an account keeps its row, password hash and all; the log page
// shows what moved.
const SECRET = new Set(["password", "token", "changes"]);
const TABLES = ["users", "sessions", "flights", "imports", "companions", "invites", "resets", "names", "usage", "arrivals", "admin_devices", "admin_links", "admin_log", "admin_checked", "key_health", "removed", "facts", "originals"];

export function storage(deviceToken: string | null | undefined, adminId: string): Storage {
  const db = database(), dir = dataDir();
  const top = (() => { try { return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => ({ name: entry.name, bytes: statSync(join(dir, entry.name)).size })); } catch { return []; } })();
  const files = (pattern: RegExp) => { const list = top.filter((file) => pattern.test(file.name)); return { bytes: list.reduce((sum, file) => sum + file.bytes, 0), files: list.length }; };
  const imagery = weigh(join(dir, "imagery")), imageryDb = files(/^imagery/), old = oldFiles();
  const sizes = new Map<string, number>();
  try {
    for (const row of db.prepare("SELECT COALESCE(m.tbl_name, s.name) AS name, SUM(s.pgsize) AS bytes FROM dbstat s LEFT JOIN sqlite_master m ON m.name = s.name GROUP BY 1").all() as { name: string; bytes: number }[]) sizes.set(row.name, row.bytes);
  } catch { /* this build of SQLite keeps no such table */ }
  const disk = (() => { try { const stat = statfsSync(dir); return { free: stat.bavail * stat.bsize, total: stat.blocks * stat.bsize }; } catch { return { free: 0, total: 0 }; } })();
  const own = deviceToken ? digest(deviceToken) : "";
  const devices = (db.prepare("SELECT token, name, created_at AS createdAt, seen_at AS seenAt FROM admin_devices WHERE user_id = ? ORDER BY seen_at DESC").all(adminId) as (Omit<Device, "id" | "here"> & { token: string })[])
    .map(({ token, ...device }) => ({ ...device, id: token.slice(0, 16), here: token === own }));
  return {
    disk,
    parts: [
      { key: "db", ...files(/^waypoint/) },
      { key: "originals", ...weigh(join(dir, "originals")) },
      { key: "backups", ...weigh(join(dir, "backups")) },
      { key: "imagery", bytes: imagery.bytes + imageryDb.bytes, files: imagery.files + imageryDb.files },
      { key: "weather", ...files(/^weather/) },
      { key: "flown", ...files(/^flown/) },
      { key: "old", bytes: old.reduce((sum, file) => sum + file.bytes, 0), files: old.length },
    ],
    tables: TABLES.map((name) => ({ name, rows: (db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get() as { n: number }).n, bytes: sizes.get(name) ?? null })),
    backups: backups().map(({ day, bytes }) => ({ day, bytes })),
    keys: keyStates(),
    usage: usage(),
    quota: DAILY_TOTAL,
    flown: flownUse(),
    devices, old, today: dayIn(now(), "UTC"),
  };
}

export const usage = () => plainRows<Storage["usage"][number]>(database().prepare("SELECT day, calls FROM usage WHERE scope = 'all' ORDER BY day").all());

export function tableRows(name: string, query: string, offset: number) {
  if (!TABLES.includes(name)) return null;
  const db = database();
  const columns = (db.prepare(`SELECT name FROM pragma_table_info(?)`).all(name) as { name: string }[]).map((column) => column.name);
  const shown = columns.filter((column) => !SECRET.has(column));
  const like = `%${query.trim().replace(/[\\%_]/g, "\\$&")}%`;
  const where = query.trim() ? `WHERE ${shown.map((column) => `CAST(${column} AS TEXT) LIKE ?1 ESCAPE '\\'`).join(" OR ")}` : "";
  const values = query.trim() ? [like] : [];
  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM ${name} ${where}`).get(...values) as { total: number };
  // Long values (a draft, the rows of a change) are cut; their length is said.
  const rows = (db.prepare(`SELECT ${shown.map((column) => `CASE WHEN length(${column}) > 400 THEN substr(${column}, 1, 400) || '… (' || length(${column}) || ')' ELSE ${column} END AS ${column}`).join(", ")} FROM ${name} ${where} ORDER BY rowid DESC LIMIT 60 OFFSET ${Math.max(0, Math.floor(offset))}`).all(...values) as Row[])
    .map((row) => columns.map((column) => SECRET.has(column) ? null : row[column]));
  return { columns: columns.map((column) => ({ name: column, secret: SECRET.has(column) })), rows, total };
}

const FIELDS: Record<string, string> = { date: "date", flight: "flight", origin: "origin", destination: "destination", depart: "depart", arrive: "arrive", seat: "seat", cabin: "cabin", km: "km" };
function lineOf({ before, after }: Change): LogLine {
  const row = (after ?? before)!;
  const aircraft = (value: Row | null) => { try { const read = JSON.parse(String(value?.aircraft ?? "null")) as { model?: string; registration?: string } | null; return [read?.model, read?.registration].filter(Boolean).join(" "); } catch { return ""; } };
  const fields = before && after ? Object.entries(FIELDS).flatMap(([column, field]) => before[column] !== after[column] ? [{ field, from: String(before[column] ?? ""), to: String(after[column] ?? "") }] : []) : [];
  if (before && after && aircraft(before) !== aircraft(after)) fields.push({ field: "aircraft", from: aircraft(before), to: aircraft(after) });
  return { kind: !before ? "added" : !after ? "removed" : "changed", date: String(row.date), flight: String(row.flight), origin: String(row.origin), destination: String(row.destination), fields };
}

const LINES = 4;
export function log(limit = 200): LogEntry[] {
  const names = new Map(owners().map((owner) => [owner.id, owner]));
  const rows = database().prepare("SELECT id, at, user_id, action, detail, changes, undone_at FROM admin_log ORDER BY id DESC LIMIT ?").all(limit) as { id: number; at: number; user_id: string | null; action: string; detail: string; changes: string | null; undone_at: number | null }[];
  return rows.map((row) => {
    const detail = JSON.parse(row.detail) as Record<string, unknown>;
    const changes = row.changes ? JSON.parse(row.changes) as Change[] : [];
    const flights = row.action === "account.delete" ? [] : changes.filter((change) => change.table === "flights").map(lineOf);
    return {
      id: row.id, at: row.at, owner: row.user_id && names.has(row.user_id) ? row.user_id : null, name: names.get(row.user_id ?? "")?.name ?? String(detail.name ?? ""), action: row.action, detail,
      lines: flights.slice(0, LINES), more: Math.max(0, flights.length - LINES), can: !!row.changes && !row.undone_at, undoneAt: row.undone_at,
    };
  });
}

export const runDetail = (id: string): { run: Run; rows: unknown[] } | null => {
  const run = runs("WHERE id = ?", id)[0];
  if (!run) return null;
  const { draft } = database().prepare("SELECT draft FROM imports WHERE id = ?").get(id) as { draft: string | null };
  return { run, rows: draft ? JSON.parse(draft) as unknown[] : [] };
};
