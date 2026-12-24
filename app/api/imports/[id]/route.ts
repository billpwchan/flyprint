import { airport, atlasFor } from "../../../lib/server/gazetteer";
import { askAbout, commitImport, draftOf, existingOf, importOf, returnImport, saveDraft, withdrawImport, type Edit } from "../../../lib/server/imports";
import { allowAttempt } from "../../../lib/server/auth";
import { readAgain } from "../../../lib/server/import/desk";
import { tell } from "../../../lib/server/import/retry";
import { tellAdmin } from "../../../lib/server/admin/access";
import { noted } from "../../../lib/server/admin/record";
import { dropOriginals } from "../../../lib/server/originals";
import { EDITABLE, NOTE, type DraftRow } from "../../../lib/server/import/types";
import { acting, answer, measure, offered, place, recordOf, settle, type Existing } from "../../../lib/server/import/normalize";
import { body, fail, json, signedIn, text } from "../../../lib/server/http";
import type { Flight } from "../../../lib/data";
import { DESIGNATORS } from "../../../lib/server/import/designators";

// Names and positions for every code the draft uses, so the page can show cities.
const atlasOfRows = (rows: DraftRow[]) => atlasFor(rows.flatMap((row) => [
  { origin: row.fields.origin, destination: row.fields.destination, airline: row.airline },
  ...(row.choices ?? []).map((leg) => ({ ...leg, airline: "" })),
  ...[...(row.among?.origin ?? []), ...(row.among?.destination ?? [])].map((code) => ({ origin: code, destination: code, airline: "" })),
]) as Flight[]);

export const GET = signedIn(async (_request, user, { params }) => {
  const item = importOf(user.id, (await params).id);
  if (!item) return fail("not_found", 404);
  return json({ ...item, atlas: atlasOfRows(item.rows) });
}, { write: false, acting: "read" });

// Every row is measured again against the log as it is now, not as it was
// when the draft was read: another import may have been saved since.
function applyEdits(rows: DraftRow[], byKey: Map<string, Edit>, existing: Existing[]) {
  const drafted = new Map(rows.map((row) => [row.key, row.state]));
  for (const row of rows) {
    const edit = byKey.get(row.key);
    if (!edit) continue;
    const like = row.near ? row.duplicateOf : null;
    if (edit.same !== undefined) delete row.candidate.same;
    const touched = new Set<string>();
    for (const field of EDITABLE) {
      const value = edit.fields?.[field];
      if (typeof value !== "string" || value === row.fields[field]) continue;
      row.fields[field] = value.trim().slice(0, field === "note" ? NOTE : 40);
      touched.add(field);
      // The arrival day read with the old date no longer applies.
      if (field === "date") row.candidate.arrivalDate = "";
    }
    for (const field of ["flight", "seat"] as const) row.fields[field] = row.fields[field].toUpperCase().replace(/\s+/g, "");
    const ends = (["origin", "destination"] as const).filter((end) => typeof edit.fields?.[end] === "string");
    if (ends.length) answer(row, ends);
    // A new number or day may fill in an end nobody has given yet.
    if (touched.size && (!airport(row.fields.origin) || !airport(row.fields.destination))) place(row, existing);
    if (edit.same !== true) continue;
    // The flight it was like once the other answers were in, which the draft may not have known yet.
    measure(row, existing, DESIGNATORS);
    const same = row.near ? row.duplicateOf : like;
    if (same) row.candidate.same = same;
  }
  for (const row of rows) measure(row, existing, DESIGNATORS);
  settle(rows, false);
  for (const row of rows) {
    const edit = byKey.get(row.key);
    if (edit) {
      // A row that has just become logged already or cancelled starts unticked;
      // once the reader has seen it so, their tick stands.
      const seen = edit.seen ?? drafted.get(row.key), turned = seen !== row.state;
      row.include = !!edit.include && !(turned && edit.same === undefined && (row.state === "duplicate" || row.state === "cancelled" || offered(row)));
      // One that was only out because it was logged already, and on its corrected day is not, joins the rest.
      if (turned && seen === "duplicate" && row.state === "new" && edit.same === undefined) row.include = true;
    }
    if (row.state === "problem") row.include = false;
  }
  return rows;
}

