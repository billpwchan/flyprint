import { compareText, type Flight } from "./data";
import { metroOf, near, positionOf } from "./places";

// The order flights were flown in. A clock cannot say it: a flight east over
// the date line lands before it left, and the next one leaves "earlier" the
// same day. The instant each left can, and where a time is missing, so can the
// places: nobody leaves a city before getting there. The server works it out
// once and numbers the flights (`nth`), so every page tells them alike, the
// public one too, which is never told the instants.

const DAY = 86_400_000;
const MOST = 6;

// Where only the date is known, noon there; the sun stands in for a zone.
function leftAt(flight: Flight) {
  if (flight.departAt !== undefined) return flight.departAt;
  const clock = /^(\d{2}):(\d{2})$/.exec(flight.depart);
  const minutes = clock ? Number(clock[1]) * 60 + Number(clock[2]) : 720;
  return Date.parse(`${flight.date}T00:00:00Z`) + minutes * 60_000 - (positionOf(flight.origin)?.[0] ?? 0) / 360 * DAY;
}

export function inOrder<T extends Flight>(flights: T[]): T[] {
  if (flights.every((flight) => flight.nth !== undefined)) return [...flights].sort((a, b) => a.nth! - b.nth!);
  const line = flights.map((flight) => ({ flight, at: leftAt(flight) }))
    .sort((a, b) => a.at - b.at || compareText(`${a.flight.origin}${a.flight.destination}${a.flight.id}`, `${b.flight.origin}${b.flight.destination}${b.flight.id}`))
    .map((entry) => entry.flight);
  const uses = new Map<string, number>();
  for (const flight of line) for (const code of [flight.origin, flight.destination]) uses.set(metroOf(code), (uses.get(metroOf(code)) ?? 0) + 1);
  for (let start = 0, end = 1; start < line.length; start = end, end++) {
    while (end < line.length && line[end].date === line[start].date) end++;
    const day = line.slice(start, end);
    if (day.length > 1 && day.length <= MOST && day.some((flight) => flight.departAt === undefined)) line.splice(start, day.length, ...joined(day, line[start - 1], line[end], uses));
  }
  return line;
}

// One day's flights with a time missing, put so that each leaves from where
// the one before it landed. Two known instants never change places; of equal
// ways round, the one that sets out from the city they use most.
function joined<T extends Flight>(day: T[], before: T | undefined, after: T | undefined, uses: Map<string, number>) {
  let best = day, most = -1;
  const meets = (landed: T | undefined, leaving: T | undefined) => landed && leaving && near(landed.destination, leaving.origin) ? 1 : 0;
  const walk = (taken: T[], left: T[]) => {
    if (!left.length) {
      const joins = taken.reduce((sum, flight, index) => sum + meets(taken[index - 1] ?? before, flight), 0) + meets(taken.at(-1), after);
      const score = joins + (uses.get(metroOf(taken[0].origin)) ?? 0) / 1e6;
      if (score > most) { most = score; best = taken; }
      return;
    }
    for (const flight of left) {
      if (flight.departAt !== undefined && left.some((other) => other.departAt !== undefined && other.departAt < flight.departAt!)) continue;
      walk([...taken, flight], left.filter((other) => other !== flight));
    }
  };
  walk([], day);
  return best;
}

export const oldestFirst = (a: Flight, b: Flight) => a.nth !== undefined && b.nth !== undefined ? a.nth - b.nth
  : a.date.localeCompare(b.date) || leftAt(a) - leftAt(b) || compareText(a.id, b.id);
export const newestFirst = (a: Flight, b: Flight) => oldestFirst(b, a);

// Numbered in the order flown.
export const numbered = <T extends Flight>(flights: T[]): T[] => inOrder(flights).map((flight, index) => ({ ...flight, nth: index }));

// Two people's flights in one line, each one's own order kept; a flight both
// took is in both lists, under one id.
export function interleaved<T extends Flight>(mine: T[], theirs: T[]): T[] {
  const line: T[] = [], a = inOrder(mine), b = inOrder(theirs), shared = new Set(b.map((flight) => flight.id));
  const done = new Set<string>();
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    const x = a[i], y = b[j];
    if (x && done.has(x.id)) { i++; continue; }
    if (y && done.has(y.id)) { j++; continue; }
    const waits = x && y && x.id !== y.id && shared.has(x.id);
    const pick = !y || (x && !waits && (x.id === y.id || a.some((flight) => flight.id === y.id) || leftAt(x) <= leftAt(y))) ? x : y;
    line.push(pick);
    done.add(pick.id);
  }
  return line.map((flight, index) => ({ ...flight, nth: index }));
}
