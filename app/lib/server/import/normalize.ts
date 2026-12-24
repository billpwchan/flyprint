import { airport, carrierNamed, distanceKm, splitFlightNumber } from "../gazetteer";
import { arrivalOffset, estimatedMinutes, flightMinutes, isClock, zonedInstant } from "../time";
import { carrierCodeFor, sameFlight, type FlightRecord } from "../records";
import { metroOf } from "../../places";
import { newId } from "../db";
import { landingOf } from "../landing";
import { aircraftFor } from "./aircraft";
import { readAirport, resolveAirport } from "../airportSearch";
import { legFor, legsKept } from "../flown";
import { openOn, served, suggest } from "../timetable";
import { cabinOf } from "./cabins";
import { daysBetween, isDay, parseClock, parseDay, shiftDay, today } from "./dates";
import { settleMoments } from "./moments";
import type { Candidate, Change, DraftRow, Fields, Problem } from "./types";

// A candidate to a row the reader can check: codes resolved, the flight
// number in one spelling, the day of arrival and the time in the air worked
// out, and whether the log already has it.

export type Existing = { id: string; date: string; flight: string; origin: string; destination: string; depart: string; arrive: string; arrivalDayOffset: number; durationMinutes: number; seat: string; cabin: string };

// Times and seat a newer itinerary gives differently; a field it leaves blank
// changes nothing, and times count only as a pair, so the flight time follows.
function changesOf(fields: Fields, logged: Existing): Change[] {
  const changes: Change[] = [];
  const timed = isClock(fields.depart) && isClock(fields.arrive);
  for (const field of timed ? ["depart", "arrive", "seat", "cabin"] as const : ["seat", "cabin"] as const) {
    const to = fields[field], from = logged[field] ?? "";
    if (to && to !== from) changes.push({ field, from, to });
  }
  return changes;
}
export type Carriers = Map<string, string>; // ICAO designator → IATA

const BLOCKING: Problem[] = ["date", "origin", "destination", "same_airport"];

export function flightNumber(flight: string, airline: string, carriers: Carriers) {
  const raw = flight.toUpperCase().replace(/[\s-]+/g, "");
  let parts = splitFlightNumber(raw);
  if (!parts && /^\d{1,4}[A-Z]?$/.test(raw)) {
    const named = carrierCodeFor(airline.trim(), "") || (carrierNamed(airline) ?? "");
    const code = carriers.get(named) ?? named;
    if (code) parts = [code, raw.replace(/^0+/, "")];
  }
  if (!parts) return { flight: raw, airline: carrierCodeFor(airline.trim(), raw) || (carrierNamed(airline) ?? "") };
  const designator = parts[0].length === 3 ? carriers.get(parts[0]) || parts[0] : parts[0];
  return { flight: `${designator}${parts[1]}`, airline: designator };
}

type Identity = Pick<Fields, "date" | "flight" | "origin" | "destination">;

// Whether a flight is one already logged. People upload their whole history
// again and again, so this decides what is never written twice.
// Sure: the same day and route (by city, so PEK and PKX agree) and the same
// number, or no number on one side. Likely, and left for the reader to
// decide: the same day and route under another number (a codeshare, or a
// rebooking), the same day and number on another route (a misread airport,
// or the second leg of a through flight), or the same flight a day apart
// (a red-eye dated by another clock).
export function matchOf(row: Identity, existing: Identity[]): { index: number; likely: boolean } | null {
  let likely = -1;
  for (let index = 0; index < existing.length; index++) {
    const other = existing[index];
    const sameRoute = metroOf(row.origin) === metroOf(other.origin) && metroOf(row.destination) === metroOf(other.destination);
    const sameNumber = !!row.flight && row.flight === other.flight;
    if (sameFlight(row, other)) return { index, likely: false };
    if (other.date === row.date) {
      if (likely < 0 && (sameRoute || sameNumber)) likely = index;
    } else if (likely < 0 && sameRoute && sameNumber && isDay(row.date) && isDay(other.date) && Math.abs(daysBetween(row.date, other.date)) === 1) {
      likely = index;
    }
  }
  return likely >= 0 ? { index: likely, likely: true } : null;
}

