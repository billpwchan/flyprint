import { allowAttempt, userById, userForToken, type User } from "../../lib/server/auth";
import { database } from "../../lib/server/db";
import { body, cookieValue, fail, isSecure, json, sameOrigin, sessionToken, text } from "../../lib/server/http";
import { actingCookie, adminCookie, adminOf, browserName, isAdminAccount, makeLink, openDevice, printLink } from "../../lib/server/admin/access";
import { act, type Input } from "../../lib/server/admin/actions";
import { LOG_HEADER, entriesSince, lastEntry } from "../../lib/server/admin/record";
import { openOriginal } from "../../lib/server/admin/originals";
import { runDetail, sameFlights, sheet, tableRows } from "../../lib/server/admin/store";
import { STATES, type State } from "../../lib/admin";

// The admin pages' reads and changes. To anyone else there is nothing here.
const readerOf = (request: Request) => { database(); return userForToken(sessionToken(request)); };
const adminHere = (request: Request, user: User | null) => adminOf(user, (name) => cookieValue(request, name));

export async function GET(request: Request) {
  const admin = adminHere(request, readerOf(request));
  if (!admin) return fail("not_found", 404);
  const query = new URL(request.url).searchParams;
  const ask = (name: string, max = 80) => text(query.get(name), max);
  const offset = Math.max(0, Math.floor(Number(query.get("offset")) || 0));
  switch (query.get("view")) {
    case "flights": {
      const state = ask("state") as State;
      return json(sheet({ owner: ask("owner"), query: ask("q"), state: STATES.includes(state) ? state : "all", offset }));
    }
    case "same": return json({ flights: sameFlights(ask("owner"), ask("id")) });
    case "import": { const detail = runDetail(ask("id")); return detail ? json(detail) : fail("not_found", 404); }
    case "original": return await openOriginal(ask("id"), Number(ask("n")), admin.id) ?? fail("not_found", 404);
    case "table": { const rows = tableRows(ask("name"), ask("q"), offset); return rows ? json(rows) : fail("not_found", 404); }
    default: return fail("not_found", 404);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return fail("origin", 403);
  const user = readerOf(request);
  const input = await body<Input>(request);
  const secure = isSecure(request);
  // The two steps before a browser is let in, for the admin account alone.
  if (isAdminAccount(user)) {
    if (input.do === "print") {
      if (!allowAttempt([["admin-link", 5]], 60 * 60_000)) return fail("throttled", 429);
      printLink(user!.id);
      return json({ ok: true });
    }
    if (input.do === "open") {
      const token = openDevice(text(input.token, 100), user!.id, browserName(request.headers.get("user-agent") ?? ""));
      return token ? json({ ok: true }, 200, { "set-cookie": adminCookie(token, secure) }) : fail("expired", 410);
    }
  }
  const admin = adminHere(request, user);
  if (!admin) return fail("not_found", 404);
  if (input.do === "link") return json({ path: makeLink(admin.id) });
  if (input.do === "enter") {
    const other = userById(text(input.owner, 60));
    return other && other.id !== admin.id ? json({ ok: true }, 200, { "set-cookie": actingCookie(other.id, secure) }) : fail("not_found", 404);
  }
  if (input.do === "leave") return json({ ok: true }, 200, { "set-cookie": actingCookie("", secure) });
  try {
    const last = lastEntry();
    const error = act(input, { adminId: admin.id, session: sessionToken(request) ?? "" });
    return error ? fail(error, error === "moved" ? 409 : 400) : json({ ok: true }, 200, { [LOG_HEADER]: entriesSince(last) });
  } catch (error) {
    console.error(error);
    return fail("server", 500);
  }
}
