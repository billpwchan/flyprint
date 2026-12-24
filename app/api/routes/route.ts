import { userForToken } from "../../lib/server/auth";
import { database } from "../../lib/server/db";
import { placeFor } from "../../lib/server/gazetteer";
import { json, sessionToken } from "../../lib/server/http";
import { existingOf } from "../../lib/server/imports";
import { DESIGNATORS } from "../../lib/server/import/designators";
import { isDay } from "../../lib/server/import/dates";
import { flightNumber } from "../../lib/server/import/normalize";
import { suggest } from "../../lib/server/timetable";

// Where a flight number goes on a day: the reader's own flights under it
// first, then the timetable. The form offers these; it never saves them unseen.
export function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const flight = flightNumber((query.get("flight") ?? "").slice(0, 12), "", DESIGNATORS).flight;
  const date = (query.get("date") ?? "").slice(0, 10);
  database();
  const user = userForToken(sessionToken(request));
  const { legs, lead, sure } = suggest(flight, isDay(date) ? date : "", user ? existingOf(user.id) : [], [], [], !!user && !user.guest);
  const end = (code: string) => { const place = placeFor(code, false)!; return { code, city: place.city, name: place.name }; };
  return json({ flight, legs: legs.map((leg) => ({ origin: end(leg.origin), destination: end(leg.destination) })), lead, sure });
}
