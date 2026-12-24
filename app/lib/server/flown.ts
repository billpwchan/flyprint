import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { Aircraft, Flown, Track } from "../data";
import { angularDistance } from "../geo";
import { metroOf } from "../places";
import { dataDir } from "./db";
import { airport, carrierDesignators, splitFlightNumber } from "./gazetteer";
import { aircraftFor } from "./import/aircraft";
import type { FlightRecord } from "./records";
import { tailOf } from "./tails";
import { flightMinutes, isClock, zonedInstant } from "./time";

// What actually flew, from VariFlight (飞常准): a number's legs on a day with
// their planned and actual times and the airframe, and the path one of them
// took. The server asks for a flight number and a date, never for whom, and
// keeps every answer in a database of its own: two people on one flight ask
// once, and what a reader logged is never overwritten. The answers join a
// flight only when its owner's pages are drawn (withFlown); public pages, the
// other side of a link and exports go without.

// Both come from VariFlight; without either nothing is asked and nothing shows.
const BASE = () => process.env.VARIFLIGHT_URL;
const TOKEN = () => BASE() ? process.env.VARIFLIGHT_TOKEN : undefined;
const STATUS = "cbb240000001", TRACE = "cbb256qitopn";
// The fields asked for: number, ends, planned and actual times, airframe, type.
const FIELDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 34, 35];
const DAY = 86_400_000, HOUR = 3_600_000;
// Found by asking (2026-12-24): flights from this day to three days ahead, and paths about a year back.
const FIRST = "2014-03-01";
const AHEAD = 3;
export const TRACK_DAYS = 358;
// Calls a day, of which what runs by itself may take only a share: a reader at the form always finds some left.
const DAILY = () => Math.max(0, Number(process.env.VARIFLIGHT_DAILY ?? 300) || 0);
export const SHARE = { reader: 1, imports: 0.85, itself: 0.7 };

export const flownAvailable = () => !!TOKEN();

// Clock times are local to each airport, "YYYY-MM-DD HH:MM", empty when not known.
export type Leg = { origin: string; destination: string; out: string; in: string; off: string; on: string; tail: string; type: string };