export function normalize(candidate: Candidate, existing: Existing[], carriers: Carriers): DraftRow {
  const number = flightNumber(candidate.flight, candidate.airline, carriers);
  const fields: Fields = {
    date: isDay(candidate.date) ? candidate.date : parseDay(candidate.date),
    flight: number.flight,
    origin: candidate.origin.trim().slice(0, 160),
    destination: candidate.destination.trim().slice(0, 160),
    depart: isClock(candidate.depart) ? candidate.depart : parseClock(candidate.depart),
    arrive: isClock(candidate.arrive) ? candidate.arrive : parseClock(candidate.arrive),
    seat: candidate.seat.trim().toUpperCase().replace(/^0+(?=\d)/, "").replace(/\s+/g, "").slice(0, 6),
    cabin: cabinOf(candidate.cabin),
  };
  const row: DraftRow = {
    key: newId("r", 8),
    include: true,
    state: "new",
    problems: [],
    fields,
    candidate,
    airline: number.airline,
    km: 0, durationMinutes: 0, arrivalDayOffset: 0, timeSource: "estimated",
    sources: [candidate.source],
    sure: candidate.sure,
    upcoming: false,
    duplicateOf: null,
  };
  place(row, existing);
  fields.origin = fields.origin.slice(0, 40);
  fields.destination = fields.destination.slice(0, 40);
  // A calendar gives instants; the airports, now known, give them a clock.
  if (candidate.start || candidate.end) {
    candidate.origin = row.fields.origin;
    candidate.destination = row.fields.destination;
    settleMoments(candidate);
    Object.assign(fields, { date: candidate.date, depart: candidate.depart, arrive: candidate.arrive });
  }
  if (candidate.landed) leaveBefore(row, candidate.landed);
  return measure(row, existing, carriers);
}

// A flight known by the day it landed left that day or the one before. The
// clocks at both ends tell: Europe or America to China lands the next day
// whenever it leaves; from Sydney it depends on the hour, so the reader checks.
function leaveBefore(row: DraftRow, landed: string) {
  const from = airport(row.fields.origin), to = airport(row.fields.destination);
  if (!from || !to || !isDay(landed)) return;
  for (const day of [landed, shiftDay(landed, -1)]) {
    if (legFor(legsKept(row.fields.flight, day), row.fields)?.in.slice(0, 10) !== landed) continue;
    row.fields.date = day; row.candidate.arrivalDate = landed;
    return;
  }
  const noon = (tz: string) => zonedInstant(landed, "12:00", tz);
  const later = estimatedMinutes(distanceKm(from.coordinates, to.coordinates)) + (noon(from.tz) - noon(to.tz)) / 60_000;
  if (later >= 15 * 60) { row.fields.date = shiftDay(landed, -1); row.candidate.arrivalDate = landed; }
  if (later >= 7 * 60) row.sure = false;
}

// Both ends of a flight, from what the source wrote and what its number
// flies. A name that means one airport is that airport; a city with several
// takes the one its flight number goes to, else the busiest, marked for the
// reader to check; an end nobody wrote comes from the number alone.
export function place(row: DraftRow, own: Pick<Existing, "date" | "flight" | "origin" | "destination">[]) {
  const { fields } = row;
  delete row.filled; delete row.choices; delete row.among;
  const from = readAirport(fields.origin), to = readAirport(fields.destination);
  if ("code" in from && "code" in to) { fields.origin = from.code; fields.destination = to.code; return; }
  // Of a city's airports, the ones airlines flew to by then: nobody left Beijing from Nanyuan in 2024.
  const open = (among: string[]) => { const flown = among.filter((code) => openOn(code, fields.date) && (fields.date < "2023" || served.has(code))); return flown.length ? flown : among; };
  const origins = "code" in from ? [from.code] : open(from.among), destinations = "code" in to ? [to.code] : open(to.among);
  // Words that name no airport are the reader's to put right, not to be overwritten.
  const foreign = (!origins.length && !!fields.origin) || (!destinations.length && !!fields.destination);
  const { legs, lead, sure, old } = foreign ? { legs: [], lead: false, sure: false, old: false } : suggest(fields.flight, fields.date, own, origins, destinations);
  const ask = () => { if (origins.length > 1 || destinations.length > 1) row.among = { ...(origins.length > 1 ? { origin: origins } : {}), ...(destinations.length > 1 ? { destination: destinations } : {}) }; };
  if (legs.length > 1) row.choices = legs;
  if (lead) {
    fields.origin = legs[0].origin;
    fields.destination = legs[0].destination;
    // With both cities written, the number only settles which of their airports it was.
    if (sure && origins.length && destinations.length) return;
    if (!sure) { row.sure = false; if (legs.length === 1) ask(); }
    // Between two cities the reader wrote, only the airport is in question, and that is asked.
    if (!origins.length || !destinations.length) row.filled = old ? "old" : "timetable";
    return;
  }
  if (origins.length) fields.origin = origins[0];
  if (destinations.length) fields.destination = destinations[0];
  if (origins.length > 1 || destinations.length > 1) { ask(); row.sure = false; }
}

