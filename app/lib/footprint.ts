import { compareText, type Flight } from "./data";
import { oldestFirst } from "./order";
import { countryOf, metroOf } from "./places";
import { comingsOf, type Coming, type Trip } from "./trips";

export type City = {
  metro: string;
  // The airport this city is most often reached through; it names and places the city.
  code: string;
  airports: Map<string, number>;
  country: string;
  arrivals: number;
  departures: number;
  flights: Flight[];
  first: string;
  last: string;
};

export type Country = { iso: string; cities: City[]; arrivals: number; flights: Flight[]; first: string };

// Where each trip went and when it got there, oldest first; a home moved to is
// no visit. year: only the ones begun in it, so a New Year in Sapporo is a
// visit in the year they landed.
const within = (date: string, year?: number | null) => !year || date.startsWith(String(year));
export const visitsIn = (trips: Trip[], year?: number | null): Coming[] => trips
  .flatMap((trip) => comingsOf(trip).filter((coming) => trip.kind !== "move" || coming.code !== trip.homeAfter))
  .filter((coming) => within(coming.date, year)).sort((a, b) => a.date.localeCompare(b.date));

// How many trips stayed in each city. Changing planes there is not a visit,
// even on a trip that is named after it for want of anywhere it stayed.
export function visitsOf(trips: Trip[], year?: number | null) {
  const visits = new Map<string, number>();
  for (const { metro } of visitsIn(trips, year)) visits.set(metro, (visits.get(metro) ?? 0) + 1);
  return visits;
}

// The days a city was come to, oldest first.
export const visitDays = (trips: Trip[], metro: string) => visitsIn(trips).filter((coming) => coming.metro === metro).map((coming) => coming.date);

// How many times planes were changed in each city.
export function changesOf(trips: Trip[], year?: number | null) {
  const changes = new Map<string, number>();
  for (const trip of trips) trip.gaps.forEach((gap, index) => {
    if (gap.kind === "connection" && within(trip.flights[index].date, year)) changes.set(metroOf(gap.at), (changes.get(metroOf(gap.at)) ?? 0) + 1);
  });
  return changes;
}

// The cities flown to and from here: out counts the flights that left, back the ones that came.
export type Connection = { metro: string; code: string; count: number; out: number; back: number; flights: Flight[] };

export function citiesIn(list: Flight[]): Map<string, City> {
  const cities = new Map<string, City>();
  const touch = (code: string, flight: Flight, arriving: boolean) => {
    const metro = metroOf(code);
    let city = cities.get(metro);
    if (!city) {
      city = { metro, code, airports: new Map(), country: countryOf(code), arrivals: 0, departures: 0, flights: [], first: flight.date, last: flight.date };
      cities.set(metro, city);
    }
    city.airports.set(code, (city.airports.get(code) ?? 0) + 1);
    if (arriving) city.arrivals++; else city.departures++;
    if (city.flights.at(-1) !== flight) city.flights.push(flight);
    if (flight.date < city.first) city.first = flight.date;
    if (flight.date > city.last) city.last = flight.date;
  };
  for (const flight of [...list].sort(oldestFirst)) { touch(flight.origin, flight, false); touch(flight.destination, flight, true); }
  for (const city of cities.values()) city.code = [...city.airports.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return cities;
}

const rankCities = (a: City, b: City) => b.arrivals - a.arrivals || a.first.localeCompare(b.first);

export function countriesIn(list: Flight[]): Country[] {
  const countries = new Map<string, Country>();
  for (const city of citiesIn(list).values()) {
    const country = countries.get(city.country) ?? { iso: city.country, cities: [], arrivals: 0, flights: [], first: city.first };
    country.cities.push(city);
    country.arrivals += city.arrivals;
    if (city.first < country.first) country.first = city.first;
    countries.set(city.country, country);
  }
  for (const country of countries.values()) {
    country.cities.sort(rankCities);
    country.flights = [...new Set(country.cities.flatMap((city) => city.flights))];
  }
  return [...countries.values()].sort((a, b) => b.arrivals - a.arrivals || a.first.localeCompare(b.first));
}

// The cities gone to for the first time, in order. Where the record begins is
// not somewhere they went, nor is anywhere they only changed planes.
export function firstVisits(trips: Trip[]): Coming[] {
  const seen = new Map<string, Coming>();
  const comings = trips.flatMap(comingsOf).sort((a, b) => a.date.localeCompare(b.date));
  const begins = trips.at(-1);
  if (begins) seen.set(metroOf(begins.home), { metro: "", code: "", date: "" });
  for (const coming of comings) if (!seen.has(coming.metro)) seen.set(coming.metro, coming);
  return [...seen.values()].filter((coming) => coming.metro);
}

// How many cities were gone to for the first time in each year, oldest first.
export function newCitiesByYear(trips: Trip[]) {
  const first = firstVisits(trips);
  if (!first.length) return [];
  const yearOf = (coming: Coming) => Number(coming.date.slice(0, 4));
  const result: { year: number; cities: Coming[] }[] = [];
  for (let year = yearOf(first[0]); year <= yearOf(first.at(-1)!); year++) result.push({ year, cities: first.filter((coming) => yearOf(coming) === year) });
  return result;
}

export function connectionsOf(list: Flight[], metro: string): Connection[] {
  const groups = new Map<string, Connection>();
  for (const flight of list) {
    const from = metroOf(flight.origin), to = metroOf(flight.destination);
    if (from !== metro && to !== metro) continue;
    const other = from === metro ? flight.destination : flight.origin;
    const key = metroOf(other);
    const entry = groups.get(key) ?? { metro: key, code: other, count: 0, out: 0, back: 0, flights: [] };
    entry.count++;
    if (from === metro) entry.out++; else entry.back++;
    entry.flights.push(flight);
    groups.set(key, entry);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || compareText(a.code, b.code));
}
