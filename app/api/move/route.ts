import { randomBytes } from "node:crypto";
import { MOVED_HEADER, formerHosts, hostOf, newOrigin } from "../../lib/server/address";
import { ADMIN_COOKIE, adminCookie, adminOf } from "../../lib/server/admin/access";
import { ARRIVAL_COOKIE, arrivalCookie, validRef } from "../../lib/server/arrivals";
import { SESSION_COOKIE, absorbGuest, digest, endSession, sessionCookie, userForToken, type User } from "../../lib/server/auth";
import { database, now } from "../../lib/server/db";
import { clientAddress, cookieValue, isSecure } from "../../lib/server/http";

// The site has moved: a page asked for at an address it had before is sent on
// to the one it has now. Cookies stay with the address that set them, so a
// reader who has some is sent on with a code, and the new address gives the
// same cookies again in exchange for it: nobody is signed out by the move, and
// a trial without an account keeps its flights. The code works once, within a
// minute, in the browser it was made for. Codes are kept in memory only: one
// that is lost is made again, once.

const LIVES = 60_000, MOST = 2000, EACH = 8, AGAIN = "_moved=1";
type Carried = { until: number; agent: string; address: string; cookies: Record<string, string> };
const waiting = new Map<string, Carried>();

// What is carried, and what it has to look like.
const CARRIED: Record<string, (value: string) => boolean> = {
  [SESSION_COOKIE]: (value) => !!userForToken(value),
  [ADMIN_COOKIE]: (value) => /^[\w-]{20,100}$/.test(value),
  [ARRIVAL_COOKIE]: (value) => validRef(value) === value,
  "flight-atlas-locale": (value) => /^(zh-Hans|zh-Hant|en)$/.test(value),
  "waypoint-zone": (value) => /^[A-Za-z0-9_+\-/%]{1,64}$/.test(value),
};
const agentOf = (request: Request) => digest(request.headers.get("user-agent") ?? "");

const sent = (location: string, status: number, headers: Headers = new Headers()) => {
  headers.set("location", location);
  headers.set("cache-control", "no-store");
  headers.set("referrer-policy", "no-referrer");
  return new Response(null, { status, headers });
};

// Only ever a page of this site.
function pageAt(origin: string, path: string | null) {
  try {
    const url = new URL(path || "/", origin);
    return url.origin === origin && !url.pathname.startsWith("/api/") ? url.pathname + url.search : "/";
  } catch { return "/"; }
}

export async function GET(request: Request) {
  const origin = newOrigin();
  if (!origin) return new Response(null, { status: 404 });
  database();
  return formerHosts().has(hostOf(request)) ? leave(request, origin) : arrive(request, origin);
}

function leave(request: Request, origin: string) {
  const asked = request.headers.get(MOVED_HEADER) ?? "/", again = asked.endsWith(AGAIN), page = pageAt(origin, again ? asked.slice(0, -AGAIN.length - 1) : asked);
  const cookies: Record<string, string> = {};
  for (const [name, looks] of Object.entries(CARRIED)) { const value = cookieValue(request, name); if (value && looks(value)) cookies[name] = value; }
  if (!cookies[SESSION_COOKIE]) delete cookies[ADMIN_COOKIE];
  if (!Object.keys(cookies).length) return sent(origin + page, 301);
  const address = clientAddress(request), code = randomBytes(24).toString("base64url");
  makeRoom(address);
  waiting.set(digest(code), { until: now() + LIVES, agent: agentOf(request), address, cookies });
  return sent(`${origin}/api/move?${new URLSearchParams({ code, to: page, from: hostOf(request), ...(again ? { again: "1" } : {}) })}`, 302);
}

// A few for each address, and in a rush those who are signed in go first.
function makeRoom(address: string) {
  const own: string[] = [];
  for (const [code, carried] of waiting) if (carried.until < now()) waiting.delete(code); else if (carried.address === address) own.push(code);
  if (own.length >= EACH) waiting.delete(own.find((code) => !waiting.get(code)!.cookies[SESSION_COOKIE]) ?? own[0]);
  if (waiting.size < MOST) return;
  for (const [code, carried] of waiting) if (!carried.cookies[SESSION_COOKIE]) { waiting.delete(code); return; }
  waiting.delete(waiting.keys().next().value!);
}

function arrive(request: Request, origin: string) {
  const asked = new URL(request.url).searchParams, page = pageAt(origin, asked.get("to")), code = asked.get("code") ?? "", carried = codeFor(request, code);
  // Looked at ahead of time by something that only wants to know where it leads.
  if (request.method === "HEAD") return sent(origin + page, 302);
  if (!carried) {
    // Lost in a restart, or too late: the address it came from makes another, once.
    const from = asked.get("from") ?? "";
    if (code && !asked.has("again") && formerHosts().has(from) && !userForToken(cookieValue(request, SESSION_COOKIE))) return sent(`${isSecure(request) ? "https" : "http"}://${from}${page}${page.includes("?") ? "&" : "?"}${AGAIN}`, 302);
    return sent(origin + page, 302);
  }
  waiting.delete(digest(code));
  return sent(origin + page, 302, handOver(request, carried));
}

function codeFor(request: Request, code: string) {
  const carried = waiting.get(digest(code));
  return carried && carried.until >= now() && carried.agent === agentOf(request) ? carried : null;
}

function handOver(request: Request, carried: Carried) {
  const headers = new Headers(), secure = isSecure(request), { cookies } = carried, token = cookies[SESSION_COOKIE], here = userForToken(cookieValue(request, SESSION_COOKIE)), user = userForToken(token);
  let reader: User | null = here;
  if (user && user.id !== here?.id) {
    // As when signing in from a trial: its flights join whoever stays. Only on one network, where it is surely one reader.
    const same = carried.address === clientAddress(request);
    if (here && user.guest && same) { absorbGuest(user.id, here.id); endSession(token); }
    else if (!here || (here.guest && same)) {
      if (here) { absorbGuest(here.id, user.id); endSession(cookieValue(request, SESSION_COOKIE)!); }
      const { expires_at } = database().prepare("SELECT expires_at FROM sessions WHERE token = ?").get(digest(token)) as { expires_at: number };
      headers.append("set-cookie", sessionCookie(token, secure, Math.max(1, Math.ceil((expires_at - now()) / 86_400_000))));
      reader = user;
    }
  }
  const admin = cookies[ADMIN_COOKIE];
  if (admin && !cookieValue(request, ADMIN_COOKIE) && adminOf(reader, (name) => name === ADMIN_COOKIE ? admin : null)) headers.append("set-cookie", adminCookie(admin, secure));
  if (cookies[ARRIVAL_COOKIE] && !cookieValue(request, ARRIVAL_COOKIE)) headers.append("set-cookie", arrivalCookie(cookies[ARRIVAL_COOKIE], secure));
  for (const name of ["flight-atlas-locale", "waypoint-zone"]) if (cookies[name] && !cookieValue(request, name)) headers.append("set-cookie", `${name}=${cookies[name]}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`);
  return headers;
}