// Everything that follows from the fields; run again after the reader edits them.
export function measure(row: DraftRow, existing: Existing[], carriers: Carriers): DraftRow {
  const { fields } = row;
  const number = flightNumber(fields.flight, row.airline || row.candidate.airline, carriers);
  fields.flight = number.flight;
  row.airline = number.airline;
  // A name typed while checking the rows, where it means one airport.
  for (const end of ["origin", "destination"] as const) {
    if (!fields[end] || airport(fields[end])) continue;
    const found = resolveAirport(fields[end]);
    if ("code" in found) fields[end] = found.code;
  }
  const from = airport(fields.origin), to = airport(fields.destination);
  const problems: Problem[] = [];
  if (!isDay(fields.date) || daysBetween(today(), fields.date) > 400) problems.push("date");
  if (!from) problems.push("origin");
  if (!to) problems.push("destination");
  if (from && to && from.code === to.code) problems.push("same_airport");
  row.km = from && to ? distanceKm(from.coordinates, to.coordinates) : 0;
  const arrivalDay = isDay(row.candidate.arrivalDate) && isDay(fields.date) ? daysBetween(fields.date, row.candidate.arrivalDate) : null;
  row.arrivalDayOffset = 0;
  row.durationMinutes = row.km ? estimatedMinutes(row.km) : 0;
  row.timeSource = "estimated";
  if (from && to && isClock(fields.depart) && isClock(fields.arrive) && isDay(fields.date)) {
    const offset = arrivalDay !== null && arrivalDay >= -1 && arrivalDay <= 2 ? arrivalDay : arrivalOffset(fields.date, fields.depart, fields.arrive, from.tz, to.tz, row.km);
    const minutes = flightMinutes(fields.date, fields.depart, fields.arrive, offset, from.tz, to.tz);
    // Times that give no believable flight stay visible but do not set the duration.
    if (minutes && minutes > row.km / 1100 * 60 && minutes < row.km / 300 * 60 + 150) {
      row.arrivalDayOffset = offset;
      row.durationMinutes = minutes;
      row.timeSource = "recorded";
    } else problems.push("time");
  }
  // A time in the air the source states itself, when its clocks do not give one.
  const stated = row.candidate.minutes ?? 0;
  if (row.km && row.timeSource === "estimated" && stated > row.km / 1100 * 60 && stated < row.km / 300 * 60 + 150) {
    row.durationMinutes = stated;
    row.timeSource = "recorded";
  }
  row.problems = problems;
  row.upcoming = isDay(fields.date) && fields.date > today();
  const match = matchOf(fields, existing);
  row.duplicateOf = match ? existing[match.index].id : null;
  row.likely = !!match?.likely;
  // Only a flight surely the same, under the same number, and not yet landed
  // follows a newer itinerary: flown ones are history, and a probable match or
  // one without a number to go by is the reader's call.
  const sure = match && !match.likely ? existing[match.index] : null;
  const logged = sure && fields.flight && sure.flight === fields.flight ? sure : null;
  const ahead = !!logged && landingOf(logged) > Date.now();
  const cancelled = row.candidate.status === "cancelled";
  row.changes = ahead && !cancelled ? changesOf(fields, logged) : [];
  const blocked = problems.some((problem) => BLOCKING.includes(problem));
  row.state = blocked ? "problem"
    : cancelled ? (ahead ? "remove" : "cancelled")
    : row.duplicateOf ? (row.changes.length ? "update" : "duplicate")
    : "new";
  return row;
}

// Years back, a number alone is too little to go by: such a row waits for the
// reader. One end that agrees is enough to offer it.
const guessed = (row: DraftRow) => row.filled === "old" && !row.candidate.origin && !row.candidate.destination;

// Two flights over one route in a day are different flights when both give a
// departure and the departures differ.
const apart = (a: Fields, b: Fields) => !!a.depart && !!b.depart && a.depart !== b.depart;

