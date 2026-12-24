import { airport } from "../gazetteer";
import { readAirport } from "../airportSearch";
import { zonedInstant } from "../time";
import type { Candidate, Moment } from "./types";

const known = new Map<string, boolean>();
function isZone(zone: string) {
  if (!known.has(zone)) { let good = true; try { new Intl.DateTimeFormat("en", { timeZone: zone }); } catch { good = false; } known.set(zone, good); }
  return known.get(zone)!;
}

// A calendar's instant on the clock of the airport it happens at. A time
// without a zone is already the local one.
function localAt(moment: Moment, code: string) {
  if (!moment.time) return { date: moment.date, time: "" };
  const tz = airport(code)?.tz;
  if (!moment.zone || moment.zone === tz || !isZone(moment.zone)) return { date: moment.date, time: moment.time };
  if (!tz) return null;
  const local = new Intl.DateTimeFormat("sv-SE", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(zonedInstant(moment.date, moment.time, moment.zone)));
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

// Puts a calendar event's times on the airports' own clocks once they are
// known; until then the day stands as written and the clocks stay empty.
export function settleMoments(candidate: Candidate) {
  const code = (text: string) => { const found = readAirport(text); return "code" in found ? found.code : ""; };
  if (candidate.start) {
    const local = localAt(candidate.start, code(candidate.origin));
    candidate.date = local?.date ?? candidate.start.date;
    candidate.depart = local?.time ?? "";
  }
  if (candidate.end) {
    const local = localAt(candidate.end, code(candidate.destination));
    candidate.arrive = local?.time ?? "";
    candidate.arrivalDate = local?.time ? local.date : "";
  }
}
