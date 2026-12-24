import { adminAccount } from "./admin/access";
import { database, whenOpened } from "./db";
import { askedToday, covered, flownAvailable, legFor, legsKept, learnTrack, legsOn, mayAsk, numberOf, openMoment, SHARE, trackDue, TRACK_DAYS } from "./flown";

// What logged flights are still missing, a few every ten minutes: what is on
// today first, then paths before they are too old to be had, then the rest
// from the newest back. Each flight number and day once, whoever logged it.

type Wanted = { flight: string; date: string; origin: string; destination: string; first: number };
const EVERY = 10 * 60_000, EACH = 25;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

export function wantedFlights(): Wanted[] {
  const rows = database().prepare(`SELECT f.flight, f.date, f.origin, f.destination, MAX(f.user_id = ?) AS first FROM flights f JOIN users u ON u.id = f.user_id
    WHERE u.guest = 0 AND f.flight != '' AND f.date <= ? GROUP BY f.flight, f.date, f.origin, f.destination`).all(adminAccount() ?? "", day(4)) as Wanted[];
  const near = day(-3), reachable = day(-TRACK_DAYS);
  const rank = (row: Wanted) => row.date >= near ? 0 : row.date >= reachable ? 1 : 2;
  return rows.filter((row) => numberOf(row.flight) && covered(row.date))
    .sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? a.date.localeCompare(b.date) : b.first - a.first || b.date.localeCompare(a.date)));
}

let running = false;
export async function fillFlown(most = EACH) {
  if (running || !flownAvailable()) return 0;
  running = true;
  const before = askedToday(), more = () => askedToday() - before < most && mayAsk(SHARE.itself);
  try {
    for (const flight of wantedFlights()) {
      if (!more()) break;
      const legs = legsKept(flight.flight, flight.date);
      if (!legs || openMoment(flight.flight, flight.date, legFor(legs, flight))) await legsOn(flight.flight, flight.date, SHARE.itself);
      if (trackDue(flight) && more()) await learnTrack(flight, SHARE.itself);
    }
  } finally { running = false; }
  return askedToday() - before;
}

whenOpened(() => {
  const run = () => void fillFlown().catch((error) => console.error("flight data not filled in:", error));
  setTimeout(run, 60_000).unref();
  setInterval(run, EVERY).unref();
});
