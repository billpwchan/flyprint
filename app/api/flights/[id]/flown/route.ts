import { allowAttempt } from "../../../../lib/server/auth";
import { recordsOf } from "../../../../lib/server/archive";
import { covered, learnTrack, legsKept, legsOn, mayAsk, settled, trackDue, trackKept, withFlown } from "../../../../lib/server/flown";
import { fail, json, signedIn } from "../../../../lib/server/http";

// How one logged flight really went: asked for when its page is opened and
// not known yet. news: the pages drawn from the archive have something to add.
export const GET = signedIn(async (_request, user, { params }) => {
  const { id } = await params, flight = recordsOf(user.id).find((record) => record.id === decodeURIComponent(id));
  if (!flight) return fail("not_found", 404);
  if (!flight.flight || !covered(flight.date)) return json({ news: false, track: null });
  const before = JSON.stringify(withFlown(flight));
  const asks = !settled(flight.flight, flight.date) || trackDue(flight);
  if (asks && mayAsk() && allowAttempt([[`flown:${user.id}`, user.guest ? 20 : 120]], 60 * 60_000)) { await legsOn(flight.flight, flight.date); await learnTrack(flight); }
  return json({ news: !!legsKept(flight.flight, flight.date) && JSON.stringify(withFlown(flight)) !== before, track: trackKept(flight) });
}, { write: false, acting: "read" });
