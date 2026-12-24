import type { ClashKind, TimeSource } from "../data";
import { airport, distanceKm } from "./gazetteer";
import { departureOf, landingOf } from "./landing";
import { isClock } from "./time";

// Two flights of one person that cannot both be right: a ticket changed and
// the old one kept, or a date written wrong. Only recorded clocks count.

type Leg = { id: string; date: string; flight: string; origin: string; destination: string; depart: string; arrive: string; arrivalDayOffset: number; durationMinutes: number; timeSource: TimeSource };
export type Timed<T> = T & { departAt?: number; lands: number };

const DAY = 86_400_000;
const coordinates = (code: string) => airport(code)?.coordinates;
export const kmBetween = (a: string, b: string) => { const from = coordinates(a), to = coordinates(b); return from && to ? distanceKm(from, to) : null; };
export const isTimed = (flight: Leg & { departAt?: number }) => flight.timeSource !== "estimated" && isClock(flight.depart) && isClock(flight.arrive) && flight.departAt !== undefined;

// The least time, in hours, between landing in one place and taking off from
// another: by road close by, by air (which the log then misses) further off.
const hoursBetween = (km: number) => km < 60 ? 1 : km < 400 ? km / 90 + 0.5 : km / 800 + 3;

export function clashBetween(a: Timed<Leg>, b: Timed<Leg>): { kind: ClashKind; minutes: number; km: number } | null {
  const minutes = Math.round((b.departAt! - a.lands) / 60_000);
  const km = a.destination === b.origin ? 0 : Math.round(kmBetween(a.destination, b.origin) ?? 0);
  if (a.date === b.date && a.origin === b.origin && a.destination === b.destination) return { kind: "repeat", minutes, km };
  const days = (Date.parse(b.date) - Date.parse(a.date)) / DAY;
  if (a.flight && a.flight === b.flight && a.origin === b.origin && a.destination === b.destination && days === 1) return { kind: "again", minutes, km };
  if (minutes < 0) return { kind: "overlap", minutes: -minutes, km };
  return km && minutes / 60 < hoursBetween(km) ? { kind: "unreachable", minutes, km } : null;
}

// For the owner's own pages: each flight that clashes, with the one it clashes with.
export function clashesOf(records: Leg[]): Map<string, { kind: ClashKind; id: string }> {
  const line = records.map((record) => { const departAt = departureOf(record); return { ...record, departAt, lands: landingOf(record, departAt) }; }).filter(isTimed).sort((a, b) => a.departAt! - b.departAt!);
  const found = new Map<string, { kind: ClashKind; id: string }>();
  for (let index = 1; index < line.length; index++) {
    const [a, b] = [line[index - 1], line[index]], clash = clashBetween(a, b);
    if (!clash) continue;
    if (!found.has(a.id)) found.set(a.id, { kind: clash.kind, id: b.id });
    if (!found.has(b.id)) found.set(b.id, { kind: clash.kind, id: a.id });
  }
  return found;
}
