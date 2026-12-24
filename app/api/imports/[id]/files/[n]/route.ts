import { importOf } from "../../../../../lib/server/imports";
import { originalData, originalResponse } from "../../../../../lib/server/originals";
import { openOriginal } from "../../../../../lib/server/admin/originals";
import { fail, signedIn } from "../../../../../lib/server/http";

// One of the files an import was read from, back to its owner. Opened by the
// admin on someone's behalf, it is written down as from the admin pages.
export const GET = signedIn(async (_request, user, { params }, { byAdmin }) => {
  const { id, n } = await params;
  if (!importOf(user.id, id) || !/^\d{1,3}$/.test(n)) return fail("not_found", 404);
  if (byAdmin) return await openOriginal(id, Number(n), "") ?? fail("not_found", 404);
  const file = await originalData(id, Number(n));
  return file ? originalResponse(file) : fail("not_found", 404);
}, { write: false, acting: "read" });
