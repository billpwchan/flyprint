import { allowAttempt, userById } from "../auth";
import { covered, legsOn, mayAsk, settled, SHARE } from "../flown";
import { airport } from "../gazetteer";
import { isDay, shiftDay } from "./dates";
import { flightNumber, type Carriers } from "./normalize";
import type { Candidate } from "./types";

// Before an import's rows are read: what the day's own record says of the
// flights whose airports the source did not name, or gave only a landing day
// for. Kept answers settle them where the timetable could only guess. It is a
// help and never a condition: past its time, or once an account has had its
// share for the day, the rows go on without it.
const MOST = 150, A_DAY = { account: 200, trial: 15 };
const AT_ONCE = 3, PATIENCE = 30_000;

export async function lookUp(userId: string, candidates: Candidate[], carriers: Carriers) {
  if (!mayAsk(SHARE.imports)) return;
  const wanted = new Map<string, [flight: string, day: string, landed: boolean]>();
  for (const candidate of candidates) {
    const { flight } = flightNumber(candidate.flight, candidate.airline, carriers), day = candidate.landed || candidate.date;
    if (!flight || !isDay(day) || !covered(day)) continue;
    if (!candidate.landed && airport(candidate.origin.trim().toUpperCase()) && airport(candidate.destination.trim().toUpperCase())) continue;
    wanted.set(`${flight} ${day}`, [flight, day, !!candidate.landed]);
  }
  const limit = userById(userId)?.guest === false ? A_DAY.account : A_DAY.trial;
  const ask = (flight: string, day: string) => settled(flight, day) || allowAttempt([[`flown-import:${userId}`, limit]], 24 * 60 * 60_000) ? legsOn(flight, day, SHARE.imports) : null;
  const left = [...wanted.values()].slice(0, MOST), until = Date.now() + PATIENCE;
  const work = async () => {
    for (let next = left.shift(); next && Date.now() < until && mayAsk(SHARE.imports); next = left.shift()) {
      const [flight, day, landed] = next, legs = await ask(flight, day);
      // Landed that day after leaving the day before.
      if (landed && !legs?.some((leg) => leg.in.slice(0, 10) === day)) await ask(flight, shiftDay(day, -1));
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.all(Array.from({ length: AT_ONCE }, work)), new Promise((resolve) => { timer = setTimeout(resolve, PATIENCE); })]);
  clearTimeout(timer);
}
