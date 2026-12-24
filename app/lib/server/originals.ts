import { mkdirSync, readdirSync, rmSync, statfsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dataDir, database, newId, now, plainRows, whenOpened } from "./db";

// The files people import, kept beside the database until their owner deletes
// them: a read that failed can be run again without asking for them, and
// someone can look into it. A border record that was read is the exception
// (see runImport).

// What is kept stays kept. Past these a new file is read but not kept: one
// account's files, all trials' together, and what the disk must have left.
const ACCOUNT_BYTES = 1024 ** 3, TRIAL_BYTES = 2 * 1024 ** 3, FREE_BYTES = 4 * 1024 ** 3;

const folder = () => join(dataDir(), "originals");
const pathOf = (id: string) => join(folder(), id);

export type Original = { position: number; name: string; size: number };
type Kept = Original & { id: string };

const keptOf = (importId: string) => plainRows<Kept>(database().prepare("SELECT id, position, name, size FROM originals WHERE import_id = ? ORDER BY position").all(importId));
export const originalsOf = (importId: string): Original[] => keptOf(importId).map(({ position, name, size }) => ({ position, name, size }));

function hasRoom(importId: string, size: number) {
  const owner = database().prepare("SELECT u.id, u.guest FROM imports i JOIN users u ON u.id = i.user_id WHERE i.id = ?").get(importId) as { id: string; guest: number } | undefined;
  if (!owner) return false;
  const held = (where: string, value: string | number) => (database().prepare(`SELECT COALESCE(SUM(o.size), 0) AS bytes FROM originals o JOIN imports i ON i.id = o.import_id JOIN users u ON u.id = i.user_id WHERE ${where}`).get(value) as { bytes: number }).bytes;
  if (held("u.id = ?", owner.id) + size > ACCOUNT_BYTES || (owner.guest && held("u.guest = ?", 1) + size > TRIAL_BYTES)) return false;
  const disk = statfsSync(folder());
  return disk.bavail * disk.bsize - size > FREE_BYTES;
}

// Imports whose owner asked for the files to be gone while they were still coming in.
const closed = new Set<string>();
const close = (importIds: string[]) => { for (const id of importIds) closed.add(id); };

// The row goes first: a file without one is a leftover, whenever it is seen.
export async function keepOriginal(importId: string, position: number, name: string, data: Buffer) {
  const id = newId("o_");
  try {
    mkdirSync(folder(), { recursive: true, mode: 0o700 });
    if (closed.has(importId) || !hasRoom(importId, data.length)) return;
    database().prepare("INSERT INTO originals (id, import_id, position, name, size, at) VALUES (?, ?, ?, ?, ?, ?)").run(id, importId, position, name, data.length, now());
    await writeFile(pathOf(id), data, { mode: 0o600 });
    // Its account or import may have been deleted while it was written.
    if (!database().prepare("SELECT 1 FROM originals WHERE id = ?").get(id)) rmSync(pathOf(id), { force: true });
  } catch (error) {
    // Reading it matters more than keeping it.
    drop([id]);
    console.error("original not kept:", (error as NodeJS.ErrnoException).code ?? "unknown");
  }
}

export async function originalData(importId: string, position: number): Promise<{ name: string; data: Buffer } | null> {
  const row = database().prepare("SELECT id, name FROM originals WHERE import_id = ? AND position = ?").get(importId, position) as { id: string; name: string } | undefined;
  if (!row) return null;
  try { return { name: row.name, data: await readFile(pathOf(row.id)) }; } catch { return null; }
}

function drop(ids: string[]) {
  const remove = database().prepare("DELETE FROM originals WHERE id = ?");
  for (const id of ids) { remove.run(id); rmSync(pathOf(id), { force: true }); }
}
export const dropOriginal = (importId: string, position: number) => drop(keptOf(importId).filter((item) => item.position === position).map((item) => item.id));
export const renameOriginal = (importId: string, position: number, name: string) => { database().prepare("UPDATE originals SET name = ? WHERE import_id = ? AND position = ?").run(name, importId, position); };
const reading = (where: string, value: string) => (database().prepare(`SELECT id FROM imports WHERE ${where} AND status = 'reading'`).all(value) as { id: string }[]).map((row) => row.id);
export const dropOriginals = (importId: string) => { close(reading("id = ?", importId)); drop(keptOf(importId).map((item) => item.id)); };
export const dropOriginalsOf = (userId: string) => { close(reading("user_id = ?", userId)); drop((database().prepare("SELECT o.id FROM originals o JOIN imports i ON i.id = o.import_id WHERE i.user_id = ?").all(userId) as { id: string }[]).map((row) => row.id)); };

// To a new import, in the order given.
export function moveOriginals(from: string, to: string, positions: number[]) {
  const move = database().prepare("UPDATE originals SET import_id = ?, position = ? WHERE import_id = ? AND position = ?");
  positions.forEach((position, index) => move.run(to, index, from, position));
}

// The files of accounts and imports that were deleted. Called wherever an
// account goes, and every hour.
export function tidyOriginals() {
  let names: string[];
  try { names = readdirSync(folder()); } catch { return; }
  const known = new Set((database().prepare("SELECT id FROM originals").all() as { id: string }[]).map((row) => row.id));
  for (const name of names) if (!known.has(name)) rmSync(pathOf(name), { force: true });
}
whenOpened(() => {
  const run = () => { try { tidyOriginals(); } catch (error) { console.error("originals sweep failed", error); } };
  run();
  setInterval(run, 3_600_000).unref();
});

const IMAGES: [string, (data: Buffer) => boolean][] = [
  ["image/png", (data) => data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))],
  ["image/jpeg", (data) => data[0] === 0xff && data[1] === 0xd8],
  ["image/gif", (data) => data.subarray(0, 3).toString("latin1") === "GIF"],
  ["image/webp", (data) => data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP"],
];
// Handed back as it came. Someone else's file never runs on this site: a
// picture may show, anything else is a download.
export function originalResponse({ name, data }: { name: string; data: Buffer }) {
  const image = IMAGES.find(([, is]) => is(data))?.[0];
  return new Response(new Uint8Array(data), { headers: {
    "content-type": image ?? "application/octet-stream",
    "content-disposition": `${image ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (mark) => `%${mark.charCodeAt(0).toString(16)}`)}`,
    "content-security-policy": "default-src 'none'; sandbox", "x-content-type-options": "nosniff", "cache-control": "no-store", "cross-origin-resource-policy": "same-origin",
  } });
}
