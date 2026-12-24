import { airport } from "../gazetteer";
import { readAirport } from "../airportSearch";
import { cabinOf } from "./cabins";
import { dayOfDateTime, parseClock, parseDay, parseMinutes, today } from "./dates";
import { readRows, stopsOf, type Sheet } from "./table";
import { settleMoments } from "./moments";
import { blank, type Candidate, type Moment } from "./types";

// Exports with a known layout, read without the model. Each reader returns
// null when the file is not its format, so the next one can try.

type Table = string[][];
const key = (text: string) => text.toLowerCase().replace(/[\s_()（）:：.-]+/g, " ").trim();

function columns(header: string[]) {
  const index = new Map(header.map((name, position) => [key(name), position]));
  return (...names: string[]) => {
    for (const name of names) { const position = index.get(key(name)); if (position !== undefined) return position; }
    return -1;
  };
}
const cell = (row: string[], position: number) => (position >= 0 ? row[position] ?? "" : "").trim();
const unknown = (value: string) => value === "\\N" || value === "N/A" ? "" : value;

// Flighty: Airline (ICAO or IATA) and Flight (number) in two columns, local
// date-times per airport, Canceled as true/false.
function flighty(table: Table, source: string): Candidate[] | null {
  const column = columns(table[0]);
  const airline = column("Airline"), flight = column("Flight"), from = column("From"), to = column("To");
  const takeoff = column("Take off (Scheduled)"), takeoffActual = column("Take off (Actual)");
  const gateOut = column("Gate Departure (Scheduled)"), gateOutActual = column("Gate Departure (Actual)");
  const gateIn = column("Gate Arrival (Scheduled)"), gateInActual = column("Gate Arrival (Actual)");
  const landing = column("Landing (Scheduled)"), landingActual = column("Landing (Actual)");
  if (airline < 0 || flight < 0 || from < 0 || to < 0 || (takeoff < 0 && gateOut < 0)) return null;
  const date = column("Date"), diverted = column("Diverted To");
  return table.slice(1).map((row) => {
    // Scheduled gate times, as a timetable and a ticket give them; actual ones when that is all there is.
    const out = [gateOut, takeoff, gateOutActual, takeoffActual].map((position) => cell(row, position)).find(Boolean) ?? "";
    const into = [gateIn, landing, gateInActual, landingActual].map((position) => cell(row, position)).find(Boolean) ?? "";
    const candidate = blank(source);
    candidate.date = dayOfDateTime(out) || parseDay(cell(row, date));
    candidate.airline = cell(row, airline);
    candidate.flight = `${cell(row, airline)}${cell(row, flight)}`;
    candidate.origin = cell(row, from);
    candidate.destination = cell(row, diverted) || cell(row, to);
    candidate.depart = parseClock(out);
    candidate.arrive = parseClock(into);
    candidate.arrivalDate = dayOfDateTime(into);
    candidate.seat = cell(row, column("Seat"));
    candidate.note = cell(row, column("Notes"));
    candidate.cabin = cabinOf(cell(row, column("Cabin Class")));
    candidate.aircraft = cell(row, column("Aircraft Type Name"));
    candidate.registration = cell(row, column("Tail Number"));
    candidate.status = /^true$/i.test(cell(row, column("Canceled"))) ? "cancelled" : "unknown";
    return candidate;
  });
}

