import { rmSync } from "node:fs";
import { join } from "node:path";
import { canSetAside } from "../../admin";
import { digest } from "../auth";
import { backUpNow, dataDir, database, now } from "../db";
import { airport, distanceKm } from "../gazetteer";
import { readAgain } from "../import/desk";
import { tell } from "../import/retry";
import { withdrawImport } from "../imports";
import { tidyOriginals } from "../originals";
import { dropStaleSessions, emptyDrafts, findings, held, oldFiles, probes, runs } from "./audit";
import { noted, recorded, undo } from "./record";

// What the admin pages can do besides adding and editing flights (those go
// through the reader's own routes, see signedIn). Each is recorded with the
// rows it changed. Returns an error code, or null when done.

const nameOf = (id: string) => (database().prepare("SELECT name FROM users WHERE id = ?").get(id) as { name: string } | undefined)?.name ?? null;
const ownerOfImport = (id: string) => (database().prepare("SELECT user_id FROM imports WHERE id = ?").get(id) as { user_id: string } | undefined)?.user_id ?? null;

export type Input = { do?: unknown; key?: unknown; id?: unknown; owner?: unknown; from?: unknown; name?: unknown; token?: unknown };
const word = (value: unknown) => typeof value === "string" ? value.slice(0, 600) : "";

type Context = { adminId: string; session: string };
const ACTIONS: Record<string, (input: Input, context: Context) => string | null> = {
  setAside: ({ key }) => {
    const name = word(key);
    const finding = findings().open.find((item) => item.key === name);
    if (!finding || !canSetAside(finding.kind)) return "not_found";
    database().prepare("INSERT OR REPLACE INTO admin_checked (key, at) VALUES (?, ?)").run(name, now());
    return null;
  },
  bringBack: () => { database().prepare("DELETE FROM admin_checked").run(); return null; },

  // Distances stored by an older importer, measured again between the airports.
  distances: () => {
    const finding = findings().open.find((item) => item.kind === "km");
    if (finding?.kind !== "km") return "not_found";
    const write = database().prepare("UPDATE flights SET km = ?, updated_at = ? WHERE user_id = ? AND id = ?");
    for (const owner of new Set(finding.flights.map((flight) => flight.owner))) {
      recorded({ userId: owner, action: "flight.distance" }, ["flights"], () => {
        for (const flight of finding.flights) if (flight.owner === owner) {
          const from = airport(flight.origin), to = airport(flight.destination);
          if (from && to) write.run(Math.round(distanceKm(from.coordinates, to.coordinates)), now(), owner, flight.id);
        }
      });
    }
    return null;
  },

  // Two people on one flight: one's times replace the other's.
  copyTimes: ({ from, id }) => {
    const [source] = held("WHERE user_id || '/' || id = ?", word(from)), [target] = held("WHERE user_id || '/' || id = ?", word(id));
    if (!source || !target || source.date !== target.date || source.flight !== target.flight) return "not_found";
    recorded({ userId: target.owner, action: "flight.times" }, ["flights"], () =>
      database().prepare("UPDATE flights SET depart = ?, arrive = ?, arrival_day_offset = ?, duration_minutes = ?, time_source = ?, updated_at = ? WHERE user_id = ? AND id = ?")
        .run(source.depart, source.arrive, source.arrivalDayOffset, source.durationMinutes, source.timeSource, now(), target.owner, target.id));
    return null;
  },

  // Reads that brought nothing back and were left there.
  emptyDrafts: () => {
    const list = emptyDrafts(runs());
    const drop = database().prepare("UPDATE imports SET status = 'discarded', draft = NULL WHERE id = ? AND status IN ('ready', 'failed')");
    for (const owner of new Set(list.map((run) => run.owner))) recorded({ userId: owner, action: "import.empty" }, ["imports"], () => { for (const run of list) if (run.owner === owner) drop.run(run.id); });
    return null;
  },
  // Reads the files an import kept once more; its owner is written to if that finds something.
  again: ({ id }) => {
    const owner = ownerOfImport(word(id)), read = owner ? readAgain(owner, word(id), { byAdmin: true }) : "not_found";
    if (typeof read === "string") return read;
    noted(owner, "import.again", {});
    void read.finished.then(() => tell(owner!, read.id));
    return null;
  },
  withdraw: ({ id }) => {
    const owner = ownerOfImport(word(id));
    if (!owner) return "not_found";
    return recorded({ userId: owner, action: "import.withdraw" }, ["imports", "flights"], () => withdrawImport(owner, word(id))) ? null : "not_found";
  },

  probes: () => {
    const refs = probes().map((item) => item.ref);
    recorded({ userId: null, action: "arrivals.probes", detail: { count: refs.length } }, ["arrivals"], () => { for (const ref of refs) database().prepare("DELETE FROM arrivals WHERE ref = ?").run(ref); });
    return null;
  },
  file: ({ name }) => {
    const file = oldFiles().find((item) => item.name === word(name));
    if (!file) return "not_found";
    rmSync(join(dataDir(), file.name));
    noted(null, "file.delete", { file: file.name });
    return null;
  },
  backup: () => { backUpNow(); noted(null, "backup", {}); return null; },

  staleSessions: ({ owner }) => {
    const id = word(owner), count = dropStaleSessions(id);
    if (count) noted(id, "sessions.end", { count });
    return null;
  },
  // Every sign-in of an account, but for the one asking.
  sessions: ({ owner }, { session }) => {
    const id = word(owner);
    const count = Number(database().prepare("DELETE FROM sessions WHERE user_id = ? AND token != ?").run(id, digest(session)).changes);
    if (count) noted(id, "sessions.end", { count });
    return null;
  },
  unshare: ({ owner }) => {
    recorded({ userId: word(owner), action: "account.unshare" }, ["users"], () => database().prepare("UPDATE users SET share = NULL WHERE id = ?").run(word(owner)));
    return null;
  },
  deleteAccount: ({ owner }, { adminId }) => {
    const id = word(owner), name = nameOf(id);
    if (name === null || id === adminId) return "not_found";
    recorded({ userId: id, action: "account.delete", detail: { name } }, ["users", "sessions", "imports", "flights", "companions"], () => database().prepare("DELETE FROM users WHERE id = ?").run(id));
    tidyOriginals();
    return null;
  },

  // One action can leave an entry for each account it touched: "12,13".
  undo: ({ id }) => {
    if (typeof id !== "string" || id.length > 20_000 || !/^\d+(,\d+)*$/.test(id)) return "not_found";
    const result = undo(id.split(",").map(Number));
    return result === "undone" ? null : result === "changed" ? "moved" : "not_found";
  },
  dropDevice: ({ id }, { adminId }) => Number(database().prepare("DELETE FROM admin_devices WHERE user_id = ? AND substr(token, 1, 16) = ?").run(adminId, word(id)).changes) ? null : "not_found",
};

export const act = (input: Input, context: Context): string | null => {
  const action = Object.hasOwn(ACTIONS, word(input.do)) ? ACTIONS[word(input.do)] : null;
  return action ? action(input, context) : "action";
};
