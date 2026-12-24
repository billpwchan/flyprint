import { database, now } from "./db";
import { insertRecords } from "./flights";
import { splitFlightNumber } from "./gazetteer";
import { existingOf } from "./imports";
import { aircraftFor } from "./import/aircraft";
import { DESIGNATORS } from "./import/designators";
import { normalize, recordOf } from "./import/normalize";
import { blank, NOTE, type DraftRow } from "./import/types";
import { text } from "./http";
import { resolveAirport } from "./airportSearch";
import type { Aircraft } from "../data";
import { withFlown } from "./flown";
import type { FlightRecord } from "./records";

// A flight typed in by hand, or a logged one put right. Both are read the way
// an import reads a row, so codes, times and distance come out the same.

export type FlightInput = {
  date?: unknown; flight?: unknown; origin?: unknown; destination?: unknown; depart?: unknown; arrive?: unknown;
  seat?: unknown; cabin?: unknown; note?: unknown; aircraft?: unknown; registration?: unknown;
  // The fields as the form showed them before anything was changed.
  was?: unknown;
};

type Saved = { id: string; date: string; flight: string; origin: string; destination: string };
type Outcome = Saved | { error: string; id?: string };
const saved = (id: string, record: Omit<Saved, "id">): Saved => ({ id, date: record.date, flight: record.flight, origin: record.origin, destination: record.destination });
type Stored = {
  date: string; flight: string; origin: string; destination: string; depart: string; arrive: string; seat: string; cabin: string; note: string | null; aircraft: string | null;
  arrival_day_offset: number; duration_minutes: number; time_source: string; km: number;
};

const BLOCKING = ["date", "origin", "destination", "same_airport", "time"];

function airportOf(value: unknown, field: "origin" | "destination"): { code: string } | { error: string } {
  const typed = text(value, 40).trim();
  if (!typed) return { error: field };
  const resolved = resolveAirport(typed);
  if ("code" in resolved) return { code: resolved.code };
  return { error: "ambiguous" in resolved ? `${field}_ambiguous` : field };
}

function draftOf(userId: string, input: FlightInput, replacing?: string): DraftRow | { error: string } {
  const origin = airportOf(input.origin, "origin");
  if ("error" in origin) return origin;
  const destination = airportOf(input.destination, "destination");
  if ("error" in destination) return destination;
  const candidate = {
    ...blank("manual"),
    date: text(input.date, 20).trim(), flight: text(input.flight, 40).trim(), origin: origin.code, destination: destination.code,
    depart: text(input.depart, 8).trim(), arrive: text(input.arrive, 8).trim(),
    seat: text(input.seat, 6).trim(), cabin: text(input.cabin, 20).trim(), note: text(input.note, NOTE).trim(),
  };
  const existing = existingOf(userId).filter((flight) => flight.id !== replacing);
  return normalize(candidate, existing, new Map(DESIGNATORS));
}

// Times already logged that do not fit the route (an import keeps them) do
// not stop a later correction of something else.
function problemOf(row: DraftRow, stored?: Stored): { error: string } | null {
  const unchangedTimes = !!stored && stored.depart === row.fields.depart && stored.arrive === row.fields.arrive;
  const problem = row.problems.find((value) => BLOCKING.includes(value) && !(value === "time" && unchangedTimes));
  if (problem) return { error: problem };
  // A number an import kept as it was written (1234, no airline) stands until it is changed.
  if (row.fields.flight && !splitFlightNumber(row.fields.flight) && row.fields.flight !== stored?.flight) return { error: "flight" };
  return null;
}

// Checked after every field reads right, so a clash is the last thing said.
const clashOf = (row: DraftRow): { error: string; id: string } | null => row.duplicateOf && !row.likely ? { error: "duplicate", id: row.duplicateOf } : null;

// The form shows the aircraft as logged, so what comes back is the whole
// truth: empty removes it, the logged model keeps its source, a new model is
// read like an import reads one. A registration needs a type to ride on.
const TAIL = /^(?:[A-Z0-9]{1,2}-?|[A-Z0-9]{3}-)[A-Z0-9]{2,5}$/;

function aircraftOf(input: FlightInput, known: Aircraft | null): { aircraft: Aircraft | null } | { error: string } {
  const type = text(input.aircraft, 40).trim();
  const registration = text(input.registration, 10).replace(/\s+/g, "").toUpperCase();
  if (registration && !TAIL.test(registration)) return { error: "registration" };
  if (!type) return registration ? { error: "registration_type" } : { aircraft: null };
  if (known && type === known.model) {
    const kept: Aircraft = { ...known };
    delete kept.registration;
    return { aircraft: registration ? { ...kept, registration } : kept };
  }
  const found = aircraftFor(type, registration, true);
  return found ? { aircraft: found } : { error: "aircraft" };
}

export function addFlight(userId: string, input: FlightInput): Outcome {
  const row = draftOf(userId, input);
  if ("error" in row) return row;
  const problem = problemOf(row);
  if (problem) return problem;
  const aircraft = aircraftOf(input, null);
  if ("error" in aircraft) return aircraft;
  const clash = clashOf(row);
  if (clash) return clash;
  const record = recordOf(row);
  if (aircraft.aircraft) record.aircraft = aircraft.aircraft; else delete record.aircraft;
  insertRecords(userId, [record], null);
  return saved(record.id, record);
}

