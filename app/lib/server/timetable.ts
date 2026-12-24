import table from "./routes.json";
import { airport, carrierDesignators, splitFlightNumber } from "./gazetteer";
import { metroOf } from "../places";
import { legsKept } from "./flown";

// What a flight number flies between. The table (scripts/build-routes.mjs,
// CC0) holds one line per number: its route now, then the ones it had before,
// each after the last two digits of the year it was last seen. It is kept by
// volunteers and right about nineteen times in twenty for recent years, so
// what it says is offered or marked, never written down as the reader's own.

export type Leg = { origin: string; destination: string };
export type Timetable = {
  legs: Leg[];
  // The legs of the route it had nearest the day asked about.
  nearest: Leg[];
  // Whether the table goes back to that year.
  covered: boolean;
};
const NONE: Timetable = { legs: [], nearest: [], covered: false };

const { asOf, airports, routes } = table as unknown as { asOf: string; airports: string[]; routes: Record<string, string> };
// Airports an airline flies to, as opposed to a flying club's field.
export const served: ReadonlySet<string> = new Set(airports);
const NOW = Number(asOf.slice(0, 4));
// How many flight numbers call at each airport now: which of a city's several people mostly use.
export const traffic: ReadonlyMap<string, number> = (() => {
  const calls = new Map<string, number>();
  for (const line of Object.values(routes)) for (const [, route] of line.matchAll(/ ([A-Z]{6,})/g)) for (const code of new Set(route.match(/.{3}/g))) calls.set(code, (calls.get(code) ?? 0) + 1);
  return calls;
})();
// City airports with no flights abroad to speak of (大阪伊丹, 圣保罗孔戈尼亚斯): one stray line in a hundred is a slip of the table.
export const inland: ReadonlySet<string> = (() => {
  const abroad = new Map<string, number>();
  for (const line of Object.values(routes)) for (const [, route] of line.matchAll(/ ([A-Z]{6,})/g)) {
    const codes = [...new Set(route.match(/.{3}/g))], lands = new Set(codes.map((code) => airport(code)?.country).filter(Boolean));
    if (lands.size > 1) for (const code of codes) abroad.set(code, (abroad.get(code) ?? 0) + 1);
  }
  return new Set([...traffic].filter(([code, calls]) => calls >= 20 && (abroad.get(code) ?? 0) <= calls / 100).map(([code]) => code));
})();
// The first year the table knows; before it, a number's route is a guess.
const FIRST = 2023;

// A number that stops on the way (HRB–SZX–SIN) can be flown as any part of it.
function legsOf(route: string): Leg[] {
  const codes = route.match(/.{3}/g) ?? [];
  const legs: Leg[] = [];
  for (let span = 1; span < codes.length; span++) {
    for (let from = 0; from + span < codes.length; from++) {
      if (codes[from] !== codes[from + span]) legs.push({ origin: codes[from], destination: codes[from + span] });
    }
  }
  return legs;
}

export function routesOf(flight: string, date: string): Timetable {
  const parts = splitFlightNumber(flight);
  if (!parts) return NONE;
  const code = parts[0].length === 3 ? carrierDesignators[parts[0]] ?? parts[0] : parts[0];
  const line = routes[code], number = parts[1].replace(/[A-Z]$/, "");
  if (!line) return NONE;
  const start = line.startsWith(`${number} `) ? 0 : line.indexOf(`;${number} `) + 1;
  if (!start && !line.startsWith(`${number} `)) return NONE;
  const end = line.indexOf(";", start);
  const year = Number(date.slice(0, 4)) || NOW;
  const variants = line.slice(start + number.length + 1, end < 0 ? undefined : end).split(",").map((text) => {
    const past = text.match(/^(\d{2}):(.+)$/);
    return past ? { year: 2000 + Number(past[1]), route: past[2] } : { year: NOW, route: text };
  });
  // The route nearest in time leads; the table's own order settles a tie.
  variants.sort((a, b) => Math.abs(a.year - year) - Math.abs(b.year - year));
  const legs: Leg[] = [];
  const known = (route: string) => legsOf(route).filter((leg) => airport(leg.origin) && airport(leg.destination));
  for (const { route } of variants) for (const leg of known(route)) if (!legs.some((other) => same(other, leg))) legs.push(leg);
  return { legs, nearest: known(variants[0].route), covered: year >= FIRST };
}

