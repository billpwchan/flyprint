import type { TimeSource } from "../../data";
import type { Leg } from "../timetable";

// A flight as a source states it, before codes are checked and times worked out.
export type Candidate = {
  date: string; flight: string; airline: string; origin: string; destination: string;
  depart: string; arrive: string; arrivalDate: string;
  seat: string; cabin: string; aircraft: string; registration: string;
  passenger: string; status: "flown" | "upcoming" | "cancelled" | "unknown";
  sure: boolean; source: string;
  // Minutes in the air as the source gives them; 0 when it does not.
  minutes?: number;
  // The same flight's other numbers (a codeshare).
  also?: string[];
  // The day read the other way round, when 03/05 could be either.
  other?: string;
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
export type Fields = { date: string; flight: string; origin: string; destination: string; depart: string; arrive: string; seat: string; cabin: string };
export const EDITABLE = ["date", "flight", "origin", "destination", "depart", "arrive", "seat", "cabin"] as const;

export type Problem = "date" | "origin" | "destination" | "same_airport" | "flight" | "time";

// What a newer itinerary says differently about a flight still ahead.
export type Change = { field: "depart" | "arrive" | "seat" | "cabin"; from: string; to: string };

export type DraftRow = {
  key: string;
  include: boolean;
  // update: a flight still ahead whose times or seat changed; remove: one the
  // source says was cancelled. Both act on the logged flight in duplicateOf.
  state: "new" | "update" | "remove" | "duplicate" | "cancelled" | "problem";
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
  changes?: Change[];
  // Read from the flight number rather than from the source; "old" when the
  // number may have flown another route in that year.
  filled?: "timetable" | "old";
  // Routes the number flew, when more than one fits.
  choices?: Leg[];
  // The other airports a city's name could mean.
  among?: { origin?: string[]; destination?: string[] };
  // Another row of this import on the same day and route under another number.
  twin?: string;
};

// Went wrong on this side, not in the file: it is worth reading again as it is.
export const OURS = new Set(["model_failed", "model_unavailable", "quota", "trial_quota", "interrupted", "server"]);

// open: a date as written that could be read two ways. cut: rows left unread
// because the file is longer than one import takes.
export type SourceReport = { name: string; size: number; format: string; flights: number; error: string | null; open?: string; cut?: number; skipped?: number; unread?: number };
