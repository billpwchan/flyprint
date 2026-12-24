import { readdirSync, statSync, statfsSync } from "node:fs";
import { join } from "node:path";
import type { Finding, Held, Inbox, Join, KeyState, OldFile, Outcome, Owner, Run, Source } from "../../admin";
import type { Aircraft, Flight, FlightOperation, TimeSource } from "../../data";
import { dataDir, database, now, plainRows } from "../db";
import { airport, atlasFor, distanceKm } from "../gazetteer";
import { KEY_NAMES } from "../import/claude";
import { departureOf, landingOf } from "../landing";
import { isClock } from "../time";

// What needs the site's owner, worked out from what is stored: the service
// itself, people who could not get their flights in, flights that cannot be
// right, and leftovers. Each rule is strict enough to be worth reading: on
// the first real archives (794 flights) nine groups of flights came out, and
// every one was a genuine mistake or a rebooking.

const DAY = 86_400_000;
const parse = <T,>(value: string | null): T | undefined => { if (!value) return undefined; try { return JSON.parse(value) as T; } catch { return undefined; } };

type FlightRow = {
  user_id: string; id: string; date: string; flight: string; airline: string; origin: string; destination: string; depart: string; arrive: string;
  arrival_day_offset: number; duration_minutes: number; time_source: string; km: number; seat: string; cabin: string;
  aircraft: string | null; operation: string | null; import_id: string | null; created_at: number; updated_at: number;
};

export function heldOf(row: FlightRow): Held {
  const flight: Held = {
    id: row.id, owner: row.user_id, date: row.date, year: Number(row.date.slice(0, 4)), flight: row.flight, airline: row.airline, origin: row.origin, destination: row.destination,
    depart: row.depart, arrive: row.arrive, arrivalDayOffset: row.arrival_day_offset, durationMinutes: row.duration_minutes, timeSource: row.time_source as TimeSource, km: row.km,
    seat: row.seat, cabin: row.cabin, aircraft: parse<Aircraft>(row.aircraft), operation: parse<FlightOperation>(row.operation),
    importId: row.import_id, createdAt: row.created_at, updatedAt: row.updated_at, lands: 0,
  };
  flight.departAt = departureOf(flight);
  flight.lands = landingOf(flight, flight.departAt);
  return flight;
}
export const held = (where: string, ...values: (string | number)[]) =>
  (database().prepare(`SELECT * FROM flights ${where}`).all(...values) as FlightRow[]).map(heldOf);

export function owners(): Owner[] {
  return (database().prepare("SELECT id, name, label, tone, email, guest FROM users ORDER BY created_at, id").all() as (Omit<Owner, "guest"> & { guest: number })[]).map((row) => ({ ...row, guest: !!row.guest, email: row.guest ? "" : row.email }));
}

type RunRow = { id: string; user_id: string; created_at: number; status: string; sources: string; added: number; by_admin: number; waiting: number | null };
export function runs(where = "", ...values: string[]): Run[] {
  const rows = database().prepare(`SELECT id, user_id, created_at, status, sources, added, by_admin, CASE WHEN status = 'ready' AND json_valid(draft) THEN json_array_length(draft) END AS waiting FROM imports ${where} ORDER BY created_at DESC`).all(...values) as RunRow[];
  return rows.map((row) => {
    const meta = parse<{ sources?: Source[]; undo?: { updated: unknown[]; removed: unknown[] } }>(row.sources) ?? {};
    const sources = meta.sources ?? [];
    const found = row.waiting ?? sources.reduce((sum, source) => sum + source.flights, 0);
    // A read that brought nothing back failed, whatever the reader did with it after.
    const outcome: Outcome = row.status === "saved" ? "saved" : row.status === "undone" ? "undone" : row.status === "reading" ? "reading" : !found ? "failed" : row.status === "ready" ? "draft" : "dropped";
    return { id: row.id, owner: row.user_id, at: row.created_at, byAdmin: !!row.by_admin, outcome, sources, found, added: row.added, updated: meta.undo?.updated.length ?? 0, removed: meta.undo?.removed.length ?? 0 };
  });
}

export function keyStates(): KeyState[] {
  const rows = new Map((database().prepare("SELECT name, ok_at, fault_at, fault FROM key_health").all() as { name: string; ok_at: number | null; fault_at: number | null; fault: string | null }[]).map((row) => [row.name, row]));
  return KEY_NAMES.map((name) => { const row = rows.get(name); return { name, set: !!process.env[name], okAt: row?.ok_at ?? null, faultAt: row?.fault_at ?? null, fault: row?.fault ?? null }; });
}
const broken = (state: KeyState) => state.set && state.faultAt !== null && state.faultAt > (state.okAt ?? 0);

const BACKUP = /^waypoint-(\d{4}-\d{2}-\d{2})\.db$/;
export function backups() {
  const dir = join(dataDir(), "backups");
  try {
    return readdirSync(dir).filter((name) => BACKUP.test(name)).sort().reverse().map((name) => { const stat = statSync(join(dir, name)); return { day: name.match(BACKUP)![1], bytes: stat.size, at: stat.mtimeMs }; });
  } catch { return []; }
}