// Flightradar24 (my.flightradar24.com): "Name / City (IATA/ICAO)" airports,
// "Name (IATA/ICAO)" airlines, 00:00:00 for a time nobody entered.
function flightradar(table: Table, source: string): Candidate[] | null {
  const column = columns(table[0]);
  const date = column("Date"), number = column("Flight number"), from = column("From"), to = column("To");
  if (date < 0 || number < 0 || from < 0 || to < 0 || column("Dep time") < 0) return null;
  const SEATS: Record<string, string> = { "1": "economy", "2": "business", "3": "first", "4": "premium" };
  return table.slice(1).map((row) => {
    const candidate = blank(source);
    const clock = (position: number) => { const value = cell(row, position); return value === "00:00:00" ? "" : parseClock(value); };
    candidate.date = parseDay(cell(row, date));
    candidate.flight = cell(row, number);
    candidate.airline = cell(row, column("Airline")).match(/\(([A-Z0-9]{2})\/?/)?.[1] ?? cell(row, column("Airline"));
    candidate.origin = cell(row, from);
    candidate.destination = cell(row, to);
    candidate.depart = clock(column("Dep time"));
    candidate.arrive = clock(column("Arr time"));
    candidate.minutes = parseMinutes(cell(row, column("Duration")));
    candidate.seat = cell(row, column("Seat number"));
    candidate.note = cell(row, column("Note"));
    candidate.cabin = SEATS[cell(row, column("Flight class"))] ?? cabinOf(cell(row, column("Flight class")));
    candidate.aircraft = cell(row, column("Aircraft"));
    candidate.registration = cell(row, column("Registration"));
    return candidate;
  });
}

// OpenFlights: \N or N/A for nothing, OIDs at the end.
function openflights(table: Table, source: string): Candidate[] | null {
  const column = columns(table[0]);
  const date = column("Date"), from = column("From"), to = column("To"), number = column("Flight Number");
  if (date < 0 || from < 0 || to < 0 || number < 0 || (column("From OID") < 0 && column("Distance") < 0)) return null;
  return table.slice(1).map((row) => {
    const candidate = blank(source);
    const value = (position: number) => unknown(cell(row, position));
    candidate.date = parseDay(value(date));
    candidate.depart = parseClock(value(date));
    candidate.flight = value(number);
    candidate.airline = value(column("Airline"));
    candidate.origin = value(from);
    candidate.destination = value(to);
    candidate.minutes = parseMinutes(value(column("Duration")));
    candidate.seat = value(column("Seat"));
    candidate.note = value(column("Note"));
    candidate.cabin = cabinOf(value(column("Class")));
    candidate.aircraft = value(column("Plane"));
    candidate.registration = value(column("Registration"));
    return candidate;
  });
}

export type TableRead = { format: string; candidates: Candidate[]; clean: number; open: string; headed: boolean; left?: string[]; ground?: string[] };

// An app's export by its own columns, else any table by what its cells hold.
export function readTable(sheets: Sheet[], source: string, format = "CSV", logged?: Map<string, string>): TableRead | null {
  const [first] = sheets;
  if (first && first.rows.length > 1) {
    for (const [name, reader] of [["Flighty", flighty], ["Flightradar24", flightradar], ["OpenFlights", openflights]] as const) {
      const candidates = reader(first.rows, source);
      if (candidates) return { format: name, candidates: candidates.filter((candidate) => candidate.date || candidate.origin || candidate.flight), clean: 1, open: "", headed: true };
    }
  }
  const read = readRows(sheets, source, logged);
  return read ? { format, ...read } : null;
}

// Flyprint's own export (format "flyprint", or "waypoint" before the rename)
// and the archive format of earlier releases.
export function readJson(value: unknown, source: string): { format: string; candidates: Candidate[] } | null {
  const list = Array.isArray(value) ? value : (value as { flights?: unknown })?.flights;
  if (!Array.isArray(list) || !list.length) return null;
  const travellers = new Map(((value as { travellers?: { id: string; label: string }[] })?.travellers ?? []).map((traveller) => [traveller.id, traveller.label]));
  const candidates: Candidate[] = [];
  for (const item of list as Record<string, unknown>[]) {
    if (!item || typeof item !== "object" || typeof item.origin !== "string" || typeof item.destination !== "string" || typeof item.date !== "string") return null;
    const text = (name: string) => typeof item[name] === "string" ? (item[name] as string) : "";
    const candidate = blank(source);
    candidate.date = parseDay(text("date"));
    candidate.flight = text("flight");
    candidate.airline = text("airline");
    candidate.origin = text("origin");
    candidate.destination = text("destination");
    candidate.depart = parseClock(text("depart"));
    candidate.arrive = parseClock(text("arrive"));
    const offset = Number(item.arrivalDayOffset);
    if (candidate.date && Number.isFinite(offset) && offset !== 0) candidate.arrivalDate = new Date(Date.parse(`${candidate.date}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
    candidate.seat = text("seat");
    candidate.note = text("note");
    candidate.cabin = cabinOf(text("cabin"));
    const aircraft = item.aircraft as { model?: string; registration?: string } | undefined;
    candidate.aircraft = aircraft?.model ?? "";
    candidate.registration = aircraft?.registration ?? "";
    const ids = Array.isArray(item.travellerIds) ? item.travellerIds as string[] : typeof item.travellerId === "string" ? [item.travellerId] : [];
    candidate.passenger = ids.map((id) => travellers.get(id) ?? id).join(" · ");
    candidates.push(candidate);
  }
  return { format: "Flyprint", candidates };
}

// IATA Bar Coded Boarding Pass (Resolution 792), as in an Apple Wallet pass
// or a boarding pass's barcode text. The date is a day of the year without
// one, so the year is the one that puts the flight nearest the pass's own date.
const COMPARTMENTS: Record<string, string> = { F: "first", A: "first", P: "first", J: "business", C: "business", D: "business", I: "business", Z: "business", R: "business", W: "premium", E: "premium" };

export function readBoardingPass(message: string, source: string, around?: string): Candidate[] | null {
  const text = message.replace(/\r?\n/g, "");
  if (!/^M[1-4]/.test(text) || text.length < 58) return null;
  const legs = Number(text[1]);
  const passenger = text.slice(2, 22).trim().replace("/", " ");
  const reference = around && /^\d{4}-\d{2}-\d{2}/.test(around) ? around.slice(0, 10) : today();
  const candidates: Candidate[] = [];
  let at = 23;
  for (let leg = 0; leg < legs && at + 37 <= text.length; leg++) {
    const field = (offset: number, length: number) => text.slice(at + offset, at + offset + length).trim();
    const julian = Number(field(21, 3));
    const candidate = blank(source);
    candidate.origin = field(7, 3);
    candidate.destination = field(10, 3);
    const carrier = field(13, 3);
    candidate.airline = carrier;
    candidate.flight = `${carrier}${field(16, 5).replace(/^0+/, "")}`;
    if (julian >= 1 && julian <= 366) {
      const base = Number(reference.slice(0, 4));
      const options = [base - 1, base, base + 1].map((year) => new Date(Date.UTC(year, 0, julian)).toISOString().slice(0, 10));
      const distance = (date: string) => Math.abs(Date.parse(date) - Date.parse(reference));
      // With the pass's own date, the nearest year; without it, the latest one
      // already flown, since passes are logged after the flight.
      candidate.date = around
        ? options.sort((a, b) => distance(a) - distance(b))[0]
        : options.filter((date) => Date.parse(date) <= Date.parse(reference) + 2 * 86_400_000).pop() ?? options[0];
      candidate.sure = !!around;
    }
    candidate.cabin = COMPARTMENTS[field(24, 1)] ?? (field(24, 1) ? "economy" : "");
    candidate.seat = field(25, 4).replace(/^0+/, "");
    candidate.passenger = passenger;
    candidates.push(candidate);
    const conditional = parseInt(text.slice(at + 35, at + 37), 16);
    at += 37 + (Number.isFinite(conditional) ? conditional : 0);
  }
  return candidates.length ? candidates : null;
}

// Calendar files (TripIt, airline and mail apps): one event per flight, its
// text naming the flight and usually both airports. Times carry the zone they
// were written in, which is often the reader's home rather than the airport's.
export function readCalendar(text: string, source: string): Candidate[] | null {
  if (!/BEGIN:VCALENDAR/i.test(text)) return null;
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  const candidates: Candidate[] = [];
  for (const event of unfolded.split(/BEGIN:VEVENT/i).slice(1)) {
    const field = (name: string) => event.match(new RegExp(`^${name}(;[^:\\r\\n]*)?:(.*)$`, "im"));
    const plain = (name: string) => (field(name)?.[2] ?? "").replace(/\\([,;])/g, "$1").replace(/\\n/gi, "\n").trim();
    const summary = plain("SUMMARY"), location = plain("LOCATION"), description = plain("DESCRIPTION").slice(0, 2000);
    const words = [summary, location, description].join("\n");
    const number = words.match(/(?<![A-Z0-9])([A-Z][A-Z0-9]|[0-9][A-Z])\s?0*(\d{1,4})(?![A-Z0-9:])/);
    if (!number) continue;
    const route = words.match(/\b([A-Z]{3})\b\s*(?:to|→|->|–|-|—|至|到)\s*\b([A-Z]{3})\b/);
    const coded = route && airport(route[1]) && airport(route[2]) ? [route[1], route[2]] : null;
    // "Flight to Tokyo (CX 520)", "HKG 08:10 – …": what the words give, the
    // timetable completes later.
    const written = coded ?? endsIn(summary, location);
    // A birthday beside "A4 2" is not a flight: something else has to say so.
    if (!written[0] && !written[1] && !/flight|航班|✈|\bfly\b|vuelo|flug\b|フライト/i.test(words)) continue;
    const candidate = blank(source);
    candidate.flight = `${number[1]}${number[2]}`;
    candidate.origin = written[0];
    candidate.destination = written[1];
    candidate.start = momentIn(field("DTSTART"));
    candidate.end = momentIn(field("DTEND"));
    if (/^CANCELLED/i.test(plain("STATUS"))) candidate.status = "cancelled";
    const seat = description.match(/(?:seat|座位)[^\n\d]{0,12}(\d{1,2}[A-L])\b/i)?.[1];
    if (seat) candidate.seat = seat;
    settleMoments(candidate);
    candidates.push(candidate);
  }
  return candidates.length ? candidates : null;
}

function endsIn(summary: string, location: string): [string, string] {
  const bare = summary.replace(/[(（].*?[)）]/g, " ").replace(/\b(flight|vuelo|flug)\b|航班|✈️?/gi, " ").replace(/(?<![A-Z0-9])(?:[A-Z][A-Z0-9]|[0-9][A-Z])\s?\d{1,4}(?![A-Z0-9])/g, " ").replace(/^[\s:：,·|-]+|[\s:：,·|-]+$/g, "").trim();
  const stops = stopsOf(bare);
  if (stops?.length === 2) return [stops[0], stops[1]];
  const place = (value: string) => { const found = readAirport(value); return "code" in found || found.among.length ? value : ""; };
  const to = bare.match(/^(?:to|nach|飞往|飛往|去)\s*(.+)$/i)?.[1] ?? "";
  // Google puts the airport the flight leaves from in the event's place.
  return [place(location.split("\n")[0]), place(to)];
}

function momentIn(match: RegExpMatchArray | null): Moment | undefined {
  const parts = match?.[2]?.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})\d{0,2}(Z?))?$/);
  if (!parts) return undefined;
  const [, year, month, date, hour, minute, utc] = parts;
  const day = `${year}-${month}-${date}`;
  if (!hour) return { date: day, time: "", zone: "" };
  return { date: day, time: `${hour}:${minute}`, zone: utc ? "UTC" : match?.[1]?.match(/TZID="?([^";:]+)/i)?.[1] ?? "" };
}
