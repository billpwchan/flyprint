import { createHash } from "node:crypto";
import airports from "./airports.json";
import { database, transaction, whenOpened } from "./db";
import { airport, distanceKm } from "./gazetteer";
import { estimatedMinutes } from "./time";

// A flight's distance is worked out when it is saved. When a release corrects
// where an airport is, the flights already logged follow it once: distances,
// and flight times that were only ever estimated from them.
export function refreshDistances() {
  const db = database();
  const version = createHash("sha256").update(JSON.stringify(airports)).digest("hex").slice(0, 16);
  const known = db.prepare("SELECT value FROM facts WHERE key = 'airports'").get() as { value: string } | undefined;
  if (known?.value === version) return 0;
  return transaction(() => {
    const flights = db.prepare("SELECT user_id, id, origin, destination, km, time_source, duration_minutes FROM flights").all() as { user_id: string; id: string; origin: string; destination: string; km: number; time_source: string; duration_minutes: number }[];
    const write = db.prepare("UPDATE flights SET km = ?, duration_minutes = ? WHERE user_id = ? AND id = ?");
    let moved = 0;
    for (const flight of flights) {
      const from = airport(flight.origin), to = airport(flight.destination);
      const km = from && to ? distanceKm(from.coordinates, to.coordinates) : flight.km;
      if (!km || km === flight.km) continue;
      write.run(km, flight.time_source === "estimated" ? estimatedMinutes(km) : flight.duration_minutes, flight.user_id, flight.id);
      moved++;
    }
    db.prepare("INSERT INTO facts (key, value) VALUES ('airports', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(version);
    if (moved) console.log(`${moved} distances follow the corrected airport table`);
    return moved;
  });
}
whenOpened(() => { try { refreshDistances(); } catch (error) { console.error("distances not refreshed:", error); } });
