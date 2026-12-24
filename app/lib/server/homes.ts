import type { Flight, StatedHome } from "../data";
import { metroOf } from "../places";
import { arrivalDay, dayOf, near } from "../residence";
import { database, transaction } from "./db";
import { airport } from "./gazetteer";
import { isDay } from "./import/dates";

// Where someone says they lived. Without it, homes are read from their
// flights (residence.ts); with it, every flight carries the home before and
// after it, so each page and the app divide trips by the reader's own words.

const MOST = 40;

export function statedHomes(userId: string): StatedHome[] {
  const row = database().prepare("SELECT homes FROM users WHERE id = ?").get(userId) as { homes: string | null } | undefined;
  if (!row?.homes) return [];
  try { return (JSON.parse(row.homes) as StatedHome[]).filter((home) => airport(home.code)); } catch { return []; }
}

// The first home has no beginning; each later one starts on its day.
export function setHomes(userId: string, value: unknown): "homes" | null {
  let homes: StatedHome[] | null = null;
  if (value !== null) {
    if (!Array.isArray(value) || !value.length || value.length > MOST) return "homes";
    homes = [];
    for (const item of value as Partial<StatedHome>[]) {
      const code = typeof item?.code === "string" ? item.code : "", from = typeof item?.from === "string" ? item.from : "";
      if (!airport(code) || (from && !isDay(from)) || (!from && homes.length)) return "homes";
      homes.push({ code, from });
    }
    homes.sort((a, b) => a.from.localeCompare(b.from));
    homes = homes.filter((home, index) => index === 0 || metroOf(home.code) !== metroOf(homes![index - 1].code));
    homes[0].from = "";
  }
  transaction((db) => db.prepare("UPDATE users SET homes = ? WHERE id = ?").run(homes ? JSON.stringify(homes) : null, userId));
  return null;
}

// People remember the month they moved, not the day. The flight that landed
// in the new city around then is the move.
const AROUND = 45;
// Already in the new city on the day: the landing that brought them there is
// the move, unless it was so long ago that the record must have a hole.
const SETTLED = 200;

export function withHomes<T extends Flight>(flights: T[], stated: StatedHome[]): T[] {
  if (!stated.length) return flights;
  const moves = stated.map((home) => {
    if (!home.from) return { code: home.code, day: -Infinity };
    const asked = dayOf(home.from);
    const here = flights.filter((flight) => arrivalDay(flight) <= asked).sort((a, b) => a.date.localeCompare(b.date) || a.depart.localeCompare(b.depart)).at(-1);
    if (here && near(here.destination, home.code)) {
      const settled = asked - arrivalDay(here) <= SETTLED && !near(here.origin, home.code);
      return { code: home.code, day: settled ? dayOf(here.date) : asked };
    }
    const landing = flights.filter((flight) => near(flight.destination, home.code) && !near(flight.origin, home.code) && Math.abs(arrivalDay(flight) - asked) <= AROUND)
      .sort((a, b) => Math.abs(arrivalDay(a) - asked) - Math.abs(arrivalDay(b) - asked))[0];
    return { code: home.code, day: landing ? dayOf(landing.date) : asked };
  });
  const on = (day: number) => moves.findLast((move) => move.day <= day)?.code ?? moves[0].code;
  return flights.map((flight) => ({ ...flight, homes: [on(dayOf(flight.date) - 1), on(Math.max(arrivalDay(flight), dayOf(flight.date)))] as [string, string] }));
}