let store: DatabaseSync | null = null;
function kept() {
  if (store) return store;
  mkdirSync(dataDir(), { recursive: true });
  store = new DatabaseSync(join(dataDir(), "flown.sqlite"));
  store.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS days (flight TEXT NOT NULL, day TEXT NOT NULL, legs TEXT NOT NULL, final INTEGER NOT NULL, fetched INTEGER NOT NULL, PRIMARY KEY (flight, day));
    CREATE TABLE IF NOT EXISTS tracks (flight TEXT NOT NULL, day TEXT NOT NULL, origin TEXT NOT NULL, destination TEXT NOT NULL, points TEXT NOT NULL, tries INTEGER NOT NULL, fetched INTEGER NOT NULL, PRIMARY KEY (flight, day, origin, destination));
    CREATE TABLE IF NOT EXISTS tails (tail TEXT PRIMARY KEY, type TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS calls (day TEXT PRIMARY KEY, legs INTEGER NOT NULL DEFAULT 0, tracks INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0);`);
  return store;
}

const statements = new Map<string, StatementSync>();
const sql = (text: string) => { let found = statements.get(text); if (!found) statements.set(text, found = kept().prepare(text)); return found; };

const today = () => new Date().toISOString().slice(0, 10);
export const askedToday = () => (sql("SELECT legs + tracks AS n FROM calls WHERE day = ?").get(today()) as { n: number } | undefined)?.n ?? 0;
export const callsMade = () => TOKEN() || store ? kept().prepare("SELECT day, legs, tracks, failed FROM calls ORDER BY day").all().map((row) => ({ ...row })) as { day: string; legs: number; tracks: number; failed: number }[] : [];
// What was asked and what is held, for the admin.
export const flownUse = () => {
  const rows = (table: string, where = "") => (kept().prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).get() as { n: number }).n;
  return { set: flownAvailable(), daily: DAILY(), days: callsMade(), flights: flownAvailable() ? rows("days", "WHERE legs != '[]'") : 0, tracks: flownAvailable() ? rows("tracks", "WHERE points != '[]'") : 0 };
};
const count = (what: "legs" | "tracks" | "failed") => void kept().prepare(`INSERT INTO calls (day, ${what}) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET ${what} = ${what} + 1`).run(today());

// After a failure the next call waits: seconds, then longer, up to six hours.
// Calls already on their way when it began are part of the same failure.
let quiet = { since: 0, until: 0, failures: 0 };
export const mayAsk = (share = SHARE.reader) => !!TOKEN() && Date.now() >= quiet.until && askedToday() < DAILY() * share;
// A question answered with something unreadable is put off for a day, and the
// others go on; several in a row, and it is the service.
const puzzling = new Map<string, number>();
let puzzles = 0;
const MOST_PUZZLES = 5;
class Unreadable extends Error {}

// A few at a time: asked nine things at once, the service leaves one unanswered.
const WIDTH = 3;
let busy = 0;
const waiting: (() => void)[] = [];
async function inTurn<T>(work: () => Promise<T>) {
  if (busy >= WIDTH) await new Promise<void>((resolve) => waiting.push(resolve)); else busy++;
  try { return await work(); } finally { const next = waiting.shift(); if (next) next(); else busy--; }
}

// Whether it may still be asked is settled when its turn comes: a queue of
// questions stops at the day's limit, and at the first failure.
const call = <T>(api: string, body: Record<string, string | number[]>, share: number, given: (items: unknown[]) => T) => inTurn(async () => {
  const question = JSON.stringify([api, body]);
  return mayAsk(share) && (puzzling.get(question) ?? 0) < Date.now() ? ask(api, body, question, given) : null;
});

const MOST_BYTES = 4 * 1024 * 1024;
async function bodyOf(response: Response) {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  for (let part = await reader?.read(); part && !part.done; part = await reader!.read()) {
    size += part.value.length;
    if (size > MOST_BYTES) { void reader!.cancel().catch(() => {}); throw new Unreadable("answer too large"); }
    parts.push(part.value);
  }
  const text = Buffer.concat(parts).toString("utf8");
  try { return JSON.parse(text) as unknown; } catch { return null; }
}
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
// 200 with or without rows. A day out of range (164001) or no path to be had
// (400) is an answer too; anything else is a failure and says nothing about the flight.
const NONE: Record<string, number> = { [STATUS]: 164001, [TRACE]: 400 };
async function ask<T>(api: string, body: Record<string, unknown>, question: string, given: (items: unknown[]) => T): Promise<T | null> {
  const began = Date.now();
  count(api === STATUS ? "legs" : "tracks");
  try {
    const response = await fetch(`${BASE()}/${api}`, { method: "POST", headers: { authorization: `Bearer ${TOKEN()}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    const answer = await bodyOf(response), code = isObject(answer) ? answer.code : undefined;
    const none = code === NONE[api] && (response.ok || response.status === 400);
    if (!none && !(response.ok && code === 200)) throw new Error(`${response.status} ${isObject(answer) ? [answer.code, answer.msg ?? answer.message].join(" ").slice(0, 120) : "no answer"}`);
    let items: unknown = [];
    if (!none) {
      const data = (answer as Record<string, unknown>).data;
      if (!isObject(data)) throw new Unreadable("answer without data");
      items = data[api === STATUS ? "rows" : "trace"] ?? [];
      if (!Array.isArray(items)) throw new Unreadable("answer is not a list");
    }
    const result = given(items as unknown[]);
    quiet = { since: 0, until: 0, failures: 0 };
    puzzles = 0;
    return result;
  } catch (error) {
    count("failed");
    console.error("flight data:", error instanceof Error ? error.message : error);
    if (error instanceof Unreadable) {
      for (const [other, until] of puzzling) if (until < began) puzzling.delete(other);
      puzzling.set(question, began + DAY);
      if (++puzzles < MOST_PUZZLES) return null;
    }
    if (began >= quiet.since) quiet = { since: Date.now(), until: Date.now() + Math.min(6 * HOUR, 5000 * 4 ** quiet.failures), failures: quiet.failures + 1 };
    return null;
  }
}
// What can be read of a list. None of it readable is not the same as nothing there.
function readable<T>(items: unknown[], read: (item: Record<string, unknown>) => T | undefined): T[] {
  const list = items.flatMap((item) => { const value = isObject(item) ? read(item) : undefined; return value === undefined ? [] : [value]; });
  if (items.length && !list.length) throw new Unreadable("nothing readable in the answer");
  return list;
}

// The number as the service writes it: two characters and no leading zeros.
export function numberOf(flight: string) {
  const parts = splitFlightNumber(flight);
  if (!parts) return "";
  const carrier = parts[0].length === 3 ? carrierDesignators[parts[0]] ?? "" : parts[0];
  return carrier ? carrier + parts[1] : "";
}
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export const covered = (day: string) => day >= FIRST && day <= shift(today(), AHEAD);