// What the first-run seed leaves in the data directory: archives in plain
// text that the database has held ever since.
const KNOWN = /^(waypoint|weather|imagery)(\.db|\.sqlite)?(-wal|-shm)?$|^(backups|imagery)$|^seed\.json$/;
export function oldFiles(): OldFile[] {
  try {
    return readdirSync(dataDir(), { withFileTypes: true }).filter((entry) => entry.isFile() && !KNOWN.test(entry.name)).map((entry) => ({ name: entry.name, bytes: statSync(join(dataDir(), entry.name)).size }));
  } catch { return []; }
}

const coordinates = (code: string) => airport(code)?.coordinates;
const kmBetween = (a: string, b: string) => { const from = coordinates(a), to = coordinates(b); return from && to ? distanceKm(from, to) : null; };
const timed = (flight: Held) => flight.timeSource !== "estimated" && isClock(flight.depart) && isClock(flight.arrive) && flight.departAt !== undefined;

// The least time, in hours, between landing in one place and taking off from
// another: by road close by, by air (which the log then misses) further off.
const hoursBetween = (km: number) => km < 60 ? 1 : km < 400 ? km / 90 + 0.5 : km / 800 + 3;

function joinOf(a: Held, b: Held): Join | null {
  const minutes = Math.round((b.departAt! - a.lands) / 60_000);
  const km = a.destination === b.origin ? 0 : Math.round(kmBetween(a.destination, b.origin) ?? 0);
  if (a.date === b.date && a.origin === b.origin && a.destination === b.destination) return { a: a.id, b: b.id, kind: "repeat", minutes, km };
  const days = (Date.parse(b.date) - Date.parse(a.date)) / DAY;
  if (a.flight && a.flight === b.flight && a.origin === b.origin && a.destination === b.destination && days === 1) return { a: a.id, b: b.id, kind: "again", minutes, km };
  if (minutes < 0) return { a: a.id, b: b.id, kind: "overlap", minutes: -minutes, km };
  return km && minutes / 60 < hoursBetween(km) ? { a: a.id, b: b.id, kind: "unreachable", minutes, km } : null;
}

// One person's flights in order of take-off; neighbours that cannot both be
// right join into one group, so a rebooking across three flights is one thing
// to settle.
function clashes(owner: string, flights: Held[]): Finding[] {
  const line = flights.filter(timed).sort((a, b) => a.departAt! - b.departAt!);
  const found: Finding[] = [];
  let group: { flights: Held[]; joins: Join[] } | null = null;
  // The flights either side say where the person was, and so which one is left over.
  const close = (end: number) => { if (group) found.push({ key: `clash:${group.flights.map((flight) => flight.id).join(":")}`, kind: "clash", owner, ...group, before: line[end - group.flights.length - 1] ?? null, after: line[end] ?? null }); group = null; };
  for (let index = 1; index < line.length; index++) {
    const join = joinOf(line[index - 1], line[index]);
    if (!join) { close(index); continue; }
    group ??= { flights: [line[index - 1]], joins: [] };
    group.flights.push(line[index]);
    group.joins.push(join);
  }
  close(line.length);
  return found;
}

const tooOdd = (flight: Held) => {
  if (!timed(flight) || flight.km < 400) return false;
  const speed = flight.km / ((flight.lands - flight.departAt!) / 3_600_000);
  return speed > 1080 || speed < 230;
};

function flightFindings(all: Held[], guests: Set<string>): Finding[] {
  const byOwner = new Map<string, Held[]>();
  for (const flight of all) if (!guests.has(flight.owner)) byOwner.set(flight.owner, [...(byOwner.get(flight.owner) ?? []), flight]);
  const found: Finding[] = [];
  for (const [owner, flights] of byOwner) {
    found.push(...clashes(owner, flights));
    for (const flight of flights.filter(tooOdd)) found.push({ key: `speed:${flight.id}`, kind: "speed", owner, flights: [flight] });
  }
  // Two linked people on one flight wrote down different times.
  const links = database().prepare("SELECT user_id AS a, companion_id AS b FROM companions WHERE status = 'linked' AND user_id < companion_id").all() as { a: string; b: string }[];
  for (const { a, b } of links) {
    const theirs = new Map((byOwner.get(b) ?? []).filter((flight) => flight.flight && timed(flight)).map((flight) => [`${flight.date}${flight.flight}${flight.origin}`, flight]));
    for (const mine of byOwner.get(a) ?? []) {
      const other = timed(mine) ? theirs.get(`${mine.date}${mine.flight}${mine.origin}`) : undefined;
      if (other && (other.depart !== mine.depart || other.arrive !== mine.arrive)) found.push({ key: `twins:${mine.id}:${other.id}`, kind: "twins", flights: [mine, other] });
    }
  }
  const far = [...byOwner.values()].flat().flatMap((flight) => {
    const km = kmBetween(flight.origin, flight.destination);
    return km !== null && Math.abs(km - flight.km) > 60 + km * 0.02 ? [{ flight, right: Math.round(km) }] : [];
  });
  if (far.length) found.push({ key: "km", kind: "km", flights: far.map((item) => item.flight), right: far.map((item) => item.right) });
  return found;
}

