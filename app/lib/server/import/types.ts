import type { TimeSource } from "../../data";
import type { Leg } from "../timetable";

// A flight as a source states it, before codes are checked and times worked out.
export type Candidate = {
  date: string; flight: string; airline: string; origin: string; destination: string;
  depart: string; arrive: string; arrivalDate: string;
  seat: string; cabin: string; note?: string; aircraft: string; registration: string;
  passenger: string; status: "flown" | "upcoming" | "cancelled" | "unknown";
  sure: boolean; source: string;
  // Its own words say it was called off, or perhaps something else was: left unticked, and never by itself a reason to touch the log.
  doubted?: "off" | "perhaps";
  // Minutes in the air as the source gives them; 0 when it does not.
  minutes?: number;
  // The flight in the log a row of our own spreadsheet came from.
  id?: string;
  // The logged flight the reader said a row is, though its day or number reads otherwise.
  same?: string;
  // The same flight's other numbers (a codeshare).
  also?: string[];
  // The day read the other way round, when 03/05 could be either.
  other?: string;
  // A day written without its year, "07-03", and nothing around it to say which.
  yearless?: string;
  // The same read the other way round.
  yearlessOther?: string;
  // The day of the row above, for one that has none of its own: the reader is asked.
  above?: string;
  // Instants in the zone the source wrote them in, until both airports are known.
  start?: Moment; end?: Moment;
  // The day it landed, where the source knows only that (a border record).
  landed?: string;
};
export type Moment = { date: string; time: string; zone: string };

export const blank = (source: string): Candidate => ({
  date: "", flight: "", airline: "", origin: "", destination: "", depart: "", arrive: "", arrivalDate: "",
  seat: "", cabin: "", aircraft: "", registration: "", passenger: "", status: "unknown", sure: true, source,
});

// What the reader can change on a row before it is saved.
export type Fields = { date: string; flight: string; origin: string; destination: string; depart: string; arrive: string; seat: string; cabin: string; note?: string };
export const EDITABLE = ["date", "flight", "origin", "destination", "depart", "arrive", "seat", "cabin", "note"] as const;
// The longest line kept about a flight.
export const NOTE = 500;

export type Problem = "date" | "origin" | "destination" | "same_airport" | "flight" | "time";

// What the source says differently about a flight in the log; from is empty where the log says nothing.
export type Change = { field: "date" | "depart" | "arrive" | "seat" | "cabin" | "flight" | "origin" | "destination" | "aircraft" | "note"; from: string; to: string };

export type DraftRow = {
  key: string;
  include: boolean;
  // update: a flight still ahead whose times or seat changed; remove: one the
  // source says was cancelled; fill: one already logged, with blanks this file
  // has the answer to; differ: one already logged that this file tells
  // differently, for the reader to judge. All act on the flight in duplicateOf.
  state: "new" | "update" | "fill" | "differ" | "remove" | "duplicate" | "cancelled" | "problem";
  problems: Problem[];
  fields: Fields;
  candidate: Candidate;
  airline: string;
  km: number;
  durationMinutes: number;
  arrivalDayOffset: number;
  timeSource: TimeSource;
  sources: string[];
  sure: boolean;
  upcoming: boolean;
  duplicateOf: string | null;
  // Matched only probably: another number on the same day and route, or the same flight a day apart.
  likely?: boolean;
  // That flight as it is logged, for the reader to compare.
  near?: Pick<Fields, "date" | "flight" | "origin" | "destination">;
  changes?: Change[];
  // Read from the flight number rather than from the source; "old" when the
  // number may have flown another route in that year.
  filled?: "timetable" | "old";
  // Routes the number flew, when more than one fits.
  choices?: Leg[];
  // The other airports a city's name could mean.
  among?: { origin?: string[]; destination?: string[] };
  // Every such question has been answered; it stays up, so the answer can be changed.
  settled?: boolean;
  // Another row of this import on the same day and route under another number.
  twin?: string;
};

// Went wrong on this side, not in the file: it is worth reading again as it is.
export const OURS = new Set(["model_failed", "model_unavailable", "quota", "trial_quota", "interrupted", "server"]);

// open: a date as written that could be read two ways. cut: rows left unread
// because the file is longer than one import takes. lines: written lines nobody could read as a flight. ground: lines that went by train or by road.
export type SourceReport = { name: string; size: number; format: string; flights: number; error: string | null; open?: string; cut?: number; skipped?: number; unread?: number; lines?: string[]; ground?: string[] };
