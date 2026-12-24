import { importsOf, startImport } from "../../lib/server/imports";
import { takeSlot } from "../../lib/server/import/desk";
import { LIMITS, runImport, type Upload } from "../../lib/server/import/pipeline";
import type { SourceReport } from "../../lib/server/import/types";
import { fail, json, signedIn } from "../../lib/server/http";
import { dropOriginalsOf } from "../../lib/server/originals";
import { requestLocale } from "../../lib/request";

export const GET = signedIn((_request, user) => json({ imports: importsOf(user.id) }), { write: false, acting: "read" });

// Every file kept from this account's imports. The flights and the record of
// each import stay.
export const DELETE = signedIn((_request, user) => { dropOriginalsOf(user.id); return json({ ok: true }); });

// Files and pasted text in; the import is read in the background and the page
// asks after it by id. A visitor's upload starts a trial account (see signedIn).
export const POST = signedIn(async (request, user, _context, { byAdmin }) => {
  // Without a declared length the body could be any size.
  const length = Number(request.headers.get("content-length") ?? NaN);
  if (!Number.isFinite(length)) return fail("form", 411);
  if (length > LIMITS.totalBytes + 1_000_000) return fail("too_large", 413);
  const slot = takeSlot(user.id);
  if (typeof slot === "string") return fail(slot, slot === "busy" ? 409 : 503);
  try {
    const response = await receive(request, user.id, byAdmin, slot.parsed);
    if (response.status !== 202) slot.parsed();
    return response;
  } catch (error) {
    slot.parsed();
    throw error;
  } finally {
    slot.done();
  }
}, { trial: true, acting: "read" });

async function receive(request: Request, userId: string, byAdmin: boolean, parsed: () => void) {
  let form: FormData;
  try { form = await request.formData(); } catch { return fail("form"); }
  const uploads: (Upload & { data: Buffer })[] = [];
  let total = 0;
  for (const value of form.getAll("files")) {
    if (typeof value === "string") continue;
    if (value.size > LIMITS.fileBytes) return fail("file_too_large", 413);
    total += value.size;
    if (total > LIMITS.totalBytes) return fail("too_large", 413);
    uploads.push({ name: value.name.slice(0, 120) || "file", position: uploads.length, data: Buffer.from(await value.arrayBuffer()) });
  }
  const pasted = form.get("text");
  if (typeof pasted === "string" && pasted.trim()) uploads.push({ name: "pasted.txt", position: uploads.length, data: Buffer.from(pasted.slice(0, LIMITS.pasteChars), "utf8") });
  if (!uploads.length) return fail("empty");
  if (uploads.length > LIMITS.files) return fail("too_many_files");
  const reports: SourceReport[] = uploads.map((upload) => ({ name: upload.name, size: upload.data.length, format: "", flights: 0, error: null }));
  const id = startImport(userId, reports, { byAdmin, locale: await requestLocale() });
  void runImport(id, userId, uploads, reports, { parsed });
  return json({ id }, 202);
}
