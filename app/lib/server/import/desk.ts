import { busy, importOf, reopenImport, startImport } from "../imports";
import { moveOriginals, originalData, originalsOf } from "../originals";
import { runImport, type Upload } from "./pipeline";
import type { SourceReport } from "./types";

// One read per account, and two across the site from the moment the files are
// taken in until every one has been parsed, are in memory at a time.
const receiving = new Set<string>();
let reading = 0;
const SITE_READS = 2;

export type Slot = { parsed: () => void; done: () => void };
export function takeSlot(userId: string): Slot | "busy" | "site_busy" {
  if (receiving.has(userId) || busy(userId)) return "busy";
  if (reading >= SITE_READS) return "site_busy";
  receiving.add(userId);
  reading++;
  let released = false;
  return { parsed: () => { if (!released) { released = true; reading--; } }, done: () => { receiving.delete(userId); } };
}

// Reads what an import could not, from the files it kept: those that went
// wrong, or all of them when nothing was found. What it did find stays. An
// import saved already is left as it is, and the rest becomes a new one.
export function readAgain(userId: string, id: string, { byAdmin = false }: { byAdmin?: boolean } = {}): { id: string; finished: Promise<void> } | "not_found" | "no_originals" | "busy" | "site_busy" {
  const item = importOf(userId, id);
  if (!item || item.status === "reading") return item ? "busy" : "not_found";
  const kept = originalsOf(id).map((original) => original.position);
  const undone = item.status === "undone";
  const wrong = undone ? [] : kept.filter((position) => item.sources[position]?.error);
  const positions = wrong.length ? wrong : undone || (!item.rows.length && item.status !== "saved") ? kept : [];
  if (!positions.length) return "no_originals";
  const slot = takeSlot(userId);
  if (typeof slot === "string") return slot;
  try {
    const fresh = (position: number): SourceReport => ({ name: item.sources[position].name, size: item.sources[position].size, format: "", flights: 0, error: null });
    let target = id, reports: SourceReport[], at = positions;
    if (item.status === "saved") {
      reports = positions.map(fresh);
      target = startImport(userId, reports, { byAdmin, locale: item.locale });
      moveOriginals(id, target, positions);
      at = positions.map((_, index) => index);
    } else {
      reports = item.sources.map((source, position) => positions.includes(position) ? fresh(position) : source);
      reopenImport(id, reports);
    }
    const uploads: Upload[] = at.map((position) => ({ name: reports[position].name, position, data: async () => (await originalData(target, position))?.data ?? null }));
    const finished = runImport(target, userId, uploads, reports, { parsed: slot.parsed, carry: item.status === "saved" || undone ? [] : item.rows });
    return { id: target, finished };
  } catch (error) {
    slot.parsed();
    throw error;
  } finally {
    slot.done();
  }
}
