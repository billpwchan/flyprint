import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { startProdServer } from "vinext/server/prod-server";

// A log somebody keeps for years: a better file completes it, a mistake can be
// taken back, and a line written about a flight stays theirs.
let origin = "", server;
before(async () => {
  Object.assign(process.env, { FLYPRINT_DATA_DIR: mkdtempSync(join(tmpdir(), "flyprint-keep-")), ANTHROPIC_API_KEY: "" });
  const started = await startProdServer({ port: 0, host: "127.0.0.1", outDir: fileURLToPath(new URL("../dist", import.meta.url)), silent: true });
  server = started.server;
  origin = `http://127.0.0.1:${started.port}`;
});
after(() => server?.close());

async function api(path, { method, body, form, cookie = "", from = "" } = {}) {
  const response = await fetch(`${origin}${path}`, { method: method ?? (body || form ? "POST" : "GET"), redirect: "manual", headers: { origin, cookie, "accept-language": "zh-CN", ...(from ? { "x-forwarded-for": from } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: form ?? (body ? JSON.stringify(body) : undefined) });
  const json = (response.headers.get("content-type") ?? "").includes("json");
  return { response, status: response.status, data: json ? await response.json() : await response.text() };
}
let people = 0;
const signUp = async (email) => { const made = await api("/api/auth/signup", { from: `198.51.100.${++people}`, body: { email, password: "a-long-password", name: email.split("@")[0] } }); assert.equal(made.status, 201, JSON.stringify(made.data)); return made.response.headers.get("set-cookie").split(";")[0]; };
async function read(csv, cookie) {
  const form = new FormData();
  form.append("files", new Blob([csv]), "log.csv");
  const { data: { id } } = await api("/api/imports", { form, cookie });
  for (let attempt = 0; attempt < 80; attempt++) { const { data } = await api(`/api/imports/${id}`, { cookie }); if (data.status !== "reading") return data; await new Promise((resolve) => setTimeout(resolve, 60)); }
  throw new Error("still reading");
}
const save = async (draft, cookie, include = (row) => row.include) => (await api(`/api/imports/${draft.id}`, { cookie, body: { action: "save", edits: draft.rows.map((row) => ({ key: row.key, include: include(row), fields: {}, seen: row.state })) } })).data;
const logged = async (cookie) => Object.fromEntries((await api("/api/export", { cookie })).data.flights.map((flight) => [`${flight.date} ${flight.flight}`, flight]));

const FIRST = "日期,航班号,出发,到达,起飞,降落,座位\n2019-03-02,CZ3109,CAN,PEK,08:00,11:10,\n2019-03-09,CZ3110,PEK,CAN,,,\n2020-01-05,HU7601,PEK,SHA,09:00,11:15,12A\n2021-05-01,,SHA,CKG,10:00,13:00,";

test("a better file fills in what the log left blank, and asks where the two disagree", async () => {
  const cookie = await signUp("better@example.com");
  assert.equal((await save(await read(FIRST, cookie), cookie)).added, 4);

  const again = await read(FIRST, cookie);
  assert.deepEqual([...new Set(again.rows.map((row) => row.state))], ["duplicate"]);
  assert.ok(again.rows.every((row) => !row.include));

  const better = await read("日期,航班号,出发,到达,起飞,降落,座位,舱位,注册号,机型,备注\n2019-03-02,CZ3109,CAN,PKX,08:00,11:10,31K,经济舱,,,\n2019-03-09,CZ3110,PEK,CAN,13:00,16:20,32A,公务舱,B-6135,A380-800,和妈妈一起\n2020-01-05,HU7601,PEK,SHA,09:30,11:45,12A,,,,\n2021-05-01,3U8888,SHA,CKG,10:00,13:00,,,,,", cookie);
  const by = Object.fromEntries(better.rows.map((row) => [row.fields.date, row]));
  assert.deepEqual(Object.values(by).map((row) => [row.fields.date, row.state, row.include]).toSorted(), [["2019-03-02", "differ", false], ["2019-03-09", "fill", true], ["2020-01-05", "differ", false], ["2021-05-01", "fill", true]]);
  assert.deepEqual(by["2019-03-02"].changes.filter((change) => change.from), [{ field: "destination", from: "PEK", to: "PKX" }]);

  // Blanks are filled unless the reader says no; what the log says itself stands.
  assert.deepEqual(await save(better, cookie), { added: 0, updated: 2, removed: 0 });
  const log = await logged(cookie), back = log["2019-03-09 CZ3110"];
  assert.deepEqual([back.depart, back.arrive, back.seat, back.cabin, back.aircraft.registration, back.note, back.timeSource], ["13:00", "16:20", "32A", "business", "B-6135", "和妈妈一起", "recorded"]);
  assert.equal(log["2021-05-01 3U8888"].airline, "3U");
  assert.deepEqual([log["2019-03-02 CZ3109"].destination, log["2020-01-05 HU7601"].depart], ["PEK", "09:00"]);

  // The file's word, where the reader takes it.
  const corrected = await read("日期,航班号,出发,到达\n2019-03-02,CZ3109,CAN,PKX", cookie);
  assert.equal((await save(corrected, cookie, () => true)).updated, 1);
  const moved = (await logged(cookie))["2019-03-02 CZ3109"];
  assert.equal(moved.destination, "PKX");
  assert.notEqual(moved.km, log["2019-03-02 CZ3109"].km);
  assert.deepEqual([moved.depart, moved.durationMinutes], ["08:00", log["2019-03-02 CZ3109"].durationMinutes]);

  // Taken back, each goes to what it was before that file.
  await api(`/api/imports/${corrected.id}`, { method: "DELETE", cookie });
  await api(`/api/imports/${better.id}`, { method: "DELETE", cookie });
  const was = await logged(cookie);
  assert.deepEqual([was["2019-03-02 CZ3109"].destination, was["2019-03-09 CZ3110"].seat, was["2019-03-09 CZ3110"].aircraft, was["2019-03-09 CZ3110"].note, was["2021-05-01 "].airline], ["PEK", "", undefined, "", ""]);
});

test("a whole import taken back by mistake comes in again as it was", async () => {
  const cookie = await signUp("mistake@example.com"), other = await signUp("stranger@example.com");
  const first = await read(FIRST, cookie);
  await save(first, cookie);
  const filled = await read("日期,航班号,出发,到达,座位\n2019-03-02,CZ3109,CAN,PEK,31K\n2022-08-08,CA1501,PEK,SHA,1A", cookie);
  assert.deepEqual(await save(filled, cookie), { added: 1, updated: 1, removed: 0 });
  const whole = await logged(cookie);

  assert.equal((await api(`/api/imports/${filled.id}`, { method: "DELETE", cookie })).data.removed, 1);
  assert.equal((await logged(cookie))["2019-03-02 CZ3109"].seat, "");
  assert.equal((await api(`/api/imports/${filled.id}`, { cookie: other, body: { action: "return" } })).status, 404);
  const listed = (await api("/api/account", { cookie })).data.imports.find((item) => item.id === filled.id);
  assert.deepEqual([listed.status, listed.back], ["undone", true]);
  assert.equal((await api(`/api/imports/${filled.id}`, { cookie, body: { action: "return" } })).data.added, 1);
  assert.deepEqual(await logged(cookie), whole);
  assert.equal((await api(`/api/imports/${filled.id}`, { cookie, body: { action: "return" } })).status, 404);
  // And it can be taken back once more.
  assert.equal((await api(`/api/imports/${filled.id}`, { method: "DELETE", cookie })).data.removed, 1);
  assert.equal(Object.keys(await logged(cookie)).length, 4);
});

test("a line about a flight is kept for its owner alone, and an app that knows of none leaves it", async () => {
  const cookie = await signUp("writer@example.com");
  await save(await read(FIRST, cookie), cookie);
  const { id } = (await logged(cookie))["2020-01-05 HU7601"];
  const was = { date: "2020-01-05", flight: "HU7601", origin: "PEK", destination: "SHA", depart: "09:00", arrive: "11:15", seat: "12A", cabin: "", aircraft: "", registration: "", note: "" };
  assert.equal((await api(`/api/flights/${id}`, { method: "PATCH", cookie, body: { ...was, note: "去见一个老朋友", was } })).status, 200);
  const old = { ...was };
  delete old.note;
  assert.equal((await api(`/api/flights/${id}`, { method: "PATCH", cookie, body: { ...old, seat: "14C", was: old } })).status, 200);
  const now = (await logged(cookie))["2020-01-05 HU7601"];
  assert.deepEqual([now.note, now.seat], ["去见一个老朋友", "14C"]);
  assert.match((await api(`/flights/${id}`, { cookie })).data, /去见一个老朋友/);

  const { data: { share } } = await api("/api/account/share", { cookie, body: { on: true } });
  const page = await api(`/s/${share}`);
  assert.equal(page.status, 200);
  assert.match(page.data, /HU7601|PEK/);
  assert.doesNotMatch(page.data, /老朋友/);
});

test("the log as a spreadsheet opens in any language and reads back whole", async () => {
  const cookie = await signUp("sheet@example.com");
  await save(await read(`${FIRST}\n2023-10-01,BA117,LHR,JFK,08:20,11:05,37A`, cookie), cookie);
  const whole = Object.values(await logged(cookie));
  const flight = whole.find((item) => item.flight === "BA117");
  const was = { date: "2023-10-01", flight: "BA117", origin: "LHR", destination: "JFK", depart: "08:20", arrive: "11:05", seat: "37A", cabin: "", aircraft: "", registration: "", note: "" };
  await api(`/api/flights/${flight.id}`, { method: "PATCH", cookie, body: { ...was, cabin: "business", note: "=1+1, \"quoted\"", was } });
  for (const locale of ["zh-Hans", "zh-Hant", "en"]) {
    const { response, data } = await api(`/api/export?table=${locale}`, { cookie });
    assert.match(response.headers.get("content-disposition"), /\.csv"$/);
    assert.match(data, /"'=1\+1, ""quoted"""/);
    const back = await signUp(`back-${locale.toLowerCase()}@example.com`);
    const draft = await read(data, back);
    assert.deepEqual(draft.rows.map((row) => row.state), Array(5).fill("new"), locale);
    await save(draft, back);
    const pick = ({ date, flight, origin, destination, depart, arrive, seat, cabin, arrivalDayOffset }) => ({ date, flight, origin, destination, depart, arrive, seat, cabin, arrivalDayOffset });
    const sorted = (list) => list.map(pick).toSorted((a, b) => a.date.localeCompare(b.date));
    assert.deepEqual(sorted(Object.values(await logged(back))), sorted(Object.values(await logged(cookie))), locale);
  }
});

test("a spreadsheet of the log, corrected and brought back, corrects those very flights", async () => {
  const cookie = await signUp("excel@example.com");
  await save(await read(FIRST, cookie), cookie);
  const before = await logged(cookie), ids = Object.values(before).map((flight) => flight.id).toSorted();
  const sheet = (await api("/api/export?table=zh-Hans", { cookie })).data;
  // Untouched, there is nothing to change.
  assert.deepEqual([...new Set((await read(sheet, cookie)).rows.map((row) => row.state))], ["duplicate"]);
  // A day and a number, which no other file could change, and an airport.
  const edited = sheet.replace("2020-01-05,HU7601", "2020-01-07,HU7603").replace(/^(2019-03-09,CZ3110.*)$/m, (line) => line.replace("PEK", "PKX"));
  const draft = await read(edited, cookie);
  assert.deepEqual(draft.rows.filter((row) => row.state !== "duplicate").map((row) => [row.state, row.include, row.changes.map((change) => `${change.field} ${change.from} ${change.to}`)]).toSorted((a, b) => a[2][0].localeCompare(b[2][0])), [["differ", true, ["date 2020-01-05 2020-01-07", "flight HU7601 HU7603"]], ["differ", true, ["origin PEK PKX"]]]);
  assert.deepEqual(await save(draft, cookie, () => true), { added: 0, updated: 2, removed: 0 });
  const now = await logged(cookie);
  assert.deepEqual(Object.values(now).map((flight) => flight.id).toSorted(), ids);
  const moved = now["2020-01-07 HU7603"];
  assert.deepEqual([moved.depart, moved.arrive, moved.arrivalDayOffset, moved.seat, moved.durationMinutes], ["09:00", "11:15", 0, "12A", 135]);
  assert.equal(now["2019-03-09 CZ3110"].origin, "PKX");
  // Somebody else's file names nobody's flights here.
  const other = await signUp("notmine@example.com");
  assert.deepEqual([...new Set((await read(sheet, other)).rows.map((row) => row.state))], ["new"]);
  await api(`/api/imports/${draft.id}`, { method: "DELETE", cookie });
  assert.deepEqual(await logged(cookie), before);
});