// Its times are the clock at each airport, counted as if it stood in China:
// 20:15 at JFK comes as 20:15 in Beijing. Read back the same way they are
// local times, whatever the zone.
// Null for something that is not a time these flights could have.
const wall = (value: unknown) => {
  if (value === null || value === undefined || value === 0 || value === "") return "";
  const seconds = Number(value);
  return seconds > 1.3e9 && seconds < 4e9 ? new Date((seconds + 8 * 3600) * 1000).toISOString().slice(0, 16).replace("T", " ") : null;
};

const EXACT = (type: string) => type && !/^(JET|A330|A340|A350|B7[0-8]7)$/.test(type);
const words = (value: unknown) => typeof value === "string" ? value.toUpperCase().trim() : "";
// Undefined for a row that cannot be read, null for one of no use: airports the app does not know, or no plan.
function legOf(row: Record<string, unknown>): Leg | null | undefined {
  const origin = words(row.forg), destination = words(row.fdst);
  const [out, home, off, on] = [row.scheduledDeptime, row.scheduledArrtime, row.actualDeptime, row.actualArrtime].map(wall);
  if (!origin || !destination || out === null || home === null) return undefined;
  if (!airport(origin) || !airport(destination) || origin === destination || !out) return null;
  return { origin, destination, out, in: home, off: off ?? "", on: on ?? "", tail: tailOf(words(row.aircraftNumber)), type: words(row.ftype).slice(0, 8) };
}

type Kept = { legs: string; final: number; fetched: number };
const read = (flight: string, day: string) => sql("SELECT legs, final, fetched FROM days WHERE flight = ? AND day = ?").get(flight, day) as Kept | undefined;
// How long an answer about a flight not settled yet holds: until tomorrow's
// plan may have moved, and on the day long enough to read a page.
const holds = (day: string) => day > today() ? 12 * HOUR : 10 * 60_000;
export const settled = (flight: string, day: string) => { const row = read(flight, day); return !!row && (!!row.final || Date.now() - row.fetched < holds(day)); };

// Whether a flight nobody is looking at is worth asking about again: once the
// day before, once after take-off, then until it is down.
export function openMoment(flight: string, day: string, leg: Leg | null) {
  const row = read(numberOf(flight), day);
  if (!row || row.final) return !row;
  const out = leg && instant(leg.out, leg.origin), landing = leg && instant(leg.in, leg.destination);
  if (!out || !landing) return Date.now() - row.fetched > 12 * HOUR;
  const now = Date.now(), before = out - DAY, up = out + 20 * 60_000, down = landing + 20 * 60_000;
  if (now < up) return now >= before && row.fetched < before;
  if (now < down) return row.fetched < up;
  return now - row.fetched > (now < down + 12 * HOUR ? HOUR : 12 * HOUR);
}

const inFlight = new Map<string, Promise<unknown>>();
function once<T>(key: string, work: () => Promise<T>): Promise<T> {
  const pending = inFlight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const job = work().finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}

// A number's legs on a day: from what is kept, else asked for when that is
// allowed. Null when nobody could say, which is not the same as no such flight.
export async function legsOn(flight: string, day: string, share = SHARE.reader): Promise<Leg[] | null> {
  const number = numberOf(flight);
  if (!number || !covered(day)) return null;
  if (!settled(number, day) && mayAsk(share)) await once(`${number} ${day}`, async () => {
    const legs = (await call(STATUS, { fnum: number, flightDate: day, indexs: FIELDS }, share, (rows) => readable(rows, legOf)))?.filter((leg) => leg !== null);
    if (!legs) return;
    // Settled once every leg landed, or when enough days went by that none will.
    const final = day < shift(today(), -4) || (legs.length > 0 && legs.every((leg) => leg.on));
    const db = kept();
    db.prepare("INSERT INTO days (flight, day, legs, final, fetched) VALUES (?, ?, ?, ?, ?) ON CONFLICT (flight, day) DO UPDATE SET legs = excluded.legs, final = excluded.final, fetched = excluded.fetched").run(number, day, JSON.stringify(legs), final ? 1 : 0, Date.now());
    for (const leg of legs) if (leg.tail && EXACT(leg.type)) db.prepare("INSERT INTO tails (tail, type) VALUES (?, ?) ON CONFLICT (tail) DO UPDATE SET type = excluded.type").run(leg.tail, leg.type);
  });
  return legsKept(number, day);
}

export function legsKept(flight: string, day: string): Leg[] | null {
  if (!TOKEN()) return null;
  const number = numberOf(flight), row = number ? read(number, day) : undefined;
  return row ? JSON.parse(row.legs) as Leg[] : null;
}

