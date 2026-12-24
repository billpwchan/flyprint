import type { Flight } from "./data";
import { angularDistance, type LngLat } from "./geo";
import { metroOf, positionOf } from "./places";
import { arrivalDay, byTime, dayOf, near, residenceOf } from "./residence";

// Where two people were, read from both their flights, and what that says
// about them: the times they were in one place before they first flew
// together, the times they came back to each other after, and how far apart
// they were on any day.
//
// Between two flights someone is where the first one landed, as long as the
// next one leaves from there or nearby. When it leaves from somewhere far they
// travelled by land, and nothing is claimed about the days between.

const EARTH_KM = 6371;
// Longer than this away from home without a flight says nothing about where they were.
const SILENT_DAYS = 120;
// At home a gap says less, but a log this quiet may simply be missing flights.
const SILENT_HOME_DAYS = 1500;
// After the last flight they are taken to be there today for this long, or at
// home for longer; past that the log may simply have stopped.
const OPEN_DAYS = 45, OPEN_HOME_DAYS = 540;
// Two passes through one airport this many minutes apart count as crossing there.
const CROSS_MINUTES = 6 * 60;
// Missing each other by up to this many days is close enough to tell.
const MISS_DAYS = 7;
// Apart for at least this long before being together again is worth a line.
const APART_DAYS = 14;
// Living in one city at once for less than this is chance bookkeeping, not a
// fact; time away of up to this long does not end it.
const NEIGHBOUR_DAYS = 60, NEIGHBOUR_GAP = 120;
// Leaving a city as the other arrives is being there together only from this many minutes on.
const TOGETHER_MINUTES = 3 * 60;
// Farther apart than this is worth a line.
export const FAR_KM = 1500;

// landed and left: the flights that began and ended it. left is null when the log
// does not say how it ended, and `to` is then only as far as it is taken to last.
export type Stay = { code: string; from: number; to: number; home: boolean; landed: Flight | null; left: Flight | null };
export type Side = "me" | "them";

export const kmApart = (a: LngLat, b: LngLat) => Math.round(angularDistance(a, b) * EARTH_KM);
export const dayText = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10);

const minutesOf = (clock: string) => /^\d{2}:\d{2}$/.test(clock) ? Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)) : null;

// One person's days on the ground, in order. Days nothing is known about are left out.
export function staysOf(archive: Flight[], today: number): Stay[] {
  const { flights, before, after } = residenceOf(archive);
  if (!flights.length) return [];
  const stays: Stay[] = [{ code: flights[0].origin, from: dayOf(flights[0].date), to: dayOf(flights[0].date), home: near(flights[0].origin, before[0]), landed: null, left: flights[0] }];
  flights.forEach((flight, index) => {
    const from = arrivalDay(flight), next = flights[index + 1], home = near(flight.destination, after[index]);
    if (!next) {
      if (from <= today) stays.push({ code: flight.destination, from, to: home ? Math.min(today, from + OPEN_HOME_DAYS) : today - from <= OPEN_DAYS ? today : from, home, landed: flight, left: null });
      return;
    }
    const to = Math.max(from, dayOf(next.date));
    if (near(flight.destination, next.origin) && to - from <= (home ? SILENT_HOME_DAYS : SILENT_DAYS)) stays.push({ code: flight.destination, from, to, home, landed: flight, left: next });
    else {
      stays.push({ code: flight.destination, from, to: from, home, landed: flight, left: null });
      stays.push({ code: next.origin, from: to, to, home: near(next.origin, before[index + 1]), landed: null, left: next });
    }
  });
  return stays;
}

// Flights are named by id throughout.
// Something that nearly brought them together before their first flight.
// airport: through one airport on one day, minutes apart when both clocks are known.
// same: both visiting one city on the same days. miss: the same city, days apart.
// visit: one of them came to the city the other lived in. neighbours: both lived there.
export type Crossing =
  | { kind: "airport"; date: string; code: string; minutes: number | null; mine: string; theirs: string }
  | { kind: "same"; date: string; until: string; code: string; days: number; mine: string; theirs: string }
  | { kind: "miss"; date: string; code: string; days: number; first: Side; mine: string; theirs: string }
  | { kind: "visit"; date: string; code: string; who: Side; times: number; flights: string[] }
  | { kind: "neighbours"; date: string; until: string; code: string; days: number };

