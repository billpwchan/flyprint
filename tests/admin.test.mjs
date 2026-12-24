import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { startProdServer } from "vinext/server/prod-server";

// The admin pages against the production server: who gets in, what they find,
// and that every change is written down and can be put back.
let origin = "";
let server;
let dir = "";
let owner = "", owned = "", friend = "", friendId = "";
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "flyprint-admin-"));
  process.env.FLYPRINT_DATA_DIR = dir;
  process.env.FLYPRINT_ADMIN = "owner@example.com";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY_BACKUP;
  const started = await startProdServer({ port: 0, host: "127.0.0.1", outDir: fileURLToPath(new URL("../dist", import.meta.url)), silent: true });
  server = started.server;
  origin = `http://127.0.0.1:${started.port}`;
  owner = await signUp("owner@example.com", "Owner");
  friend = await signUp("friend@example.com", "Friend");
  friendId = rows("SELECT id FROM users WHERE email = 'friend@example.com'")[0].id;
});
after(() => { server?.close(); delete process.env.FLYPRINT_ADMIN; });

const rows = (sql, ...values) => { const db = new DatabaseSync(join(dir, "waypoint.db")); try { return db.prepare(sql).all(...values).map((row) => ({ ...row })); } finally { db.close(); } };
const cookieOf = (response) => (response.headers.get("set-cookie") ?? "").split(";")[0];
async function api(path, { method, body, cookie = "", from = origin, as } = {}) {
  const response = await fetch(`${origin}${path}`, {
    method: method ?? (body ? "POST" : "GET"), redirect: "manual",
    headers: { origin: from, cookie, ...(body ? { "content-type": "application/json" } : {}), ...(as ? { "x-flyprint-for": as } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (response.headers.get("content-type") ?? "").includes("json");
  return { response, status: response.status, data: json ? await response.json() : null, html: json ? "" : await response.text(), log: response.headers.get("x-flyprint-log") };
}
async function signUp(email, name) {
  const result = await api("/api/auth/signup", { body: { email, password: "a-long-password", name } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return cookieOf(result.response);
}
const act = (body, cookie = owned) => api("/api/admin", { body, cookie });
const flight = (date, number, origin, destination, depart, arrive) => ({ date, flight: number, origin, destination, depart, arrive });
const count = (id) => rows("SELECT COUNT(*) AS n FROM flights WHERE user_id = ?", id)[0].n;

test("the pages exist only for the named account, in a browser let in by a link that works once", async (t) => {
  const pages = ["/admin", "/admin/people", "/admin/flights", "/admin/imports", "/admin/arrivals", "/admin/storage", "/admin/log", `/admin/people/${friendId}`];
  for (const path of pages) for (const cookie of ["", friend]) assert.equal((await api(path, { cookie })).status, 404, path);
  // The password alone opens nothing: the page says how a browser gets in.
  const asked = await api("/admin/people", { cookie: owner });
  assert.equal(asked.status, 200);
  assert.doesNotMatch(asked.html, /friend@example\.com/);
  for (const cookie of ["", friend, owner]) {
    assert.equal((await api("/api/admin?view=flights", { cookie })).status, 404);
    assert.equal((await act({ do: "deleteAccount", owner: friendId }, cookie)).status, 404);
    assert.equal((await api("/api/flights", { cookie, as: friendId, body: flight("2025-01-01", "BA1", "LHR", "JFK", "10:00", "13:00") })).status, 403);
    assert.equal((await api(`/api/export?for=${friendId}`, { cookie })).status, 403);
  }

  const lines = t.mock.method(console, "log", () => {});
  assert.equal((await act({ do: "print" }, friend)).status, 404);
  assert.equal((await act({ do: "print" }, owner)).status, 200);
  const link = lines.mock.calls.map((call) => String(call.arguments[0])).find((line) => line.includes("/admin/open/"));
  const token = link.split("/admin/open/")[1];
  assert.equal((await api(`/admin/open/${token}`, { cookie: friend })).status, 404);
  assert.equal((await act({ do: "open", token }, friend)).status, 404);
  // Looking at the link leaves it good; opening uses it up.
  assert.equal((await api(`/admin/open/${token}`, { cookie: owner })).status, 200);
  assert.equal((await api("/api/admin", { body: { do: "open", token }, cookie: owner, from: "https://elsewhere.example" })).status, 403);
  const opened = await act({ do: "open", token }, owner);
  assert.equal(opened.status, 200);
  const device = cookieOf(opened.response);
  assert.match(opened.response.headers.get("set-cookie"), /HttpOnly; SameSite=Lax/);
  assert.equal((await act({ do: "open", token }, owner)).status, 410);
  owned = `${owner}; ${device}`;
  for (const path of pages) assert.equal((await api(path, { cookie: owned })).status, 200, path);
  // The device is the owner's: with someone else signed in it opens nothing.
  assert.equal((await api("/admin", { cookie: `${friend}; ${device}` })).status, 404);
});

test("changes made for someone else are theirs, written down, and can be put back", async () => {
  const added = await api("/api/flights", { cookie: owned, as: friendId, body: flight("2025-03-12", "BA432", "LHR", "AMS", "10:30", "12:50") });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  assert.equal(count(friendId), 1);
  assert.match(added.log, /^\d+$/);
  const edited = await api(`/api/flights/${added.data.id}`, { method: "PATCH", cookie: owned, as: friendId, body: { ...flight("2025-03-12", "BA432", "LHR", "AMS", "11:30", "13:50") } });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  assert.match((await api("/admin/log", { cookie: owned })).html, /11:30/);
  // Adding cannot be undone while a later edit stands; the edit can.
  assert.equal((await act({ do: "undo", id: added.log })).status, 409);
  assert.equal((await act({ do: "undo", id: edited.log })).status, 200);
  assert.equal(rows("SELECT depart FROM flights WHERE user_id = ?", friendId)[0].depart, "10:30");
  assert.equal((await act({ do: "undo", id: edited.log })).status, 400);
  assert.equal((await act({ do: "undo", id: added.log })).status, 200);
  assert.equal(count(friendId), 0);
});

test("an import made for someone else is not taken for their own visit", async () => {
  const upload = async (headers) => {
    const form = new FormData();
    form.set("text", "Date,Airline,Flight,From,To\n2025-04-02,CPA,255,HKG,LHR");
    const response = await fetch(`${origin}/api/imports`, { method: "POST", headers: { origin, ...headers }, body: form });
    assert.equal(response.status, 202);
    const { id } = await response.json();
    for (let tries = 0; tries < 100 && rows("SELECT status FROM imports WHERE id = ?", id)[0].status === "reading"; tries++) await new Promise((done) => setTimeout(done, 50));
    return id;
  };
  const made = await upload({ cookie: owned, "x-flyprint-for": friendId }), own = await upload({ cookie: friend });
  assert.equal(rows("SELECT by_admin FROM imports WHERE id = ?", made)[0].by_admin, 1);
  assert.equal(rows("SELECT by_admin FROM imports WHERE id = ?", own)[0].by_admin, 0);
});

test("someone else's archive opens as they see it, and their account stays out of reach", async () => {
  const entered = await act({ do: "enter", owner: friendId });
  const acting = `${owned}; ${cookieOf(entered.response)}`;
  assert.equal((await api("/api/flights", { cookie: acting, body: flight("2025-05-01", "KL1000", "LHR", "AMS", "08:00", "10:20") })).status, 201);
  assert.equal(count(friendId), 1);
  assert.match((await api("/log", { cookie: acting })).html, /KL1000/);
  assert.doesNotMatch((await api("/log", { cookie: owned })).html, /KL1000/);
  for (const [path, method] of [["/api/account", "PATCH"], ["/api/account", "DELETE"]]) assert.equal((await api(path, { method, cookie: acting, body: { name: "Other" } })).status, 403, method);
  const settings = await api("/settings", { cookie: acting });
  assert.equal(settings.status, 307);
  assert.match(settings.response.headers.get("location"), new RegExp(`/admin/people/${friendId}$`));
  // The cookie means nothing in a browser that is not the admin's.
  assert.equal((await api("/log", { cookie: `${owner}; ${cookieOf(entered.response)}` })).html.includes("KL1000"), false);
});

test("flights that cannot both be right are listed until settled or set aside", async () => {
  for (const item of [flight("2025-07-01", "MU501", "PVG", "HKG", "10:00", "12:45"), flight("2025-07-01", "CX365", "PVG", "HKG", "11:00", "13:45"), flight("2025-07-03", "CX250", "HKG", "LHR", "14:00", "20:30")]) assert.equal((await api("/api/flights", { cookie: friend, body: item })).status, 201);
  const page = async () => (await api("/admin", { cookie: owned })).html;
  const shown = await page();
  const key = shown.match(/clash:f_[a-z0-9]+:f_[a-z0-9]+/)[0];
  assert.match(shown, /MU501/);
  assert.equal((await act({ do: "setAside", key: "backup" })).status, 400);
  assert.equal((await act({ do: "setAside", key })).status, 200);
  assert.doesNotMatch(await page(), new RegExp(key));
  assert.equal((await act({ do: "bringBack" })).status, 200);
  assert.match(await page(), new RegExp(key));

  const db = new DatabaseSync(join(dir, "waypoint.db"));
  const right = db.prepare("SELECT km FROM flights WHERE flight = 'CX250'").get().km;
  db.prepare("UPDATE flights SET km = km + 900 WHERE flight = 'CX250'").run();
  db.close();
  // A write from outside is seen once the server writes something itself.
  await act({ do: "bringBack" });
  await api("/api/flights", { cookie: friend, body: flight("2025-08-01", "BA9", "LHR", "DXB", "10:00", "20:00") });
  const fixed = await act({ do: "distances" });
  assert.equal(fixed.status, 200, JSON.stringify(fixed.data));
  assert.equal(rows("SELECT km FROM flights WHERE flight = 'CX250'")[0].km, right);
  assert.equal((await act({ do: "undo", id: fixed.log })).status, 200);
  assert.equal(rows("SELECT km FROM flights WHERE flight = 'CX250'")[0].km, right + 900);
});

test("a deleted account comes back whole, and secrets are never shown", async () => {
  const before = count(friendId);
  assert.equal((await act({ do: "deleteAccount", owner: rows("SELECT id FROM users WHERE email = 'owner@example.com'")[0].id })).status, 400);
  const deleted = await act({ do: "deleteAccount", owner: friendId });
  assert.equal(deleted.status, 200);
  assert.equal(count(friendId), 0);
  assert.equal((await api("/api/auth/login", { body: { email: "friend@example.com", password: "a-long-password" } })).status, 401);
  for (const name of ["users", "sessions", "admin_devices", "admin_log"]) {
    const { data } = await api(`/api/admin?view=table&name=${name}`, { cookie: owned });
    const hidden = data.columns.flatMap((column, index) => column.secret ? [index] : []);
    assert.ok(hidden.length, name);
    assert.ok(data.rows.every((row) => hidden.every((index) => row[index] === null)), name);
    assert.doesNotMatch(JSON.stringify(data), /scrypt|password":/i);
  }
  assert.equal((await api("/api/admin?view=table&name=sqlite_master", { cookie: owned })).status, 404);
  assert.equal((await act({ do: "undo", id: deleted.log })).status, 200);
  assert.equal(count(friendId), before);
  assert.equal((await api("/api/auth/login", { body: { email: "friend@example.com", password: "a-long-password" } })).status, 200);
});

test("what the owner saves while the admin's change is on its way stays theirs", async () => {
  const before = count(friendId);
  let send;
  const slow = fetch(`${origin}/api/flights`, {
    method: "POST", duplex: "half", headers: { origin, cookie: owned, "content-type": "application/json", "x-flyprint-for": friendId },
    body: new ReadableStream({ start(controller) { send = () => { controller.enqueue(new TextEncoder().encode(JSON.stringify(flight("2024-02-01", "KL1001", "LHR", "AMS", "08:00", "10:20")))); controller.close(); }; } }),
  });
  await new Promise((done) => setTimeout(done, 200));
  assert.equal((await api("/api/flights", { cookie: friend, body: flight("2024-02-03", "LH900", "FRA", "LHR", "09:00", "09:40") })).status, 201);
  send();
  const added = await slow;
  assert.equal(added.status, 201);
  assert.equal((await act({ do: "undo", id: added.headers.get("x-flyprint-log") })).status, 200);
  assert.deepEqual(rows("SELECT flight FROM flights WHERE user_id = ? AND date LIKE '2024-02-%'", friendId), [{ flight: "LH900" }]);
  assert.equal(count(friendId), before + 1);
});

test("a page keeps writing to the archive it shows, whatever the browser has open since", async () => {
  const mine = count(rows("SELECT id FROM users WHERE email = 'owner@example.com'")[0].id), theirs = count(friendId);
  const post = (headers, body) => fetch(`${origin}/api/flights`, { method: "POST", headers: { origin, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const ownerId = rows("SELECT id FROM users WHERE email = 'owner@example.com'")[0].id;
  // The friend's archive in this tab, the cookie gone; and the other way round.
  assert.equal((await post({ cookie: owned, "x-flyprint-page": friendId }, flight("2024-03-01", "BA430", "LHR", "AMS", "08:00", "10:20"))).status, 201);
  assert.equal((await post({ cookie: `${owned}; flyprint_as=${friendId}`, "x-flyprint-page": ownerId }, flight("2024-03-02", "BA431", "AMS", "LHR", "11:00", "11:20"))).status, 201);
  assert.equal(count(friendId), theirs + 1);
  assert.equal(count(ownerId), mine + 1);
  // Nobody else gets anywhere by naming an account.
  assert.equal((await post({ cookie: friend, "x-flyprint-page": ownerId }, flight("2024-03-03", "BA432", "LHR", "AMS", "08:00", "10:20"))).status, 403);
});

test("several entries go back together or not at all", async () => {
  const add = async (date, number) => { const made = await api("/api/flights", { cookie: owned, as: friendId, body: flight(date, number, "LHR", "AMS", "08:00", "10:20") }); assert.equal(made.status, 201); return made; };
  const one = await add("2024-04-01", "BA440"), two = await add("2024-04-05", "BA441");
  assert.equal((await api(`/api/flights/${one.data.id}`, { method: "PATCH", cookie: friend, body: flight("2024-04-01", "BA440", "LHR", "AMS", "09:00", "11:20") })).status, 200);
  const both = `${one.log},${two.log}`;
  assert.equal((await act({ do: "undo", id: both })).status, 409);
  assert.equal(rows("SELECT COUNT(*) AS n FROM flights WHERE user_id = ? AND date LIKE '2024-04-%'", friendId)[0].n, 2);
  assert.equal((await act({ do: "undo", id: two.log })).status, 200);
  assert.equal((await act({ do: "undo", id: "12;" })).status, 400);
});

test("an account put back is whole, and leaves nothing in the log when its owner closes it", async () => {
  const cookie = await signUp("brief@example.com", "Brief");
  const { id } = rows("SELECT id FROM users WHERE email = 'brief@example.com'")[0];
  const gone = await act({ do: "deleteAccount", owner: id });
  assert.equal(gone.status, 200);
  assert.equal((await act({ do: "undo", id: gone.log })).status, 200);
  // Still signed in, as before.
  assert.equal((await api("/api/account", { cookie })).status, 200);
  assert.equal(rows("SELECT changes FROM admin_log WHERE user_id = ?", id)[0].changes, null);
  assert.equal((await api("/api/account", { method: "DELETE", cookie, body: { password: "a-long-password" } })).status, 200);
  assert.deepEqual(rows("SELECT id FROM admin_log WHERE user_id = ?", id), []);
});

test("only leftovers can be deleted from the data directory", async () => {
  await writeFile(join(dir, "seed.log"), "old");
  assert.equal((await act({ do: "file", name: "waypoint.db" })).status, 400);
  assert.equal((await act({ do: "file", name: "../seed.log" })).status, 400);
  assert.equal((await act({ do: "file", name: "seed.log" })).status, 200);
  assert.equal(existsSync(join(dir, "seed.log")), false);
  assert.equal(existsSync(join(dir, "waypoint.db")), true);
});