// The leg a logged flight was: the same two airports, or the only one between the same two cities.
type Logged = Pick<FlightRecord, "date" | "flight" | "origin" | "destination">;
export function legFor(legs: Leg[] | null, flight: Pick<Logged, "origin" | "destination">): Leg | null {
  if (!legs) return null;
  const exact = legs.find((leg) => leg.origin === flight.origin && leg.destination === flight.destination);
  if (exact) return exact;
  const near = legs.filter((leg) => metroOf(leg.origin) === metroOf(flight.origin) && metroOf(leg.destination) === metroOf(flight.destination));
  return near.length === 1 ? near[0] : null;
}

// The airframe in the app's own words. Older answers name only the family
// (A330, B777); the same registration seen later under its full type says which.
const WIDE = new Set(["A330", "A340", "A350", "B747", "B767", "B777", "B787"]);
export function airframeOf(leg: Leg): Aircraft | undefined {
  const type = EXACT(leg.type) || !leg.tail ? leg.type : (sql("SELECT type FROM tails WHERE tail = ?").get(leg.tail) as { type: string } | undefined)?.type ?? leg.type;
  if (!type || type === "JET") return undefined;
  if (EXACT(type)) return aircraftFor(type, leg.tail, true);
  return { model: type.startsWith("A") ? `Airbus ${type}` : `Boeing ${type.slice(1)}`, icao: type.startsWith("A") ? type : type.slice(1), body: WIDE.has(type) ? "widebody" : "narrowbody", source: "operated", ...(leg.tail ? { registration: leg.tail } : {}) };
}