// Coming back to each other. how: one flew to where the other was, one came
// home to them, or both landed somewhere else.
export type Reunion = { date: string; code: string; days: number; how: "came" | "home" | "met"; who: Side; mine: string | null; theirs: string | null };

type Pass = { code: string; date: string; minutes: number | null; flight: Flight };
const passesOf = (flights: Flight[]): Pass[] => flights.flatMap((flight) => {
  const clock = (value: string) => flight.timeSource === "estimated" ? null : minutesOf(value);
  return [
    { code: flight.origin, date: flight.date, minutes: clock(flight.depart), flight },
    { code: flight.destination, date: dayText(arrivalDay(flight)), minutes: clock(flight.arrive), flight },
  ];
});

const overlap = (a: Stay, b: Stay) => ({ from: Math.max(a.from, b.from), to: Math.min(a.to, b.to) });

// The crossings before `until` (their first flight together), oldest first.
export function crossingsOf(mine: Flight[], theirs: Flight[], until: string | null, today: number): Crossing[] {
  const limit = until ? dayOf(until) : today;
  const early = (list: Flight[]) => list.filter((flight) => dayOf(flight.date) < limit && flight.side !== "both");
  const a = staysOf(mine, today).filter((stay) => stay.from < limit), b = staysOf(theirs, today).filter((stay) => stay.from < limit);
  const found: Crossing[] = [];

  const theirPasses = new Map<string, Pass[]>();
  for (const pass of passesOf(early(theirs))) { const key = `${pass.code} ${pass.date}`; theirPasses.set(key, [...(theirPasses.get(key) ?? []), pass]); }
  const airportDays = new Map<string, Extract<Crossing, { kind: "airport" }>>();
  for (const pass of passesOf(early(mine))) {
    for (const other of theirPasses.get(`${pass.code} ${pass.date}`) ?? []) {
      const minutes = pass.minutes !== null && other.minutes !== null ? Math.abs(pass.minutes - other.minutes) : null;
      if (minutes !== null && minutes > CROSS_MINUTES) continue;
      const known = airportDays.get(pass.date);
      if (!known || (minutes ?? 1440) < (known.minutes ?? 1440)) airportDays.set(pass.date, { kind: "airport", date: pass.date, code: pass.code, minutes, mine: pass.flight.id, theirs: other.flight.id });
    }
  }
  found.push(...airportDays.values());

  const met = new Set<string>();
  const visits = new Map<string, Extract<Crossing, { kind: "visit" }>>();
  const shared = new Map<string, Extract<Crossing, { kind: "neighbours" }>[]>();
  for (const x of a) for (const y of b) {
    if (metroOf(x.code) !== metroOf(y.code)) continue;
    const metro = metroOf(x.code);
    const both = overlap(x, y), to = Math.min(both.to, limit), days = to - both.from;
    if (x.home && y.home) {
      if (days <= 0) continue;
      // A trip away does not end living there; years somewhere else do.
      const periods = shared.get(metro) ?? [], last = periods.at(-1);
      if (last && both.from - dayOf(last.until) <= NEIGHBOUR_GAP) { last.until = dayText(Math.max(dayOf(last.until), to)); last.days += days; }
      else shared.set(metro, [...periods, { kind: "neighbours", date: dayText(both.from), until: dayText(to), code: x.code, days }]);
    } else if (x.home || y.home) {
      const guest = x.home ? y : x;
      if (days < 1 || !guest.landed || guest.to - guest.from < 1) continue;
      const who: Side = x.home ? "them" : "me", key = `${who} ${metro}`, last = visits.get(key);
      // One visit is one, however often the one who lives there was away during it.
      if (last?.flights.includes(guest.landed.id)) continue;
      if (last) { last.times++; last.flights.push(guest.landed.id); if (dayText(both.from) < last.date) last.date = dayText(both.from); }
      else visits.set(key, { kind: "visit", date: dayText(both.from), code: guest.code, who, times: 1, flights: [guest.landed.id] });
    } else if (x.landed && y.landed && x.to > x.from && y.to > y.from) {
      if (days >= 1) { met.add(`${metro} ${x.landed.id}`); met.add(`${metro} ${y.landed.id}`); found.push({ kind: "same", date: dayText(both.from), until: dayText(to), code: x.code, days, mine: x.landed.id, theirs: y.landed.id }); }
      // Only a flight out says when someone left.
      else if ((x.from < y.from ? x : y).left && both.from - both.to <= MISS_DAYS && both.from < limit) found.push({ kind: "miss", date: dayText(both.from), code: x.code, days: both.from - both.to, first: x.from < y.from ? "me" : "them", mine: x.landed.id, theirs: y.landed.id });
    }
  }
  found.push(...visits.values(), ...[...shared.values()].flat().filter((entry) => entry.days >= NEIGHBOUR_DAYS));
  // Missing each other is no news on a visit that did overlap, or on the day they crossed at the airport.
  return found.filter((entry) => entry.kind !== "miss" || (!airportDays.has(entry.date) && !met.has(`${metroOf(entry.code)} ${entry.mine}`) && !met.has(`${metroOf(entry.code)} ${entry.theirs}`)))
    .sort((p, q) => p.date < q.date ? -1 : p.date > q.date ? 1 : 0);
}

