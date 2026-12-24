import { recordsOf, userArchive } from "../../lib/server/archive";
import { tableOf } from "../../lib/server/export";
import { signedIn } from "../../lib/server/http";
import { LOCALES } from "../../lib/locale-address";

// Everything the reader has logged: in the form the importer reads back whole,
// or with ?table=<locale> as a spreadsheet in that language.
export const GET = signedIn((request, user) => {
  const table = new URL(request.url).searchParams.get("table");
  const locale = LOCALES.find((value) => value === table);
  const now = new Date().toISOString();
  const flights = recordsOf(user.id);
  // In the order the log shows, but each as it was logged: what the site adds to a flight is not the reader's to send back.
  const order = locale ? new Map(userArchive(user).flights.map((flight, index) => [flight.id, -index])) : null;
  const [body, type, extension] = locale
    ? [tableOf(flights.toSorted((a, b) => (order!.get(a.id) ?? 0) - (order!.get(b.id) ?? 0)), locale), "text/csv", "csv"]
    : [JSON.stringify({ format: "flyprint", version: 1, exportedAt: now, flights }, null, 2), "application/json", "json"];
  return new Response(body, { headers: {
    "content-type": `${type}; charset=utf-8`,
    "content-disposition": `attachment; filename="flyprint-flights-${now.slice(0, 10)}.${extension}"`,
    "cache-control": "no-store",
  } });
}, { write: false, acting: "read" });