const FIELDS = ["date", "flight", "origin", "destination", "depart", "arrive", "seat", "cabin", "note", "aircraft", "registration"] as const;

// Two screens can hold one flight open at once. What this one did not touch
// keeps the value it has now; what both changed, differently, is refused.
// seen: what the page adds to the flight from the day's own record, and so what
// the form showed; left untouched it is not written into the log.
function merged(input: FlightInput, stored: Stored, known: Aircraft | null, seen: Record<string, string>): FlightInput | null {
  if (!input.was || typeof input.was !== "object") return unwritten(input, { depart: stored.depart, arrive: stored.arrive, aircraft: known?.model ?? "", registration: known?.registration ?? "" }, seen);
  const was = input.was as Record<string, unknown>;
  const current: Record<string, string> = { ...stored, note: stored.note ?? "", aircraft: known?.model ?? "", registration: known?.registration ?? "" } as unknown as Record<string, string>;
  const next: FlightInput = { ...input };
  const touched = (field: (typeof FIELDS)[number]) => typeof was[field] === "string" && input[field] !== was[field];
  // A type and its registration, or the two times, stand together: changing one keeps the other as shown.
  const partner: Partial<Record<(typeof FIELDS)[number], (typeof FIELDS)[number]>> = { aircraft: "registration", registration: "aircraft", depart: "arrive", arrive: "depart" };
  for (const field of FIELDS) {
    if (typeof was[field] !== "string") continue;
    const other = partner[field];
    if (!touched(field)) next[field] = other && touched(other) && was[field] === seen[field] ? seen[field] : current[field];
    else if (was[field] !== current[field] && was[field] !== seen[field] && input[field] !== current[field]) return null;
  }
  return next;
}

// An app that does not say what it started from sends back everything it
// showed. A pair still as shown is not the reader's writing.
function unwritten(input: FlightInput, own: Record<string, string>, seen: Record<string, string>): FlightInput {
  const next = { ...input };
  for (const pair of [["depart", "arrive"], ["aircraft", "registration"]] as const) {
    if (pair.every((field) => (input[field] ?? "") === seen[field])) for (const field of pair) next[field] = own[field];
  }
  return next;
}

export function updateFlight(userId: string, id: string, given: FlightInput): Outcome {
  const stored = database().prepare("SELECT date, flight, origin, destination, depart, arrive, seat, cabin, note, aircraft, arrival_day_offset, duration_minutes, time_source, km FROM flights WHERE user_id = ? AND id = ?").get(userId, id) as Stored | undefined;
  if (!stored) return { error: "not_found" };
  let known: Aircraft | null = null;
  try { known = stored.aircraft ? JSON.parse(stored.aircraft) as Aircraft : null; } catch { known = null; }
  const { record: page } = withFlown({ ...stored, id, airline: "", arrivalDayOffset: stored.arrival_day_offset, durationMinutes: stored.duration_minutes, timeSource: stored.time_source, aircraft: known ?? undefined } as unknown as FlightRecord);
  const input = merged(given, stored, known, { depart: page.depart, arrive: page.arrive, aircraft: page.aircraft?.model ?? "", registration: page.aircraft?.registration ?? "" });
  if (!input) return { error: "conflict" };
  // An app from before notes says nothing of one, which is not the same as removing it.
  if (typeof given.note !== "string") input.note = stored.note ?? "";
  const row = draftOf(userId, input, id);
  if ("error" in row) return row;
  const problem = problemOf(row, stored);
  if (problem) return problem;
  const aircraft = aircraftOf(input, known);
  if ("error" in aircraft) return aircraft;
  const clash = clashOf(row);
  if (clash) return clash;
  const record = recordOf(row);
  // A codeshare's operating flight belongs to the flight it was read with.
  const moved = record.date !== stored.date || record.flight !== stored.flight || record.origin !== stored.origin || record.destination !== stored.destination;
  // A new seat says nothing about the times: where they come from and how long
  // the flight took stay as they were.
  if (!moved && record.depart === stored.depart && record.arrive === stored.arrive) {
    Object.assign(record, { arrivalDayOffset: stored.arrival_day_offset, durationMinutes: stored.duration_minutes, timeSource: stored.time_source, km: stored.km });
  }
  // Corrected by hand, the flight is the reader's own: taking back the import
  // it came in with no longer removes it.
  database().prepare(`UPDATE flights SET date = ?, flight = ?, airline = ?, origin = ?, destination = ?, depart = ?, arrive = ?,
      arrival_day_offset = ?, duration_minutes = ?, time_source = ?, km = ?, seat = ?, cabin = ?, note = ?, aircraft = ?,
      operation = CASE WHEN ? THEN NULL ELSE operation END, import_id = NULL, updated_at = ?
    WHERE user_id = ? AND id = ?`).run(
    record.date, record.flight, record.airline, record.origin, record.destination, record.depart, record.arrive,
    record.arrivalDayOffset, record.durationMinutes, record.timeSource, record.km, record.seat, record.cabin, record.note || null,
    aircraft.aircraft ? JSON.stringify(aircraft.aircraft) : null, moved ? 1 : 0, now(), userId, id,
  );
  return saved(id, record);
}