// Airports that opened or closed within living memory of a city's others: a
// flight to Beijing in 2015 did not land at Daxing. First and last day.
const DAYS: Record<string, [string, string?]> = {
  PKX: ["2019-09-25"], NAY: ["", "2019-09-25"], TFU: ["2021-06-27"], PVG: ["1999-09-16"], ICN: ["2001-03-29"], KIX: ["1994-09-04"], BER: ["2020-10-31"],
  TXL: ["", "2020-11-08"], SXF: ["", "2020-10-25"], THF: ["", "2008-10-30"], NLU: ["2022-03-21"], SAI: ["2023-10-16"], REP: ["", "2023-10-16"], KTI: ["2025-09-09"], PNH: ["", "2025-09-09"], GOX: ["2023-01-05"], UBN: ["2021-07-04"], ULN: ["", "2021-07-04"],
};
export function openOn(code: string, date: string) {
  const [first = "", last = "9999"] = DAYS[code] ?? [];
  return !date || (date >= first && date <= last);
}

const same = (a: Leg, b: Leg) => a.origin === b.origin && a.destination === b.destination;

// The legs that fit what is already known of either end: an airport's code,
// several it might be, or nothing.
export function fitting(legs: Leg[], origin: string[], destination: string[]) {
  const fits = (code: string, among: string[]) => !among.length || among.some((other) => metroOf(other) === metroOf(code));
  return legs.filter((leg) => fits(leg.origin, origin) && fits(leg.destination, destination));
}

// What a flight's two ends most likely are: the reader's own flights under
// the same number first, then the timetable. `origin` and `destination` are
// what is already known of each end. lead: the first leg stands out and can be
// filled in; sure: from about the right time and at odds with nothing given.
// old: the table does not go back that far. An end given as one airport is
// the reader's own word and stays: the number may tell the other end, but
// never moves a flight to another airport of the same city.
export type Suggestion = { legs: Leg[]; lead: boolean; sure: boolean; old: boolean };
type Own = { date: string; flight: string; origin: string; destination: string };
const DAY = 86_400_000;
// recorded: whether the day's own record may settle it. Not for a stranger,
// who could tell from it which flights the site has looked up.
export function suggest(flight: string, date: string, own: Own[], origin: string[] = [], destination: string[] = [], recorded = true): Suggestion {
  if (!flight) return { legs: [], lead: false, sure: false, old: false };
  const at = Date.parse(date) || Date.now();
  const away = (other: Own) => Math.abs(Date.parse(other.date) - at);
  const kept = (leg: Leg): Leg => ({ origin: origin.length === 1 ? origin[0] : leg.origin, destination: destination.length === 1 ? destination[0] : leg.destination });
  const agrees = (leg: Leg) => same(kept(leg), leg);
  const fit = <T extends Leg>(all: T[]): T[] => {
    const fits = fitting(all, origin, destination).filter((leg) => openOn(leg.origin, date) && openOn(leg.destination, date)) as T[], exact = fits.filter(agrees);
    return exact.length ? exact : fits;
  };
  // The day's own record, where it was looked up, settles it.
  const known = fit((date && recorded ? legsKept(flight, date) ?? [] : []).map(({ origin, destination }) => ({ origin, destination }))).filter((leg, index, all) => agrees(leg) && all.findIndex((other) => same(other, leg)) === index);
  if (known.length) return { legs: known.slice(0, 8), lead: known.length === 1, sure: true, old: false };
  const flown = fit(own.filter((other) => other.flight === flight && airport(other.origin) && airport(other.destination)).sort((a, b) => away(a) - away(b)).map((other) => ({ origin: other.origin, destination: other.destination, days: away(other) / DAY })));
  const table = routesOf(flight, date);
  const nearest = fit(table.nearest);
  // Both ends named already narrow a number to one route whatever the year.
  const pinned = origin.length > 0 && destination.length > 0;
  const recent = flown[0]?.days < 400;
  const ordered = recent || nearest.length !== 1 ? [...flown, ...nearest] : [...nearest, ...flown];
  const legs: Leg[] = [];
  const given = [...ordered, ...fit(table.legs)];
  for (const leg of given.map(kept)) if (!legs.some((other) => same(other, leg))) legs.push(leg);
  const agreed = !!legs.length && given.some((leg) => same(leg, legs[0]));
  return {
    legs: legs.slice(0, 8),
    lead: legs.length === 1 || recent || nearest.length === 1 || (legs.length > 0 && (pinned || flown.length > 0)),
    sure: agreed && (recent || (nearest.length === 1 && (table.covered || (origin.length === 1 && destination.length === 1)))),
    old: !recent && !table.covered,
  };
}