const minutesBetween = (from: string, to: string) => Math.round((Date.parse(`${to.replace(" ", "T")}Z`) - Date.parse(`${from.replace(" ", "T")}Z`)) / 60_000);
const daysAfter = (day: string, at: string) => Math.round((Date.parse(`${at.slice(0, 10)}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / DAY);
const instant = (at: string, code: string) => { const tz = airport(code)?.tz; return tz && at ? zonedInstant(at.slice(0, 10), at.slice(11), tz) : undefined; };

export function flownOf(leg: Leg, day: string): Flown | undefined {
  if (!leg.off && !leg.on) return undefined;
  return {
    ...(leg.off ? { off: leg.off.slice(11), offDay: daysAfter(day, leg.off), late: minutesBetween(leg.out, leg.off) } : {}),
    ...(leg.on ? { on: leg.on.slice(11), onDay: daysAfter(day, leg.on), ...(leg.in ? { lateIn: minutesBetween(leg.in, leg.on) } : {}) } : {}),
  };
}

export type Joined = { record: FlightRecord; flown?: Flown; departAt?: number; arriveAt?: number };
// A flight with what is known of how it went. What its owner logged stands;
// only what they left empty, or what was a guess, is filled in.
export function withFlown(record: FlightRecord): Joined {
  const leg = covered(record.date) ? legFor(legsKept(record.flight, record.date), record) : null;
  if (!leg) return { record };
  const next = { ...record };
  if (!record.depart && !record.arrive && leg.out && leg.in && leg.out.slice(0, 10) === record.date) {
    const from = airport(leg.origin), to = airport(leg.destination), offset = daysAfter(record.date, leg.in);
    const minutes = from && to && isClock(leg.out.slice(11)) ? flightMinutes(record.date, leg.out.slice(11), leg.in.slice(11), offset, from.tz, to.tz) : null;
    if (minutes) Object.assign(next, { depart: leg.out.slice(11), arrive: leg.in.slice(11), arrivalDayOffset: offset, durationMinutes: minutes, timeSource: "historical_schedule" });
  }
  const seen = airframeOf(leg), own = record.aircraft;
  if (seen) {
    const family = (icao: string) => icao.toUpperCase().replace(/^B?(7\d)\w$/, "$1").replace(/^A(\d\d)\w$/, "$1");
    if (!own || own.source !== "operated") next.aircraft = seen;
    else if (!own.registration && seen.registration && (own.icao === seen.icao || family(own.icao) === family(seen.icao))) next.aircraft = { ...own, registration: seen.registration };
  }
  // In the air it is where its take-off says, not where the plan does.
  const departAt = instant(leg.off, leg.origin), landed = instant(leg.on, leg.destination);
  const arriveAt = landed ?? (departAt ? departAt + next.durationMinutes * 60_000 : undefined);
  return { record: next, flown: flownOf(leg, record.date), departAt, arriveAt };
}

// The path a flight took, once it landed: [seconds since the first point, lng, lat, metres, km/h].
const km = (a: number[], b: number[]) => angularDistance([a[1], a[2]], [b[1], b[2]]) * 6371;
export function trackKept(flight: Logged): Track | null {
  if (!TOKEN()) return null;
  const number = numberOf(flight.flight), leg = legFor(legsKept(flight.flight, flight.date), flight);
  if (!number || !leg) return null;
  const row = sql("SELECT points FROM tracks WHERE flight = ? AND day = ? AND origin = ? AND destination = ?").get(number, flight.date, leg.origin, leg.destination) as { points: string } | undefined;
  return row ? trackOf(JSON.parse(row.points) as Track["points"], leg) : null;
}

// Whole enough to draw: it starts and ends within reach of its two airports.
// A flight that calls somewhere on the way may come back as one part of itself.
function trackOf(points: Track["points"], leg: Leg): Track | null {
  const from = airport(leg.origin), to = airport(leg.destination);
  if (points.length < 8 || !from || !to) return null;
  const a = [0, ...from.coordinates], b = [0, ...to.coordinates], reach = Math.max(80, km(a, b) * 0.2);
  if (km(a, points[0]) > reach || km(points.at(-1)!, b) > reach) return null;
  let flown = km(a, points[0]) + km(points.at(-1)!, b), high = 0, fast = 0;
  points.forEach((point, index) => { if (index) flown += km(points[index - 1], point); high = Math.max(high, point[3]); fast = Math.max(fast, point[4]); });
  return { points, km: Math.round(flown), high: Math.round(high), fast: Math.round(fast) };
}

const MOST_FIXES = 5000;
function fixOf(point: Record<string, unknown>): Track["points"][number] | undefined {
  const at = Number(point.time), where = isObject(point.position) ? point.position : {}, lat = where.lat, lng = where.long;
  if (!(at > 1.3e9 && at < 4e9) || typeof lat !== "number" || typeof lng !== "number" || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) return undefined;
  const whole = (value: unknown, most: number) => Math.min(most, Math.max(0, Math.round(Number(value) || 0)));
  return [at, Math.round(lng * 1e4) / 1e4, Math.round(lat * 1e4) / 1e4, whole(point.height, 20_000), whole(point.speed, 2000)];
}

const TRIES = 3;
export function trackDue(flight: Logged): boolean {
  if (flight.date < shift(today(), -TRACK_DAYS)) return false;
  const number = numberOf(flight.flight), leg = legFor(legsKept(flight.flight, flight.date), flight);
  const landed = leg && instant(leg.on, leg.destination);
  if (!number || !leg || !landed || Date.now() < landed + 20 * 60_000) return false;
  const row = sql("SELECT points, tries, fetched FROM tracks WHERE flight = ? AND day = ? AND origin = ? AND destination = ?").get(number, flight.date, leg.origin, leg.destination) as { points: string; tries: number; fetched: number } | undefined;
  return !row || (row.points === "[]" && row.tries < TRIES && Date.now() - row.fetched > 6 * HOUR);
}

export async function learnTrack(flight: Logged, share = SHARE.reader): Promise<Track | null> {
  const number = numberOf(flight.flight), leg = legFor(legsKept(flight.flight, flight.date), flight);
  if (number && leg && trackDue(flight) && mayAsk(share)) await once(`${number} ${flight.date} ${leg.origin} ${leg.destination}`, async () => {
    const list = await call(TRACE, { fnum: number, forg: leg.origin, fdst: leg.destination, schedDate: flight.date }, share, (points) => readable(points, fixOf).sort((a, b) => a[0] - b[0]).slice(0, MOST_FIXES));
    if (!list) return;
    const start = list[0]?.[0] ?? 0, points: Track["points"] = [];
    for (const [at, ...rest] of list) {
      const next: Track["points"][number] = [at - start, ...rest];
      const last = points.at(-1);
      // A fix no aircraft could have reached since the last one is a bad fix.
      if (last && (next[0] === last[0] || km(last, next) / ((next[0] - last[0]) / 3600) > 1500)) continue;
      points.push(next);
    }
    kept().prepare("INSERT INTO tracks (flight, day, origin, destination, points, tries, fetched) VALUES (?, ?, ?, ?, ?, 1, ?) ON CONFLICT (flight, day, origin, destination) DO UPDATE SET points = excluded.points, tries = tries + 1, fetched = excluded.fetched")
      .run(number, flight.date, leg.origin, leg.destination, JSON.stringify(points), Date.now());
  });
  return trackKept(flight);
}
