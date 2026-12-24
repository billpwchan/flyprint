import { compareText, type Flight } from "./data";
import { summarize, cityPairs, type Summary } from "./insights";
import { citiesIn, firstVisits } from "./footprint";
import { oldestFirst } from "./order";
import { comingsOf, inYear, type Coming, type Trip } from "./trips";

export type Month = { month: number; flights: Flight[] };
export type Ranked = { name: string; count: number; flights: Flight[] };

export type YearReport = {
  year: number;
  flights: Flight[];
  summary: Summary;
  cities: number;
  months: Month[];
  busiest: Month | null;
  newCities: Coming[];
  topPair: { a: string; b: string; count: number; ids: string[] } | null;
  longest: Flight | null;
  airlines: Ranked[];
  aircraft: Ranked[];
  aircraftKnown: number;
  trips: Trip[];
  // Where the year's trips went, most visited first; the year is named by these places.
  destinations: string[];
};

function rank(list: Flight[], key: (flight: Flight) => string | undefined): Ranked[] {
  const groups = new Map<string, Ranked>();
  for (const flight of list) {
    const name = key(flight);
    if (!name) continue;
    const entry = groups.get(name) ?? { name, count: 0, flights: [] };
    entry.count++;
    entry.flights.push(flight);
    groups.set(name, entry);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || compareText(a.name, b.name));
}

// Places a set of trips went to, ordered by how many trips reached them and
// then by first visit. within: only the ones reached on such a day.
export function destinationsOf(trips: Trip[], within: (date: string) => boolean = () => true) {
  const counts = new Map<string, Coming & { count: number }>();
  for (const coming of trips.flatMap(comingsOf).filter((entry) => within(entry.date)).sort((a, b) => a.date.localeCompare(b.date))) {
    const entry = counts.get(coming.metro);
    if (entry) entry.count++; else counts.set(coming.metro, { ...coming, count: 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.date.localeCompare(b.date)).map((entry) => entry.code);
}

// `scope` is every flight in view, so "first time" means first in the whole archive, not in the year.
export function yearReport(scope: Flight[], year: number, scopeTrips: Trip[]): YearReport {
  const flights = scope.filter((flight) => flight.year === year).sort(oldestFirst);
  const months: Month[] = Array.from({ length: 12 }, (_, index) => ({ month: index + 1, flights: [] }));
  for (const flight of flights) months[Number(flight.date.slice(5, 7)) - 1].flights.push(flight);
  const busiest = months.reduce<Month | null>((best, month) => !best || month.flights.length > best.flights.length ? month : best, null);
  const during = (date: string) => date.startsWith(String(year));
  const newCities = firstVisits(scopeTrips).filter((coming) => during(coming.date));
  const trips = scopeTrips.filter((trip) => inYear(trip, year));
  const known = flights.filter((flight) => flight.aircraft?.model);
  const [topPair, nextPair] = cityPairs(flights);
  return {
    year,
    flights,
    summary: summarize(flights),
    cities: citiesIn(flights).size,
    months,
    busiest: busiest && busiest.flights.length > 1 ? busiest : null,
    newCities,
    topPair: topPair && topPair.count > 1 && topPair.count !== nextPair?.count ? topPair : null,
    longest: flights.reduce<Flight | null>((best, flight) => !best || flight.km > best.km ? flight : best, null),
    airlines: rank(flights, (flight) => flight.airline),
    aircraft: rank(known, (flight) => flight.aircraft?.model),
    aircraftKnown: known.length,
    trips,
    destinations: destinationsOf(trips, during),
  };
}
