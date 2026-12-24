import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, mock, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { startProdServer } from "vinext/server/prod-server";

// How a flight really went, against a stand-in for VariFlight: what is asked
// and how often, what joins a logged flight and what never does, and what
// happens when nobody answers. The flights are made up.
const dir = mkdtempSync(join(tmpdir(), "flyprint-flown-"));
let origin = "", server, down = false;
const asked = [];
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const RECENT = day(-30);

// Its times are each airport's own clock counted as if it stood in China.
const clock = (date, time) => Date.parse(`${date}T${time}:00+08:00`) / 1000;
const leg = (forg, fdst, date, out, home, off, on, { over = 0, tail = "GZBKO", type = "B789" } = {}) => {
  const next = new Date(Date.parse(`${date}T00:00:00Z`) + over * 86_400_000).toISOString().slice(0, 10);
  return { forg, fdst, scheduledDeptime: clock(date, out), scheduledArrtime: clock(next, home), actualDeptime: off && clock(date, off), actualArrtime: on && clock(next, on), aircraftNumber: tail, ftype: type };
};
// Answers no one should have to expect, by flight number.
const good = leg("LHR", "JFK", RECENT, "08:20", "11:05");
const STRANGE = {
  ZZ1: [200, { code: 200, data: { rows: {} } }], ZZ2: [200, { code: 200, data: { rows: [null, 7] } }], ZZ3: [200, { code: 200, data: { rows: [{ ...good, forg: 5 }] } }],
  ZZ4: [200, { code: 200, data: { rows: [{ ...good, scheduledDeptime: 9e15 }] } }], ZZ5: [200, { code: 200 }], ZZ6: [200, "<html>"], ZZ7: [403, { code: 200, data: { rows: null } }],
  ZZ8: [200, { code: 200, data: { rows: null }, pad: "x".repeat(5_000_000) }], ZZ9: [200, { code: 200, data: { rows: [null, { ...good, aircraftNumber: 9, ftype: {}, actualDeptime: "x" }] } }],
};
const NUMBERS = {
  BA117: (date) => [leg("LHR", "JFK", date, "08:20", "11:05", "09:06", "11:40")],
  BA15: (date) => [leg("LHR", "SIN", date, "22:00", "18:40", "22:20", "17:57", { over: 1 }), leg("LHR", "SYD", date, "22:00", "06:05", "22:20", "05:10", { over: 2 }), leg("SIN", "SYD", date, "20:20", "06:05", "20:38", "05:20", { over: 1, tail: "GZBKB" })],
  CX251: (date) => [leg("HKG", "LHR", date, "23:05", "05:40", "23:20", "05:28", { over: 1, tail: "BKQW", type: "B77W" })],
  MU5101: (date) => [leg("SHA", "PEK", date, "08:00", "10:15", "08:12", "10:01", { tail: "B321M", type: "A359" })],
};
const between = (from, to, count) => Array.from({ length: count }, (_, index) => [from[0] + (to[0] - from[0]) * index / (count - 1), from[1] + (to[1] - from[1]) * index / (count - 1)]);
const LHR = [-0.45, 51.47], JFK = [-73.78, 40.64], SIN = [103.99, 1.36], SYD = [151.18, -33.95];
const trace = (points, seconds) => points.map(([long, lat], index) => ({ time: 1_780_000_000 + index * seconds, position: { lat, long }, height: index && index < points.length - 1 ? 11_000 : 0, speed: 880 }));

const upstream = createServer((request, response) => {
  let text = "";
  request.on("data", (data) => { text += data; }).on("end", () => {
    const body = JSON.parse(text), path = "forg" in body;
    asked.push(`${path ? "path" : "legs"} ${body.fnum} ${body.flightDate ?? body.schedDate}`);
    assert.equal(request.headers.authorization, "Bearer stand-in");
    assert.deepEqual(Object.keys(body).sort(), path ? ["fdst", "fnum", "forg", "schedDate"] : ["flightDate", "fnum", "indexs"], "never for whom");
    const answer = (status, value) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (down) return answer(200, { code: 40101, msg: "token expired" });
    if (STRANGE[body.fnum]) return answer(...STRANGE[body.fnum]);
    if (!path) return answer(200, { code: 200, msg: "OK", data: { total: 0, rows: NUMBERS[body.fnum]?.(body.flightDate) ?? null } });
    if (body.fnum === "BA117") { const points = trace(between(LHR, JFK, 60), 420); points[20].position = { lat: -40, long: 10 }; return answer(200, { code: 200, data: { trace: points } }); }
    // One part of a flight that calls somewhere on the way.
    if (body.fnum === "BA15") return answer(200, { code: 200, data: { trace: trace(between(SIN, SYD, 40), 600) } });
    answer(200, { code: 400, message: "some error" });
  });
});