// again: read what failed once more, from the files kept · ask: have someone
// look into it · forget: delete the files kept · return: an undone import back in · check: recompute edited rows ·
// save: write the included rows to the log
export const POST = signedIn(async (request, user, { params }, { change, byAdmin }) => {
  const id = (await params).id;
  const input = await body<{ action: string; edits: Edit[]; note: string }>(request);
  const rows = draftOf(user.id, id);
  const edits = Array.isArray(input.edits) ? input.edits.slice(0, 5000) : [];
  const byKey = new Map(edits.map((edit) => [edit.key, edit]));
  if (input.action === "again") {
    // What the reader has changed and ticked so far is kept before the rest is read.
    if (rows?.length && edits.length) saveDraft(user.id, id, applyEdits(rows, byKey, existingOf(user.id)));
    const read = readAgain(user.id, id, { byAdmin });
    if (typeof read === "string") return fail(read, read === "site_busy" ? 503 : read === "busy" ? 409 : 404);
    if (byAdmin) noted(user.id, "import.again");
    // Read again by the admin, its owner is told once there is something to check.
    void read.finished.then(() => byAdmin ? tell(user.id, read.id) : false);
    return json({ id: read.id }, 202);
  }
  if (input.action === "ask") {
    if (user.guest) return fail("guest", 403);
    if (!importOf(user.id, id)) return fail("not_found", 404);
    if (!allowAttempt([[`ask:${user.id}`, 5]], 24 * 60 * 60_000)) return fail("throttled", 429);
    const at = askAbout(user.id, id, text(input.note, 600).trim());
    if (!at) return fail("no_originals", 404);
    void tellAdmin(`ask:${id}:${at}`);
    return json({ ok: true });
  }
  if (input.action === "forget") {
    if (!importOf(user.id, id)) return fail("not_found", 404);
    dropOriginals(id);
    if (byAdmin) noted(user.id, "import.forget");
    return json({ ok: true });
  }
  if (input.action === "return") {
    const result = change(() => returnImport(user.id, id));
    return result ? json(result) : fail("not_found", 404);
  }
  if (!rows) return fail("not_ready", 409);
  const next = applyEdits(rows, byKey, existingOf(user.id));
  if (input.action === "check") return json({ rows: next, atlas: atlasOfRows(next) });
  if (input.action !== "save") return fail("action");
  // The save does only what the reader saw: if another import or the clock
  // changed what a row would do, or the files were read again elsewhere and
  // there are rows this page never showed, the rows go back to them first.
  const known = new Set(next.map((row) => row.key));
  const moved = (edits.length > 0 && (next.some((row) => row.include && !byKey.has(row.key)) || edits.some((edit) => !known.has(edit.key)))) || next.some((row) => { const seen = byKey.get(row.key)?.seen; return !!seen && seen !== row.state && (row.include || !!byKey.get(row.key)?.include); });
  if (moved) return json({ changed: true, rows: next, atlas: atlasOfRows(next) });
  // A sure duplicate is never written, whatever is ticked. A changed or
  // cancelled booking acts on the flight it matched, once.
  const chosen = next.filter((row) => row.include && row.state !== "problem" && !(row.state === "duplicate" && !row.likely));
  const inserts = chosen.filter((row) => !acting(row)).map(recordOf);
  const targets = new Set<string>();
  const once = (row: DraftRow) => !!row.duplicateOf && !targets.has(row.duplicateOf) && !!targets.add(row.duplicateOf);
  const updates = chosen.filter((row) => acting(row) && row.state !== "remove" && once(row)).map((row) => ({ id: row.duplicateOf!, record: recordOf(row), changes: row.changes ?? [] }));
  const removals = chosen.filter((row) => row.state === "remove" && once(row)).map((row) => row.duplicateOf!);
  const result = change(() => commitImport(user.id, id, next, inserts, updates, removals));
  return result === null ? fail("not_ready", 409) : json(result);
}, { acting: "import.save" });

export const DELETE = signedIn(async (_request, user, { params }, { change }) => {
  const { id } = await params, result = change(() => withdrawImport(user.id, id));
  return result ? json(result) : fail("not_found", 404);
}, { acting: "import.withdraw" });