const isProbe = /^probe(-|$)/;
export const probes = () => plainRows<{ ref: string; visits: number }>(database().prepare("SELECT ref, SUM(visits) AS visits FROM arrivals GROUP BY ref ORDER BY ref").all()).filter((row) => isProbe.test(row.ref));

// Reads left behind with nothing in them: the reader gave up on them days ago.
export const emptyDrafts = (list: Run[]) => list.filter((run) => run.outcome === "failed" && run.at < now() - DAY);
const UNUSED_DAYS = 45;
export const staleSessions = () => database().prepare("SELECT user_id AS owner, COUNT(*) AS count FROM sessions WHERE seen_at < ? GROUP BY user_id").all(now() - UNUSED_DAYS * DAY) as { owner: string; count: number }[];
export const dropStaleSessions = (owner: string) => Number(database().prepare("DELETE FROM sessions WHERE user_id = ? AND seen_at < ?").run(owner, now() - UNUSED_DAYS * DAY).changes);

export function serviceFindings(): Finding[] {
  const found: Finding[] = [];
  const keys = keyStates();
  for (const state of keys) if (broken(state)) found.push({ key: `key:${state.name}`, kind: "key", state, covered: keys.some((other) => other.set && !broken(other)) });
  const last = backups()[0];
  if (last ? last.at < now() - 1.5 * DAY : existedFor(2 * DAY)) found.push({ key: "backup", kind: "backup", at: last?.at ?? null });
  try {
    const disk = statfsSync(dataDir()), free = disk.bavail * disk.bsize;
    if (free < 1_500_000_000) found.push({ key: "disk", kind: "disk", free });
  } catch { /* no such call on this system */ }
  return found;
}
const existedFor = (time: number) => { const { first } = database().prepare("SELECT MIN(created_at) AS first FROM users").get() as { first: number | null }; return first !== null && first < now() - time; };

function everything(): Finding[] {
  const people = owners(), guests = new Set(people.filter((person) => person.guest).map((person) => person.id));
  const all = held(""), counts = new Map<string, number>();
  for (const flight of all) counts.set(flight.owner, (counts.get(flight.owner) ?? 0) + 1);
  const list = runs();
  const stuck = people.filter((person) => !person.guest && !counts.get(person.id)).flatMap((person): Finding[] => {
    const tried = list.filter((run) => run.owner === person.id && !run.byAdmin);
    return tried.some((run) => run.outcome === "failed") ? [{ key: `stuck:${person.id}`, kind: "stuck", owner: person.id, runs: tried }] : [];
  });
  const ready = new Set((database().prepare("SELECT id FROM imports WHERE status IN ('ready', 'failed')").all() as { id: string }[]).map((row) => row.id));
  const drafts = emptyDrafts(list).filter((run) => ready.has(run.id));
  const refs = probes(), files = oldFiles();
  return [
    ...serviceFindings(), ...stuck, ...flightFindings(all, guests),
    ...(drafts.length ? [{ key: "drafts", kind: "drafts" as const, runs: drafts }] : []),
    ...(refs.length ? [{ key: "probes", kind: "probes" as const, refs }] : []),
    ...(files.length ? [{ key: "files", kind: "files" as const, files }] : []),
    ...staleSessions().map(({ owner, count }) => ({ key: `sessions:${owner}`, kind: "sessions" as const, owner, count })),
  ];
}

// Worked out again only when something was written since, or ten minutes passed.
let last: { stamp: string; findings: Finding[] } | null = null;
export function findings(): { open: Finding[]; checked: number } {
  const db = database();
  const { changes } = db.prepare("SELECT total_changes() AS changes").get() as { changes: number };
  const stamp = `${changes}:${Math.floor(now() / 600_000)}`;
  if (last?.stamp !== stamp) last = { stamp, findings: everything() };
  const aside = new Set((db.prepare("SELECT key FROM admin_checked").all() as { key: string }[]).map((row) => row.key));
  const open = last.findings.filter((finding) => !aside.has(finding.key));
  return { open, checked: last.findings.length - open.length };
}

export const flightsIn = (list: Finding[]): Flight[] => list.flatMap((finding) => "flights" in finding ? [...finding.flights] : []);
const shownIn = (list: Finding[]) => [...flightsIn(list), ...list.flatMap((finding) => finding.kind === "clash" ? [finding.before, finding.after].filter((flight) => flight !== null) : [])];

export function inbox(): Inbox {
  const { open, checked } = findings();
  return { findings: open, checked, owners: owners(), atlas: atlasFor(shownIn(open)), asOf: now() };
}