export const strength = (entry: Crossing) => entry.kind === "airport" ? (entry.minutes === null ? 60 : 100 - entry.minutes / 6)
  : entry.kind === "same" ? 90 + Math.min(9, entry.days)
  : entry.kind === "neighbours" ? 85
  : entry.kind === "miss" ? 78 - entry.days * 5
  : 50 + Math.min(20, entry.times);

// The most striking few, still in the order they happened.
export const strongest = (crossings: Crossing[], count: number) => {
  const kept = new Set([...crossings].sort((a, b) => strength(b) - strength(a)).slice(0, count));
  return crossings.filter((entry) => kept.has(entry));
};

export type Span = { from: number; to: number };

// Minutes both were in one place on the one day their stays touch: from the
// later landing to the earlier take-off. Nothing when a clock is not known.
function minutesTogether(x: Stay, y: Stay, day: number) {
  const span = (stay: Stay) => {
    const arrived = stay.from === day && stay.landed, leaves = stay.to === day && stay.left;
    const clock = (flight: Flight, value: string) => flight.timeSource === "estimated" ? null : minutesOf(value);
    return [arrived ? clock(arrived, arrived.arrive) : 0, leaves ? clock(leaves, leaves.depart) : 1440] as const;
  };
  const [a, b] = span(x), [c, d] = span(y);
  return a === null || b === null || c === null || d === null ? 0 : Math.min(b, d) - Math.max(a, c);
}
const sameFlight = (a: Flight | null, b: Flight | null) => !!a && a.id === b?.id;

// The days both were known to be in one place (near enough to live in one and
// fly from the other), joined over flights they took together.
export function togetherSpans(mine: Flight[], theirs: Flight[], today: number): (Span & { mine: Stay; theirs: Stay })[] {
  const a = staysOf(mine, today), b = staysOf(theirs, today), spans: (Span & { mine: Stay; theirs: Stay })[] = [];
  let start = 0;
  for (const x of a) {
    while (start < b.length && b[start].to < x.from) start++;
    for (let index = start; index < b.length && b[index].from <= x.to; index++) {
      const y = b[index];
      if (!near(x.code, y.code)) continue;
      const { from, to } = overlap(x, y);
      if (from > to) continue;
      // One day in common is being together when they flew in or out together, or both
      // stayed there and the hours met; passing through, or leaving as the other lands, is not.
      if (from === to && !sameFlight(x.landed, y.landed) && !sameFlight(x.left, y.left)
        && !(x.to > x.from && y.to > y.from && minutesTogether(x, y, from) >= TOGETHER_MINUTES)) continue;
      const last = spans.at(-1);
      if (last && from - last.to <= 1) { last.to = Math.max(last.to, to); continue; }
      spans.push({ from, to, mine: x, theirs: y });
    }
  }
  return spans;
}

const known = (stays: Stay[], from: number, to: number) => {
  let covered = from;
  for (const stay of stays) { if (stay.from - covered > 2) break; if (stay.to > covered) covered = stay.to; if (covered >= to) return true; }
  return covered >= to - 2;
};

// Every time they were together again after two weeks or more apart, from `since` on.
export function reunionsOf(mine: Flight[], theirs: Flight[], since: string, today: number): Reunion[] {
  const spans = togetherSpans(mine, theirs, today), start = dayOf(since);
  const a = staysOf(mine, today), b = staysOf(theirs, today);
  return spans.flatMap((span, index): Reunion[] => {
    const last = spans[index - 1];
    if (!last || last.to < start || span.from - last.to < APART_DAYS) return [];
    const between = (stays: Stay[]) => stays.filter((stay) => stay.to >= last.to);
    if (!known(between(a), last.to, span.from) || !known(between(b), last.to, span.from)) return [];
    const { mine: x, theirs: y } = span, who: Side = x.from >= y.from ? "me" : "them", comer = who === "me" ? x : y, host = who === "me" ? y : x;
    return [{ date: dayText(span.from), code: comer.code, days: span.from - last.to, how: comer.home ? "home" : host.home || host.to - host.from > 30 ? "came" : "met", who, mine: x.landed?.id ?? null, theirs: y.landed?.id ?? null }];
  });
}

