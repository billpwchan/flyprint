import { allowAttempt, userForToken } from "../../lib/server/auth";
import { database } from "../../lib/server/db";
import { airframeOf, covered, legsOn, mayAsk, numberOf, SHARE } from "../../lib/server/flown";
import { placeFor } from "../../lib/server/gazetteer";
import { clientAddress, fail, json, sameOrigin, sessionToken } from "../../lib/server/http";
import { isDay } from "../../lib/server/import/dates";

// What flew under a number on a day, for the form to fill itself in from:
// ends, planned times and airframe of each leg. Every new question costs the
// site something, so someone without an account gets a few an hour, out of
// what is left over. Theirs count whether or not the answer is already here,
// and stop when nothing may be asked: which flights the site knows of is not
// for a stranger to find out.
const HOURLY = { account: 120, trial: 30, visitor: 20 };

export const GET = async (request: Request) => {
  if (!sameOrigin(request)) return fail("origin", 403);
  database();
  const user = userForToken(sessionToken(request));
  const query = new URL(request.url).searchParams;
  const flight = numberOf((query.get("flight") ?? "").slice(0, 40)), date = (query.get("date") ?? "").slice(0, 10);
  if (!flight || !isDay(date) || !covered(date)) return json({ flight, date, legs: [] });
  const [who, limit] = user ? [user.id, user.guest ? HOURLY.trial : HOURLY.account] : [clientAddress(request), HOURLY.visitor];
  const stranger = !user || user.guest, share = stranger ? SHARE.itself : SHARE.reader;
  if (!allowAttempt([[`flown:${who}`, limit]], 60 * 60_000)) return fail("throttled", 429);
  if (stranger && !mayAsk(share)) return json({ flight, date, legs: [] });
  const legs = await legsOn(flight, date, share) ?? [];
  const end = (code: string) => { const place = placeFor(code, false)!; return { code, city: place.city, name: place.name }; };
  return json({ flight, date, legs: legs.filter((leg) => leg.out.slice(0, 10) === date).map((leg) => {
    const aircraft = airframeOf(leg);
    return { origin: end(leg.origin), destination: end(leg.destination), depart: leg.out.slice(11), arrive: leg.in.slice(11), aircraft: aircraft?.model ?? "", registration: aircraft?.registration ?? "" };
  }) });
};