before(async () => {
  mock.timers.enable({ apis: ["setInterval"] });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  Object.assign(process.env, { FLYPRINT_DATA_DIR: dir, VARIFLIGHT_TOKEN: "stand-in", VARIFLIGHT_URL: `http://127.0.0.1:${upstream.address().port}`, FLYPRINT_ORIGIN: "https://flyprint.example" });
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY_BACKUP"]) delete process.env[name];
  const started = await startProdServer({ port: 0, host: "127.0.0.1", outDir: fileURLToPath(new URL("../dist", import.meta.url)), silent: true });
  server = started.server;
  origin = `http://127.0.0.1:${started.port}`;
});
after(() => { server?.close(); upstream.close(); mock.timers.reset(); for (const name of ["VARIFLIGHT_TOKEN", "VARIFLIGHT_URL", "FLYPRINT_ORIGIN"]) delete process.env[name]; });

async function api(path, { method, body, form, cookie = "", from = "" } = {}) {
  const response = await fetch(`${origin}${path}`, { method: method ?? (body || form ? "POST" : "GET"), redirect: "manual", headers: { origin, cookie, "accept-language": "en", ...(from ? { "x-forwarded-for": from } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: form ?? (body ? JSON.stringify(body) : undefined) });
  return { response, status: response.status, data: (response.headers.get("content-type") ?? "").includes("json") ? await response.json() : await response.text() };
}
const signUp = async (name) => (await api("/api/auth/signup", { body: { email: `${name}@example.com`, password: "a-long-password", name } })).response.headers.get("set-cookie").split(";")[0];
const rows = (sql, ...values) => { const db = new DatabaseSync(join(dir, "waypoint.db")); try { return db.prepare(sql).all(...values).map((row) => ({ ...row })); } finally { db.close(); } };
const logged = async (cookie, id) => (await api("/api/app/archive", { cookie })).data.archive.flights.find((flight) => flight.id === id);
const add = async (cookie, values) => { const made = await api("/api/flights", { body: { depart: "", arrive: "", seat: "", cabin: "", aircraft: "", registration: "", ...values }, cookie }); assert.equal(made.status, 201, JSON.stringify(made.data)); return made.data.id; };

test("a number and a day give every leg on the airports' own clocks, and are asked once", async () => {
  const one = await api(`/api/flown?flight=ba0117&date=${RECENT}`);
  assert.deepEqual(one.data.legs.map((item) => [item.origin.code, item.destination.code, item.depart, item.arrive, item.aircraft, item.registration]), [["LHR", "JFK", "08:20", "11:05", "Boeing 787-9", "G-ZBKO"]]);
  await api(`/api/flown?flight=BA117&date=${RECENT}`);
  assert.deepEqual(asked, [`legs BA117 ${RECENT}`]);
  assert.deepEqual((await api(`/api/flown?flight=BA15&date=${RECENT}`)).data.legs.map((item) => `${item.origin.code}-${item.destination.code}`), ["LHR-SIN", "LHR-SYD", "SIN-SYD"]);
  assert.deepEqual((await api(`/api/flown?flight=XX999&date=${RECENT}`)).data.legs, [], "no such flight");
  const before = asked.length;
  for (const query of [`flight=XX999&date=${RECENT}`, "flight=BA117&date=2010-01-01", `flight=BA117&date=${day(9)}`, "flight=&date=x"]) assert.deepEqual((await api(`/api/flown?${query}`)).data.legs, []);
  assert.equal(asked.length, before, "nothing to ask");
});

test("someone passing by gets a few answers an hour, and cannot tell from them what the site already knows", async () => {
  const from = "198.51.100.7", status = [];
  for (let index = 0; index < 22; index++) status.push((await api(`/api/flown?flight=XX${100 + index}&date=${RECENT}`, { from })).status);
  assert.deepEqual([status.slice(0, 20), status.slice(20)], [Array(20).fill(200), [429, 429]]);
  assert.equal((await api(`/api/flown?flight=BA117&date=${RECENT}`, { from })).status, 429, "known or not, the same answer");
  // A number no timetable has, looked up for someone: the open list of routes does not show it.
  NUMBERS.ZZ777 = (date) => [leg("LHR", "JFK", date, "08:20", "11:05", "09:06", "11:40")];
  const mine = await signUp("lists");
  assert.equal((await api(`/api/flown?flight=ZZ777&date=${RECENT}`, { cookie: mine })).data.legs.length, 1);
  assert.deepEqual((await api(`/api/routes?flight=ZZ777&date=${RECENT}`, { from })).data.legs, []);
  assert.equal((await api(`/api/routes?flight=ZZ777&date=${RECENT}`, { cookie: mine })).data.legs.length, 1);
});

test("what its owner left empty is filled on their pages; the log, the export and everyone else go without", async () => {
  const mine = await signUp("flew"), other = await signUp("other");
  const id = await add(mine, { date: RECENT, flight: "BA117", origin: "LHR", destination: "JFK", seat: "12A" });
  assert.deepEqual((await api(`/api/flights/${id}/flown`, { cookie: other })).status, 404);
  const first = await api(`/api/flights/${id}/flown`, { cookie: mine });
  assert.equal(first.data.track.points.length, 59, "a fix out of the way is left out");
  assert.ok(first.data.track.km > 5500 && first.data.track.km < 6500 && first.data.track.high === 11_000);
  const flight = await logged(mine, id);
  assert.deepEqual([flight.depart, flight.arrive, flight.timeSource, flight.aircraft.model, flight.aircraft.registration], ["08:20", "11:05", "historical_schedule", "Boeing 787-9", "G-ZBKO"]);
  assert.deepEqual(flight.flown, { off: "09:06", offDay: 0, late: 46, on: "11:40", onDay: 0, lateIn: 35 });
  const page = (await api(`/flights/${id}`, { cookie: mine })).data;
  for (const words of ["09:06", "Took off 46 min late, landed 35 min late.", "from VariFlight"]) assert.ok(page.includes(words), words);
  const stored = () => rows("SELECT depart, arrive, aircraft, seat FROM flights WHERE id = ?", id)[0];
  assert.deepEqual(stored(), { depart: "", arrive: "", aircraft: null, seat: "12A" });
  assert.doesNotMatch(JSON.stringify((await api("/api/export", { cookie: mine })).data), /ZBKO|08:20|09:06/);
  // Their public page shows the route and nothing that was looked up.
  const { data: { share } } = await api("/api/account/share", { body: { on: true }, cookie: mine });
  const open = (await api(`/s/${share}`)).data;
  assert.ok(/JFK/.test(open), "the route is there");
  // The visitor's own page carries the sample too, so only this flight is looked at.
  const theirs = open.match(/BA117.{0,600}/)[0];
  assert.ok(!open.includes("ZBKO") && !/08:20|11:05|09:06|flown|787/.test(theirs), "what was looked up is not");
  // The form showed the joined values; what was not touched is not written down as theirs.
  const was = { date: RECENT, flight: "BA117", origin: "LHR", destination: "JFK", depart: "08:20", arrive: "11:05", seat: "12A", cabin: "", aircraft: "Boeing 787-9", registration: "G-ZBKO" };
  assert.equal((await api(`/api/flights/${id}`, { method: "PATCH", body: { ...was, seat: "14C", was }, cookie: mine })).status, 200);
  assert.deepEqual(stored(), { depart: "", arrive: "", aircraft: null, seat: "14C" });
  // The app on the phone sends all it showed and not what it started from.
  assert.equal((await api(`/api/flights/${id}`, { method: "PATCH", body: { ...was, seat: "15D" }, cookie: mine })).status, 200);
  assert.deepEqual(stored(), { depart: "", arrive: "", aircraft: null, seat: "15D" });
  assert.equal((await api(`/api/flights/${id}`, { method: "PATCH", body: { ...was, depart: "08:30", seat: "14C" }, cookie: mine })).status, 200);
  assert.deepEqual(stored(), { depart: "08:30", arrive: "11:05", aircraft: null, seat: "14C" }, "a time put right keeps the other as shown");
  assert.equal((await api(`/api/flights/${id}`, { method: "PATCH", body: { ...was, depart: "", arrive: "", seat: "14C" }, cookie: mine })).status, 200);
  // A registration put right brings its type along, and then it is theirs and stands.
  assert.equal((await api(`/api/flights/${id}`, { method: "PATCH", body: { ...was, seat: "14C", registration: "G-ZBKA", was: { ...was, seat: "14C" } }, cookie: mine })).status, 200);
  assert.equal(JSON.parse(stored().aircraft).registration, "G-ZBKA");
  assert.equal((await logged(mine, id)).aircraft.registration, "G-ZBKA");
  const calls = asked.length;
  await api(`/api/flights/${id}/flown`, { cookie: mine });
  assert.equal(asked.length, calls, "all of it known");
});

test("one part of a flight is not taken for all of it", async () => {
  const mine = await signUp("through");
  const id = await add(mine, { date: RECENT, flight: "BA15", origin: "LHR", destination: "SYD" });
  const { data } = await api(`/api/flights/${id}/flown`, { cookie: mine });
  assert.equal(data.track, null);
  assert.deepEqual((await logged(mine, id)).flown, { off: "22:20", offDay: 0, late: 20, on: "05:10", onDay: 2, lateIn: -55 });
});

test("an import without airports takes them from the day's own record", async () => {
  const mine = await signUp("reads");
  const form = new FormData();
  form.append("files", new Blob([`日期,航班号,座位\n${RECENT},CX251,30K\n${RECENT},MU5101,8A`]), "log.csv");
  const { data: { id } } = await api("/api/imports", { form, cookie: mine });
  let draft;
  for (let attempt = 0; attempt < 60; attempt++) { draft = (await api(`/api/imports/${id}`, { cookie: mine })).data; if (draft.status !== "reading") break; await new Promise((resolve) => setTimeout(resolve, 60)); }
  assert.deepEqual(draft.rows.map((row) => [row.fields.flight, row.fields.origin, row.fields.destination, row.include]).sort(), [["CX251", "HKG", "LHR", true], ["MU5101", "SHA", "PEK", true]]);
});

test("the rest is filled in by itself, what is soon out of reach first", async () => {
  const mine = await signUp("waits");
  for (const [flight, date, from, to] of [["CX251", "2019-05-05", "HKG", "LHR"], ["MU5101", day(-350), "SHA", "PEK"], ["CX251", day(-200), "HKG", "LHR"]]) await add(mine, { date, flight, origin: from, destination: to });
  asked.length = 0;
  mock.timers.tick(600_000);
  await new Promise((resolve) => setTimeout(resolve, 700));
  const legs = asked.filter((line) => line.startsWith("legs"));
  assert.deepEqual(legs, [`legs MU5101 ${day(-350)}`, `legs CX251 ${day(-200)}`, "legs CX251 2019-05-05"]);
  assert.ok(asked.includes(`path MU5101 ${day(-350)}`) && !asked.includes("path CX251 2019-05-05"));
  asked.length = 0;
  mock.timers.tick(600_000);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(asked, [], "each once");
});

test("no answer is not an answer: nothing is kept, the pages work, and it is left alone for a while", async (t) => {
  t.mock.method(console, "error", () => {});
  const mine = await signUp("down");
  down = true;
  const id = await add(mine, { date: day(-40), flight: "BA117", origin: "LHR", destination: "JFK" });
  asked.length = 0;
  assert.deepEqual((await api(`/api/flights/${id}/flown`, { cookie: mine })).data, { news: false, track: null });
  assert.equal((await api(`/flights/${id}`, { cookie: mine })).status, 200);
  await api(`/api/flown?flight=BA117&date=${day(-41)}`, { cookie: mine });
  assert.equal(asked.length, 1, "not knocked on again at once");
  down = false;
  const real = Date.now;
  t.after(() => { Date.now = real; });
  Date.now = () => real() + 60_000;
  assert.equal((await api(`/api/flights/${id}/flown`, { cookie: mine })).data.news, true);
});

test("an answer that makes no sense harms nothing: no page, no import, not the flights behind it", async (t) => {
  t.mock.method(console, "error", () => {});
  const real = Date.now;
  t.after(() => { Date.now = real; });
  const mine = await signUp("strange"), held = (flight) => { const db = new DatabaseSync(join(dir, "flown.sqlite")); try { return db.prepare("SELECT COUNT(*) AS n FROM days WHERE flight = ?").get(flight).n; } finally { db.close(); } };
  let ahead = 0;
  for (const flight of Object.keys(STRANGE)) {
    // Past whatever wait the last one began.
    ahead += 7 * 3_600_000; const at = ahead; Date.now = () => real() + at;
    const answer = await api(`/api/flown?flight=${flight}&date=${RECENT}`, { cookie: mine });
    assert.equal(answer.status, 200, flight);
    assert.equal(answer.data.legs.length, flight === "ZZ9" ? 1 : 0, flight);
    assert.equal(held(flight), flight === "ZZ9" ? 1 : 0, `${flight} is not kept as no such flight`);
  }
  Date.now = () => real() + ahead + 30 * 3_600_000;
  const form = new FormData();
  form.append("files", new Blob([`日期,航班号,出发,到达\n${RECENT},CA1501,PEK,SHA\n${RECENT},ZZ1,,\n${RECENT},CX251,,`]), "log.csv");
  const { data: { id } } = await api("/api/imports", { form, cookie: mine });
  let draft;
  for (let attempt = 0; attempt < 60; attempt++) { draft = (await api(`/api/imports/${id}`, { cookie: mine })).data; if (draft.status !== "reading") break; await new Promise((resolve) => setTimeout(resolve, 60)); }
  assert.deepEqual([draft.status, draft.rows.map((row) => `${row.fields.flight} ${row.fields.origin}`).sort()], ["ready", ["CA1501 PEK", "CX251 HKG", "ZZ1 "]]);
});

test("a long import stops at the day's limit, and at the first failure", async (t) => {
  t.mock.method(console, "error", () => {});
  const mine = await signUp("long"), real = Date.now, calls = () => rows2("SELECT COALESCE(SUM(legs + tracks), 0) AS n FROM calls")[0].n;
  const rows2 = (text) => { const db = new DatabaseSync(join(dir, "flown.sqlite")); try { return db.prepare(text).all(); } finally { db.close(); } };
  t.after(() => { Date.now = real; process.env.VARIFLIGHT_DAILY = "300"; down = false; });
  Date.now = () => real() + 40 * 3_600_000 * 10;
  const send = async (from) => {
    const form = new FormData();
    form.append("files", new Blob([`日期,航班号\n${Array.from({ length: 60 }, (_, index) => `${RECENT},CX${from + index}`).join("\n")}`]), "log.csv");
    const { data: { id } } = await api("/api/imports", { form, cookie: mine });
    for (let attempt = 0; attempt < 80; attempt++) { const { data } = await api(`/api/imports/${id}`, { cookie: mine }); if (data.status !== "reading") return data; await new Promise((resolve) => setTimeout(resolve, 60)); }
  };
  // Imports leave some of the day to whoever is at the form.
  const spent = calls();
  process.env.VARIFLIGHT_DAILY = String(Math.ceil((spent + 10) / 0.85));
  await send(100);
  assert.ok(calls() - spent >= 10 && calls() - spent <= 11, `${calls() - spent} asked`);
  process.env.VARIFLIGHT_DAILY = "300";
  down = true;
  const before = calls();
  assert.equal((await send(300)).status, "ready");
  assert.ok(calls() - before <= 3, "only those already on their way");
});