// A cancelled booking and its rebooking arrive together. Rebooked on the same
// flight, the logged flight is kept at its new times rather than removed;
// rebooked on another flight that day (or the next), that flight replaces it.
export function settle(rows: DraftRow[], initial = true) {
  const kept = new Set(rows.filter((row) => row.duplicateOf && !row.likely && (row.state === "update" || row.state === "duplicate")).map((row) => row.duplicateOf));
  for (const row of rows) if (row.state === "remove" && kept.has(row.duplicateOf)) { row.state = "cancelled"; row.include = false; }
  // One logged flight takes one change; a second row aimed at it is the reader's call.
  const aimed = new Set<string>();
  for (const row of rows) {
    if ((row.state !== "update" && row.state !== "remove") || !row.duplicateOf) continue;
    if (!aimed.has(row.duplicateOf)) { aimed.add(row.duplicateOf); continue; }
    row.state = "duplicate";
    row.likely = true;
    row.changes = [];
    row.include = false;
  }
  const replaced = new Set(rows.filter((row) => row.state === "remove").map((row) => row.duplicateOf));
  for (const row of rows) if (row.state === "duplicate" && row.likely && row.duplicateOf && replaced.has(row.duplicateOf)) { row.state = "new"; if (initial) row.include = true; }
  // The same day and route twice in one import under two numbers is most often
  // one flight and its codeshare. The first stands; the other waits for the reader.
  const seen = new Map<string, DraftRow>();
  for (const row of rows) {
    delete row.twin;
    if (row.state !== "new" || !row.fields.flight) continue;
    const key = [row.fields.date, metroOf(row.fields.origin), metroOf(row.fields.destination)].join();
    const first = seen.get(key);
    if (!first) { seen.set(key, row); continue; }
    if (first.fields.flight === row.fields.flight || apart(first.fields, row.fields)) continue;
    row.twin = first.fields.flight;
    row.state = "duplicate";
    row.likely = true;
    if (initial) row.include = false;
  }
  return rows;
}

// One flight under two numbers: the source says so ("CA1501/UA7589"), or both
// rows leave and land on the minute together.
function codeshared(row: DraftRow, other: DraftRow) {
  const a = row.fields, b = other.fields;
  if (a.date !== b.date || !a.flight || !b.flight || metroOf(a.origin) !== metroOf(b.origin) || metroOf(a.destination) !== metroOf(b.destination)) return false;
  if (other.candidate.also?.includes(a.flight) || row.candidate.also?.includes(b.flight)) return true;
  return !!a.depart && !!a.arrive && a.depart === b.depart && a.arrive === b.arrive;
}

// One flight read from two places (a screenshot and a spreadsheet, two
// overlapping screenshots) becomes one row with what each knew.
// kept: rows of an earlier read the reader may have worked on; they stay as
// they left them, and the new ones only add what those did not know.
export function mergeRows(rows: DraftRow[], existing: Existing[], carriers: Carriers, kept: DraftRow[] = []): DraftRow[] {
  const before = new Map(kept.map((row) => [row.key, { state: row.state, include: row.include }]));
  const merged = kept.map((row) => measure(row, existing, carriers));
  for (const row of rows) {
    // Only a sure match is merged, and never a cancelled booking into the
    // flight that replaced it.
    const match = row.fields.date ? matchOf(row.fields, merged.map((other) => other.fields)) : null;
    const twin = match && (!match.likely || codeshared(row, merged[match.index])) ? merged[match.index] : null;
    if (!twin || (twin.candidate.status === "cancelled") !== (row.candidate.status === "cancelled")) { merged.push(row); continue; }
    for (const field of Object.keys(twin.fields) as (keyof Fields)[]) if (!twin.fields[field] && row.fields[field]) twin.fields[field] = row.fields[field];
    for (const field of ["arrivalDate", "aircraft", "registration", "passenger", "airline", "minutes"] as const) if (!twin.candidate[field] && row.candidate[field]) Object.assign(twin.candidate, { [field]: row.candidate[field] });
    if (twin.candidate.status === "unknown") twin.candidate.status = row.candidate.status;
    twin.sources = [...new Set([...twin.sources, ...row.sources])];
    twin.sure = twin.sure && row.sure;
    measure(twin, existing, carriers);
  }
  // Rows that can be saved first, then the ones that need a look; newest first within each.
  const rank = { new: 0, update: 1, remove: 2, duplicate: 3, cancelled: 4, problem: 5 } as const;
  const settled = settle(merged.map((row) => ({ ...row, include: (row.state === "new" && !guessed(row)) || row.state === "update" || row.state === "remove" })));
  // What the reader ticked or left out holds for as long as the row is what it was.
  for (const row of settled) { const was = before.get(row.key); if (was?.state === row.state) row.include = was.include; }
  return settled
    .sort((a, b) => rank[a.state] - rank[b.state] || b.fields.date.localeCompare(a.fields.date) || a.fields.depart.localeCompare(b.fields.depart));
}

export function recordOf(row: DraftRow): FlightRecord {
  const aircraft = aircraftFor(row.candidate.aircraft, row.candidate.registration, true);
  const record: FlightRecord = {
    id: newId("f_"),
    date: row.fields.date,
    flight: row.fields.flight,
    airline: row.airline,
    origin: row.fields.origin,
    destination: row.fields.destination,
    depart: row.fields.depart,
    arrive: row.fields.arrive,
    arrivalDayOffset: row.arrivalDayOffset,
    durationMinutes: row.durationMinutes,
    timeSource: row.timeSource,
    km: row.km,
    seat: row.fields.seat,
    cabin: row.fields.cabin,
  };
  if (aircraft) record.aircraft = aircraft;
  return record;
}