export type Farthest = { km: number; date: string; mine: string; theirs: string };

// The farthest apart they have been for at least a night, from `since` on.
export function farthestOf(mine: Flight[], theirs: Flight[], since: string, today: number): Farthest | null {
  const start = dayOf(since), b = staysOf(theirs, today);
  let farthest: Farthest | null = null;
  for (const x of staysOf(mine, today)) for (const y of b) {
    const { from, to } = overlap(x, y);
    if (to < start || to - Math.max(from, start) < 1) continue;
    const p = positionOf(x.code), q = positionOf(y.code);
    if (!p || !q) continue;
    const km = kmApart(p, q);
    if (!farthest || km > farthest.km) farthest = { km, date: dayText(Math.max(from, start)), mine: x.code, theirs: y.code };
  }
  return farthest;
}

// Where someone was, as runs of days in one place. Days nobody can vouch for are left out.
export type Run = [code: string, from: number, to: number];
const runsOf = (stays: Stay[]): Run[] => {
  const runs: Run[] = [];
  for (const { code, from, to } of stays) {
    const last = runs.at(-1);
    if (last && last[0] === code && from - last[2] <= 1) last[2] = Math.max(last[2], to); else runs.push([code, from, to]);
  }
  return runs;
};

// What two people's flights say about them, worked out where both records are
// (the server), so a page is sent places and days, and no home by that name.
export type Story = {
  // The day both records have begun, and today, in days since the epoch.
  from: number;
  to: number;
  // Their first flight together, by id.
  first: string | null;
  crossings: Crossing[];
  // How many times they were in one place before flying together (missing each
  // other by days is not one), before the strongest were picked.
  crossed: number;
  // Whether any day at all has them in one city.
  met: boolean;
  reunions: Reunion[];
  farthest: Farthest | null;
  me: Run[];
  them: Run[];
};

const metAtAll = (mine: Flight[], theirs: Flight[], today: number) => {
  const b = staysOf(theirs, today);
  return staysOf(mine, today).some((x) => b.some((y) => metroOf(x.code) === metroOf(y.code) && x.from <= y.to && y.from <= x.to));
};

const CROSSINGS = 6, REUNIONS = 8;

export function storyOf(mine: Flight[], theirs: Flight[], today: number): Story | null {
  if (!mine.length || !theirs.length) return null;
  const begins = (list: Flight[]) => list.reduce((day, flight) => Math.min(day, dayOf(flight.date)), Infinity);
  const from = Math.max(begins(mine), begins(theirs));
  if (from > today) return null;
  const first = mine.filter((flight) => flight.side === "both").sort(byTime)[0] ?? null;
  const all = crossingsOf(mine, theirs, first?.date ?? null, today);
  const since = first?.date ?? dayText(from);
  const reunions = first ? reunionsOf(mine, theirs, since, today) : [];
  const long = new Set([...reunions].sort((a, b) => b.days - a.days).slice(0, REUNIONS));
  return {
    from, to: today, first: first?.id ?? null, crossings: strongest(all, CROSSINGS), crossed: all.filter((entry) => entry.kind !== "miss").length, met: metAtAll(mine, theirs, today),
    reunions: reunions.filter((entry) => long.has(entry)), farthest: farthestOf(mine, theirs, since, today),
    me: runsOf(staysOf(mine, today)), them: runsOf(staysOf(theirs, today)),
  };
}

// The place someone was in on each day of a span; undefined where unknown.
export function placesByDay(runs: Run[], from: number, to: number): (string | undefined)[] {
  const days = new Array<string | undefined>(to - from + 1).fill(undefined);
  for (const [code, start, end] of runs) for (let day = Math.max(from, start); day <= Math.min(to, end); day++) days[day - from] = code;
  return days;
}

// How far apart two places are; places near enough to live in one and fly from the other are together.
export function kmBetweenCodes(a: string, b: string) {
  if (near(a, b)) return 0;
  const p = positionOf(a), q = positionOf(b);
  return p && q ? kmApart(p, q) : null;
}
