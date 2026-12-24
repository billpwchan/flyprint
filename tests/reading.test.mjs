import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { startProdServer } from "vinext/server/prod-server";

// Flights as people have them: a line in their notes, a heading in two rows,
// an airline by its short name, a day without a year. None of it needs the model.
let origin = "", server;
before(async () => {
  Object.assign(process.env, { FLYPRINT_DATA_DIR: mkdtempSync(join(tmpdir(), "flyprint-reading-")), ANTHROPIC_API_KEY: "" });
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
async function signUp(email) {
  const made = await api("/api/auth/signup", { from: `198.51.100.${++people}`, body: { email, password: "a-long-password", name: email.split("@")[0] } });
  assert.equal(made.status, 201);
  return made.response.headers.get("set-cookie").split(";")[0];
}
async function read(cookie, { text, file, name = "log.csv" }) {
  const form = new FormData();
  if (text) form.append("text", text); else form.append("files", new Blob([file]), name);
  const { data: { id } } = await api("/api/imports", { form, cookie });
  for (let attempt = 0; attempt < 80; attempt++) {
    const { data } = await api(`/api/imports/${id}`, { cookie });
    if (data.status !== "reading") return data;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("still reading");
}
const lines = (draft) => draft.rows.map(({ fields, candidate }) => [fields.date || `?-${candidate.yearless}`, fields.flight, fields.origin, fields.destination].join(" ")).toSorted();
const act = (id, cookie, action, edits) => api(`/api/imports/${id}`, { cookie, body: { action, edits } });

test("a list from someone's notes, one flight to a line", async () => {
  const cookie = await signUp("notes@example.com");
  const draft = await read(cookie, { text: "2023年7月3日 CA1501 北京首都-上海虹桥\n2023/8/9 国航1590 虹桥 首都 12A\n2023-10-01 CX347 北京到香港 10:00-13:50 商务舱\n" });
  assert.equal(draft.status, "ready");
  assert.deepEqual(lines(draft), ["2023-07-03 CA1501 PEK SHA", "2023-08-09 CA1590 SHA PEK", "2023-10-01 CX347 PEK HKG"]);
  const by = Object.fromEntries(draft.rows.map((row) => [row.fields.flight, row.fields]));
  assert.equal(by.CA1590.seat, "12A");
  assert.deepEqual([by.CX347.depart, by.CX347.arrive, by.CX347.cabin], ["10:00", "13:50", "business"]);
  // The year in two digits first, and a year heading the lines under it.
  assert.deepEqual(lines(await read(cookie, { text: "18.7.3 CZ3109 广州 北京\n18.8.12 CZ3104 广州 北京" })), ["2018-07-03 CZ3109 CAN PEK", "2018-08-12 CZ3104 CAN PEK"]);
  assert.deepEqual(lines(await read(cookie, { text: "2017年\n7月3日 CZ3109 广州 北京\n8/12 CZ3104 广州 北京" })), ["2017-07-03 CZ3109 CAN PEK", "2017-08-12 CZ3104 CAN PEK"]);
  // A line that cannot be read is shown, never dropped without a word.
  const gap = await read(cookie, { text: "2021-03-01 CZ3109 广州 北京\n2021-03-05 CZ3104 北京 广州\n2021-04-02 CZ3101 广州 北京\n2021-04-09 CZ3102 北京 广州\n2021-05 记不清哪班了" });
  assert.deepEqual([gap.rows.length, gap.sources[0].error, gap.sources[0].lines], [4, null, ["2021-05 记不清哪班了"]]);
  // Prose is not a list, and without the model nothing is made up from it.
  assert.equal((await read(cookie, { text: "去年夏天去了伦敦，很好玩。\n下次还想去。" })).rows.length, 0);
});

test("a heading in two rows, and an airport said beside its city", async () => {
  const cookie = await signUp("sheet@example.com");
  const draft = await read(cookie, { file: "2016-2025 乘机记录,,,,,,,\n日期,航班号,出发,,,到达,,\n,,城市,机场,时间,城市,机场,时间\n2024/10/1,JD5181,北京,大兴,08:00,三亚,凤凰,12:05\n2018/12/26,CX346,香港,赤鱲角,14:30,北京,首都,17:55\n7月3日,CA1831,北京,首都,07:30,上海,虹桥,09:40" });
  // The title gives a range, so it is no year for the last row.
  assert.deepEqual(lines(draft), ["2018-12-26 CX346 HKG PEK", "2024-10-01 JD5181 PKX SYX", "?-07-03 CA1831 PEK SHA"]);
  const flown = draft.rows.find((row) => row.fields.flight === "JD5181");
  assert.deepEqual([flown.include, flown.sure, flown.fields.depart, flown.fields.arrive], [true, true, "08:00", "12:05"]);
});

test("a heading that says number says of what", async () => {
  const cookie = await signUp("headings@example.com");
  const told = (draft) => draft.rows.map(({ state, fields }) => [fields.date, fields.flight, fields.origin, fields.destination, fields.seat, fields.cabin, state].join(" ")).sort();
  const english = await read(cookie, { file: "Ticket Number,Seat Number,Confirmation Number,Travel Date,Flight Number,From,To,Flight Class,Flight Status,Tail Number\n1602345678901,12A,CX8812,2024-03-02,CX255,HKG,LHR,Business,Flown,B-LRA\n1602345678902,30K,KE7713,2024-03-09,CX254,LHR,HKG,Economy,Cancelled,B-LRB" });
  assert.deepEqual(told(english), ["2024-03-02 CX255 HKG LHR 12A business new", "2024-03-09 CX254 LHR HKG 30K economy cancelled"]);
  const traditional = await read(cookie, { file: "編號,日期,航班編號,出發機場,抵達機場,座位編號,機身編號,訂單編號\n1,2023/5/1,CI100,TPE,NRT,18C,B-18901,AB1234\n2,2023/5/6,CI107,NRT,TPE,21H,B-18902,AB1235" });
  assert.deepEqual(told(traditional), ["2023-05-01 CI100 TPE NRT 18C  new", "2023-05-06 CI107 NRT TPE 21H  new"]);
});

test("between two airports of one city is asked about, never ticked", async () => {
  const cookie = await signUp("circle@example.com");
  const [row] = (await read(cookie, { file: "日期,航班号,出发,到达\n2024-05-01,,PEK,PKX\n2024-05-02,,PEK,SHA" })).rows.filter((item) => item.fields.destination === "PKX");
  assert.deepEqual([row.state, row.include, row.sure], ["new", false, false]);
});

test("a day without its year is asked for, and waits when the rest is saved", async () => {
  const cookie = await signUp("yearless@example.com");
  const draft = await read(cookie, { text: "2023年5月1日 CA1501 北京首都 上海虹桥\n7月3日 CA1831 北京首都 上海虹桥\n7月9日 CA1858 上海虹桥 北京首都" });
  assert.deepEqual(draft.rows.filter((row) => row.candidate.yearless).map((row) => [row.state, row.include, row.problems]), [["problem", false, ["date"]], ["problem", false, ["date"]]]);
  const { data: saved } = await act(draft.id, cookie, "save", draft.rows.map((row) => ({ key: row.key, include: row.include, fields: {}, seen: row.state })));
  assert.deepEqual([saved.added, saved.rest.count], [1, 2]);
  assert.equal((await api(`/api/imports/${draft.id}`, { cookie })).data.rest.id, saved.rest.id);
  // The front page says so.
  const home = await api("/", { cookie });
  assert.equal(home.status, 200);
  assert.match(home.data, /有 2 段航班等你核对/);

  // What was left is an import of its own; a year makes its rows whole.
  const { data: left } = await api(`/api/imports/${saved.rest.id}`, { cookie });
  assert.equal(left.status, "ready");
  const edits = left.rows.map((row) => ({ key: row.key, include: true, fields: { date: `2019-${row.candidate.yearless}` }, seen: row.state }));
  const { data: checked } = await act(left.id, cookie, "check", edits);
  assert.deepEqual(checked.rows.map((row) => [row.state, row.include]), [["new", true], ["new", true]]);
  assert.equal((await act(left.id, cookie, "save", checked.rows.map((row, index) => ({ ...edits[index], key: row.key, fields: { date: `2019-${row.candidate.yearless}` }, seen: row.state })))).data.added, 2);
  assert.equal((await api("/api/export", { cookie })).data.flights.length, 3);
  // The same list again holds nothing to check, so the front page keeps quiet.
  await read(cookie, { text: "2023年5月1日 CA1501 北京首都 上海虹桥" });
  assert.doesNotMatch((await api("/", { cookie })).data, /等你核对/);
});

test("undoing an import takes what it left unfinished with it, and back again", async () => {
  const cookie = await signUp("rest@example.com");
  const draft = await read(cookie, { text: "2023年5月1日 CA1501 北京首都 上海虹桥\n7月3日 CA1831 北京首都 上海虹桥" });
  const { data: saved } = await act(draft.id, cookie, "save", draft.rows.map((row) => ({ key: row.key, include: row.include, fields: {}, seen: row.state })));
  const status = async () => (await api(`/api/imports/${saved.rest.id}`, { cookie })).data.status;
  assert.equal(await status(), "ready");
  await api(`/api/imports/${draft.id}`, { method: "DELETE", cookie });
  assert.equal(await status(), "discarded");
  await act(draft.id, cookie, "return", []);
  assert.equal(await status(), "ready");
});

test("the form takes an airline by name and says when a number means nothing", async () => {
  const cookie = await signUp("form@example.com");
  const { data: routes } = await api(`/api/routes?${new URLSearchParams({ flight: "国航1501", date: "2024-05-01" })}`, { cookie });
  assert.equal(routes.flight, "CA1501");
  const added = await api("/api/flights", { cookie, body: { date: "2024-05-01", flight: "国航1501", origin: "PEK", destination: "SHA" } });
  assert.deepEqual([added.status, added.data.flight, added.data.date], [201, "CA1501", "2024-05-01"]);
  assert.deepEqual((await api("/api/flights", { cookie, body: { date: "2024-05-01", flight: "某某1501", origin: "PEK", destination: "SHA" } })).data, { error: "flight" });
  assert.deepEqual((await api("/api/flights", { cookie, body: { date: "", flight: "CA1501", origin: "PEK", destination: "SHA" } })).data, { error: "date" });
});

test("a short date that could be two days is asked about, one order for the whole list", async () => {
  const cookie = await signUp("orders@example.com");
  const days = (draft) => draft.rows.map((row) => row.fields.date).sort();
  // The year first in two digits, or the day: nothing here says which.
  let draft = await read(cookie, { text: "19/12/25 CA1501 北京首都 上海虹桥" });
  assert.deepEqual([draft.rows[0].fields.date, draft.rows[0].candidate.other, draft.sources[0].open], ["2019-12-25", "2025-12-19", "19/12/25"]);
  // Rising first numbers are not years when the last ones lie closer together.
  draft = await read(cookie, { file: "Date,Flight,From,To\n01/02/18,BA117,LHR,JFK\n05/07/19,BA117,LHR,JFK\n10/03/18,BA117,LHR,JFK\n12/11/17,BA117,LHR,JFK" });
  assert.deepEqual(days(draft), ["2017-11-12", "2018-02-01", "2018-03-10", "2019-07-05"]);
  assert.ok(draft.rows.every((row) => row.candidate.other));
  // One line that can only be read one way settles the others.
  assert.deepEqual(days(await read(cookie, { text: "2018\n7/3 AA100 JFK LHR\n7/15 AA101 LHR JFK" })), ["2018-07-03", "2018-07-15"]);
  assert.deepEqual(days(await read(cookie, { text: "2018年\n25/12 CX251 香港 倫敦\n3/7 CX252 倫敦 香港\n28/7 CX251 香港 倫敦" })), ["2018-07-03", "2018-07-28", "2018-12-25"]);
  draft = await read(cookie, { text: "2018\n7/3 AA100 JFK LHR" });
  assert.deepEqual([draft.rows[0].fields.date, draft.rows[0].candidate.other], ["2018-03-07", "2018-07-03"]);
  draft = await read(cookie, { text: "7/3 AA100 JFK LHR" });
  assert.deepEqual([draft.rows[0].candidate.yearless, draft.rows[0].candidate.yearlessOther, draft.sources[0].open], ["03-07", "07-03", "7/3"]);
  // Two digits of a year long gone.
  assert.deepEqual(days(await read(cookie, { text: "15/8/98 BA117 LHR JFK" })), ["1998-08-15"]);
});

test("what only looks like a flight number is not one, and a line that is not clear is shown", async () => {
  const cookie = await signUp("lookalikes@example.com");
  const list = ["2024-07-01 CA1501 北京首都 上海虹桥", "2024-07-02 CA1502 上海虹桥 北京首都", "2024-07-03 CZ3109 广州 北京首都", "2024-07-04 CZ3110 北京首都 广州", "2024-07-05 MU5101 上海虹桥 北京首都"];
  const with_ = async (...lines) => { const draft = await read(cookie, { text: [...list, ...lines].join("\n") }); return { rows: draft.rows.filter((row) => row.fields.date > "2024-07-05"), left: draft.sources[0].lines ?? [], ground: draft.sources[0].ground ?? [] }; };
  const trains = ["2024-07-06 K1234 广州-长沙", "2024-07-07 G7001 南京-合肥"];
  let { rows, left, ground } = await with_(trains[0]);
  assert.deepEqual([rows.length, left, ground], [0, [], [trains[0]]]);
  ({ rows, ground } = await with_(trains[1]));
  assert.deepEqual([rows.length, ground], [0, [trains[1]]]);
  ({ rows } = await with_("2024-07-06 PEK-SHA CNY 680"));
  assert.deepEqual([rows[0].fields.flight, rows[0].fields.note], ["", "CNY 680"]);
  ({ rows } = await with_("2024-07-06 NKG-CAN B738"));
  assert.deepEqual([rows[0].fields.flight, rows[0].candidate.aircraft], ["", "B738"]);
  // Words of one's own stay with the flight; one never flown is not added.
  ({ rows } = await with_("2024-07-06 CZ3109 广州 北京首都 和妈妈一起"));
  assert.deepEqual([rows[0].include, rows[0].fields.note], [true, "和妈妈一起"]);
  for (const word of ["取消", "cancelled"]) {
    ({ rows } = await with_(`2024-07-06 CZ3109 广州 北京首都 ${word}`));
    assert.deepEqual([rows[0].state, rows[0].include], ["cancelled", false], word);
  }
  // Two flights on one line are two, or, where it does not say enough, left for the reader; never one.
  ({ rows } = await with_("2024-07-07 BA117 LHR JFK 2024-07-20 BA112 JFK LHR"));
  assert.deepEqual(rows.map((row) => [row.fields.date, row.fields.flight, row.fields.origin]).sort(), [["2024-07-07", "BA117", "LHR"], ["2024-07-20", "BA112", "JFK"]]);
  const both = "2024-07-07 2024-07-20 BA117 LHR JFK";
  ({ rows, left } = await with_(both));
  assert.deepEqual([rows.length, left], [0, [both]]);
  // A train in a spreadsheet of trips is left out, and said.
  const sheet = await read(cookie, { file: "日期,航班号,出发,到达\n2024-07-03,CA1501,北京首都,上海虹桥\n2024-07-04,G7001,南京,合肥\n2024-07-05,G5 2678,重庆,贵阳" });
  assert.deepEqual([sheet.rows.map((row) => row.fields.flight).sort(), sheet.sources[0].ground], [["CA1501", "G52678"], ["2024-07-04  G7001  南京  合肥"]]);
});

test("our own spreadsheet comes back as it left, whatever a program did to it", async () => {
  const cookie = await signUp("roundtrip@example.com");
  const notes = ["- 和妈妈", "=1+1", "'-already"];
  for (const [at, date] of ["2019-03-09", "2019-04-05", "2020-01-05"].entries()) assert.equal((await api("/api/flights", { cookie, body: { date, flight: "BA117", origin: "LHR", destination: "JFK", depart: "", arrive: "", seat: "", cabin: "", note: notes[at] } })).status, 201);
  const table = (await api("/api/export?table=zh-Hans", { cookie })).data;
  // Untouched: nothing to do.
  let draft = await read(cookie, { file: table });
  assert.deepEqual(draft.rows.map((row) => row.state), ["duplicate", "duplicate", "duplicate"]);
  // Saved again by a program that writes the month first: the log says which way round.
  const us = table.replace(/(\d{4})-(\d{2})-(\d{2})/g, (_, year, month, day) => `${Number(month)}/${Number(day)}/${year}`);
  draft = await read(cookie, { file: us });
  assert.deepEqual([draft.rows.map((row) => row.state), draft.sources[0].open ?? null], [["duplicate", "duplicate", "duplicate"], null]);
  // A row copied for a new flight is a new flight; the one it was copied from stays.
  const [head, first, ...rest] = table.trimEnd().split("\r\n");
  draft = await read(cookie, { file: [head, first.replace("2019-03-09", "2022-06-01"), first, ...rest].join("\r\n") });
  assert.deepEqual(draft.rows.map((row) => [row.state, row.fields.date]).filter(([state]) => state !== "duplicate"), [["new", "2022-06-01"]]);
  const saved = await api(`/api/imports/${draft.id}`, { cookie, body: { action: "save", edits: draft.rows.map((row) => ({ key: row.key, include: row.include, fields: {}, seen: row.state })) } });
  assert.deepEqual([saved.data.added, saved.data.updated], [1, 0]);
  assert.deepEqual((await api("/api/export", { cookie })).data.flights.map((flight) => flight.date).sort(), ["2019-03-09", "2019-04-05", "2020-01-05", "2022-06-01"]);
});

test("an import put back does not bring what was deleted by hand before", async () => {
  const cookie = await signUp("byhand@example.com");
  const draft = await read(cookie, { text: "2018年7月3日 CA1501 北京首都 上海虹桥\n2018年7月9日 CA1502 上海虹桥 北京首都\n2018年8月9日 CZ3109 广州 北京首都" });
  await api(`/api/imports/${draft.id}`, { cookie, body: { action: "save", edits: draft.rows.map((row) => ({ key: row.key, include: true, fields: {}, seen: row.state })) } });
  const { flights } = (await api("/api/export", { cookie })).data;
  assert.equal((await api(`/api/flights/${flights[0].id}`, { method: "DELETE", cookie })).status, 200);
  assert.equal((await api(`/api/imports/${draft.id}`, { method: "DELETE", cookie })).data.removed, 2);
  const back = await api(`/api/imports/${draft.id}`, { cookie, body: { action: "return" } });
  assert.equal(back.data.added, 2);
});

test("a row without a date is never given one, only asked about", async () => {
  const cookie = await signUp("dayless@example.com");
  const file = "日期,航班号,出发,到达\n2020-02-13,BA1450,LHR,EDI\n,BA1451,EDI,LHR\n2020-03-01,BA117,LHR,JFK";
  const draft = await read(cookie, { file }), row = draft.rows.find((item) => item.fields.flight === "BA1451");
  assert.deepEqual([row.state, row.include, row.fields.date, row.candidate.above], ["problem", false, "", "2020-02-13"]);
  const checked = await api(`/api/imports/${draft.id}`, { cookie, body: { action: "check", edits: [{ key: row.key, include: true, fields: { date: "2020-02-13" }, seen: "problem" }] } });
  assert.deepEqual(checked.data.rows.map((item) => item.state), ["new", "new", "new"]);
});

test("a list as people write it by hand: which way, there and back, several stops, trains left out", async () => {
  const cookie = await signUp("byhandlist@example.com");
  const list = "2018-07-01 CA1501 北京首都 上海虹桥\n2018-07-02 CA1502 上海虹桥 北京首都\n2018-07-03 CZ3109 广州 北京首都";
  const flown = (row) => [row.fields.date, row.fields.flight, row.fields.origin, row.fields.destination];
  const added = async (line) => { const draft = await read(cookie, { text: `${list}\n${line}` }); return { rows: draft.rows.filter((row) => !row.fields.date.startsWith("2018-07-0")).sort((a, b) => (a.fields.date || "9").localeCompare(b.fields.date || "9")), left: draft.sources[0].ground ?? [] }; };
  // The words say which way, whatever way the number flies today.
  for (const line of ["2024-06-02 国航1501 虹桥去首都", "2024-06-02 国航1501 从虹桥飞往首都", "2024-06-02 国航1501 虹桥回首都"]) assert.deepEqual(flown((await added(line)).rows[0]), ["2024-06-02", "CA1501", "SHA", "PEK"], line);
  let { rows } = await added("2023.3.1-3.8 虹桥⇄昆明 MU5801/MU5802");
  assert.deepEqual(rows.map(flown), [["2023-03-01", "MU5801", "SHA", "KMG"], ["2023-03-08", "MU5802", "KMG", "SHA"]]);
  // The day back is asked for where nobody wrote it.
  ({ rows } = await added("2023-01-20 虹桥-三亚 往返"));
  assert.deepEqual(rows.map((row) => [...flown(row), row.candidate.above ?? ""]), [["2023-01-20", "", "SHA", "SYX", ""], ["", "", "SYX", "SHA", "2023-01-20"]]);
  ({ rows } = await added("2023-05-01 浦东 → 关西 → 羽田"));
  assert.deepEqual(rows.map(flown), [["2023-05-01", "", "PVG", "KIX"], ["", "", "KIX", "HND"]]);
  ({ rows } = await added("2023年国庆 10/1 CX369 香港飞浦东"));
  assert.deepEqual([...flown(rows[0]), rows[0].fields.note], ["2023-10-01", "CX369", "HKG", "PVG", "国庆"]);
  // Trains and roads are no flights, however short their number.
  for (const line of ["2024-04-12 G102 上海虹桥-北京南", "2024-04-12 G7 上海-北京", "2024-04-12 T5 北京-南宁", "2024-04-12 高铁 上海-杭州", "2024-04-12 自驾 上海-杭州"]) {
    const read = await added(line);
    assert.deepEqual([read.rows.length, read.left], [0, [line]], line);
  }
  // A list of nothing else is read, and says so without the model.
  const trains = await read(cookie, { text: "2024-04-12 G102 上海虹桥-北京南\n2024-04-15 G7 北京-上海" });
  assert.deepEqual([trains.rows.length, trains.sources[0].error, trains.sources[0].ground?.length], [0, null, 2]);
  // Said of a flight that was flown.
  for (const word of ["差点误机", "没取消"]) assert.deepEqual((await added(`2024-07-06 CZ3109 广州 首都 ${word}`)).rows.map((row) => [row.state, row.include]), [["new", true]], word);
  // One line alone keeps what was added to it.
  const alone = await read(cookie, { text: "2019/7/9 国航1590 虹桥-首都 12A 和妈妈一起" });
  assert.deepEqual([...flown(alone.rows[0]), alone.rows[0].fields.seat, alone.rows[0].fields.note], ["2019-07-09", "CA1590", "SHA", "PEK", "12A", "和妈妈一起"]);
});

test("headings that nearly say what a column is", async () => {
  const cookie = await signUp("nearly@example.com");
  const table = async (head, ...rows) => (await read(cookie, { file: [head, ...rows].join("\n") })).rows.sort((a, b) => a.fields.date.localeCompare(b.fields.date));
  let rows = await table("Date,Flight,From,To,Aircraft Number,Flight Type,Aircraft Type", "2024-01-02,CA1501,PEK,SHA,B-5977,Domestic,A333", "2024-01-03,CA1502,SHA,PEK,B-5978,Domestic,A333");
  assert.deepEqual([rows[0].candidate.registration, rows[0].candidate.aircraft], ["B-5977", "A333"]);
  for (const head of ["Flight Name", "Airline Number", "Flight Reference", "Flight Leg"]) assert.equal((await table(`Date,${head},From,To`, "2024-01-02,CA1501,PEK,SHA", "2024-01-03,CA1502,SHA,PEK"))[0].fields.flight, "CA1501", head);
  rows = await table("Date,Flight From,Flight To,Flight", "2024-01-02,PEK,SHA,CA1501", "2024-01-03,SHA,PEK,CA1502");
  assert.deepEqual(rows.map((row) => [row.fields.flight, row.fields.origin, row.fields.destination, row.sure]), [["CA1501", "PEK", "SHA", true], ["CA1502", "SHA", "PEK", true]]);
  assert.equal((await table("记录编号,日期,航班号,出发,到达", "MF1001,2024-01-02,CA1501,首都,虹桥", "MF1002,2024-01-03,CA1502,虹桥,首都"))[0].fields.flight, "CA1501");
  rows = await table("日期,交通,班次,出发,到达,备注", "2024-01-02,飞机,CA1501,首都,虹桥,差点误机", "2024-01-03,高铁,G2,上海,北京,", "2024-01-04,飞机,CA1502,虹桥,首都,已取消");
  assert.deepEqual(rows.map((row) => [row.fields.flight, row.state, row.include]), [["CA1501", "new", true], ["CA1502", "cancelled", false]]);
  // Outside Chinese the year does not come first, so nothing is asked.
  const draft = await read(cookie, { file: "Date,Flight,From,To\n13/05/19,CA1501,PEK,SHA\n03/06/19,MU5102,SHA,PEK" });
  assert.deepEqual([draft.rows.map((row) => row.fields.date).sort(), draft.sources[0].open ?? null], [["2019-05-13", "2019-06-03"], null]);
});

test("a flight put right in one's own file is recognised, and a changed note is told", async () => {
  const cookie = await signUp("corrected@example.com");
  await api("/api/flights", { cookie, body: { date: "2019-09-02", flight: "BA117", origin: "LHR", destination: "JFK", depart: "", arrive: "", seat: "", cabin: "", note: "和妈妈" } });
  const logged = async () => (await api("/api/export", { cookie })).data.flights.map((flight) => [flight.date, flight.flight, flight.note ?? ""]);
  let draft = await read(cookie, { file: "Date,Flight,From,To,Note\n2019-09-03,BA117,LHR,JFK,和妈妈" }), [row] = draft.rows;
  assert.deepEqual([row.state, row.include, row.near.date], ["duplicate", false, "2019-09-02"]);
  const answer = async (same, include) => { const { data } = await api(`/api/imports/${draft.id}`, { cookie, body: { action: "check", edits: [{ key: row.key, include, fields: {}, seen: row.state, same }] } }); [row] = data.rows; };
  await answer(true, true);
  assert.deepEqual([row.state, row.include, row.changes], ["differ", true, [{ field: "date", from: "2019-09-02", to: "2019-09-03" }]]);
  await answer(false, true);
  assert.deepEqual([row.state, row.include], ["duplicate", true]);
  await answer(true, true);
  await api(`/api/imports/${draft.id}`, { cookie, body: { action: "save", edits: [{ key: row.key, include: true, fields: {}, seen: row.state, same: true }] } });
  assert.deepEqual(await logged(), [["2019-09-03", "BA117", "和妈妈"]]);
  // The same words with other spaces, or fewer of them, change nothing; other words wait for the reader.
  const note = async (words) => { draft = await read(cookie, { file: `Date,Flight,From,To,Note\n2019-09-03,BA117,LHR,JFK,${words}` }); return [draft.rows[0].state, draft.rows[0].include]; };
  assert.deepEqual(await note("和妈妈"), ["duplicate", false]);
  assert.deepEqual(await note("和爸爸"), ["differ", false]);
});

test("two countries are not asked about an airport for flights at home", async () => {
  const cookie = await signUp("osaka@example.com");
  const { rows } = await read(cookie, { text: "2024-07-01 上海飞大阪\n2024-07-20 大阪飞东京" });
  const [abroad, home] = ["2024-07-01", "2024-07-20"].map((day) => rows.find((row) => row.fields.date === day));
  assert.deepEqual([abroad.fields.destination, abroad.among?.destination ?? null], ["KIX", null]);
  assert.ok(home.among.origin.includes("ITM"));
});

test("what was read once and saved from a later reading is no longer waiting", async () => {
  const cookie = await signUp("twice@example.com"), text = "2024-01-02 CA1501 首都-虹桥\n2024-01-05 CA1502 虹桥-首都";
  const waiting = async () => /有 2 段航班等你核对/.test((await api("/", { cookie })).data);
  await read(cookie, { text });
  assert.equal(await waiting(), true);
  const again = await read(cookie, { text });
  await api(`/api/imports/${again.id}`, { cookie, body: { action: "save", edits: again.rows.map((row) => ({ key: row.key, include: true, fields: {}, seen: row.state })) } });
  assert.equal(await waiting(), false);
  const unfinished = (await api("/api/imports", { cookie })).data.imports.map((item) => [item.status, item.left]);
  assert.deepEqual(unfinished.sort(), [["ready", 0], ["saved", 0]]);
});

test("a year with a tie names both, and an estimate says so", async () => {
  const cookie = await signUp("ties@example.com");
  const draft = await read(cookie, { text: "2023-03-02 CA1501 首都-虹桥\n2023-03-05 CA1502 虹桥-首都\n2023-08-02 MU5101 虹桥-首都\n2023-08-06 MU5102 首都-虹桥" });
  await api(`/api/imports/${draft.id}`, { cookie, body: { action: "save", edits: draft.rows.map((row) => ({ key: row.key, include: true, fields: {}, seen: row.state })) } });
  const page = (await api("/places?year=2023", { cookie })).data.replace(/<!-- -->/g, "");
  assert.match(page, /3月、8月最忙，各飞了 2 次/);
  assert.match(page, /坐得最多的是[^，<]+和[^，<]+，各 2 次/);
  assert.match(page, /约 \d+ 小时在空中/);
});

test("an answer can be changed, and the end not answered yet is still asked", async () => {
  const cookie = await signUp("ends@example.com");
  const draft = await read(cookie, { text: "2024-07-01 上海飞东京\n2024-07-09 CA1501 首都-虹桥" }), key = draft.rows.find((row) => row.fields.date === "2024-07-01").key;
  const check = async (fields) => (await api(`/api/imports/${draft.id}`, { cookie, body: { action: "check", edits: draft.rows.map((row) => ({ key: row.key, include: true, fields: row.key === key ? fields : {}, seen: row.state })) } })).data.rows.find((row) => row.key === key);
  let row = await check({ origin: "SHA" });
  assert.deepEqual([row.fields.origin, row.among.origin.includes("PVG"), row.among.destination.includes("HND"), row.settled, row.sure], ["SHA", true, true, false, false]);
  row = await check({ origin: "PVG", destination: "NRT" });
  assert.deepEqual([row.fields.origin, row.fields.destination, row.among.origin.length > 1, row.settled, row.sure], ["PVG", "NRT", true, true, true]);
  row = await check({ origin: "NKG", destination: "NRT" });
  assert.deepEqual([row.fields.origin, row.among.origin, row.settled], ["NKG", undefined, true]);
  // A table of one flight is a table all the same.
  const { rows, sources } = await read(cookie, { text: "Date,Flight,From,To\n2024-08-01,CA1501,PEK,SHA" });
  assert.deepEqual([rows.length, rows[0]?.fields.flight, sources[0].format], [1, "CA1501", "CSV"]);
});

test("a note about something else called off is not the flight's, and our own spreadsheet never removes one", async () => {
  const cookie = await signUp("calledoff@example.com"), ahead = new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10);
  const add = (body) => api("/api/flights", { cookie, body });
  await add({ date: ahead, flight: "CA1501", origin: "PEK", destination: "SHA", depart: "08:30", arrive: "10:40", note: "演唱会取消，改去看展" });
  await add({ date: "2019-03-02", flight: "CZ3109", origin: "CAN", destination: "PEK", cabin: "premium", note: "取消" });
  await add({ date: "2019-04-02", flight: "CZ3110", origin: "PEK", destination: "CAN", cabin: "business", note: "missed sunrise" });
  for (const locale of ["zh-Hans", "zh-Hant", "en"]) {
    const table = (await api(`/api/export?table=${locale}`, { cookie })).data;
    const data = await read(cookie, { file: table, name: "log.csv" });
    assert.deepEqual(data.rows.map((row) => [row.state, row.include]), [["duplicate", false], ["duplicate", false], ["duplicate", false]], locale);
  }
  const words = await read(cookie, { text: [`${ahead} CA1501 北京-上海 酒店取消重订`, "2018-05-01 上海-北京 CA1502 会议被取消了", "2018-05-02 北京-上海 CA1501 取消", "2018-05-03 上海-广州 CZ3524 台风取消", "2018-05-04 广州-上海 CZ3525 老板临时取消", "2018-05-05 上海-厦门 MF8512 missed sunrise", "2018-05-06 厦门-上海 MF8511 missed flight"].join("\n") });
  const told = Object.fromEntries(words.rows.map((row) => [row.fields.date, `${row.state} ${row.include}`]));
  assert.deepEqual(told, { [ahead]: "duplicate false", "2018-05-01": "new true", "2018-05-02": "cancelled false", "2018-05-03": "cancelled false", "2018-05-04": "cancelled false", "2018-05-05": "new true", "2018-05-06": "cancelled false" });
  // Said of the flight itself it is offered, and never ticked for the reader; only a status takes a flight out by itself.
  const off = await read(cookie, { text: `${ahead} CA1501 北京-上海 航班取消\n2018-05-01 上海-北京 CA1502` }), told2 = off.rows.find((row) => row.fields.date === ahead);
  assert.deepEqual([told2.state, told2.include], ["remove", false]);
  for (const note of ["年会 取消", "因年会取消，改去看展", "Marathon, cancelled", "妈妈 没坐", "取消"]) {
    const table = await read(cookie, { file: `日期,航班号,出发,到达,备注\n${ahead},CA1501,PEK,SHA,"${note}"\n2018-05-01,CA1502,SHA,PEK,\n` });
    assert.ok(!table.rows.some((row) => row.state === "remove" && row.include), note);
  }
  const status = await read(cookie, { file: `日期,航班号,出发,到达,状态\n${ahead},CA1501,PEK,SHA,已取消\n2018-05-01,CA1502,SHA,PEK,已出行\n` }), gone = status.rows.find((row) => row.fields.date === ahead);
  assert.deepEqual([gone.state, gone.include], ["remove", true]);
});

test("a line without a day is a flight to ask about, or is shown; none goes missing", async () => {
  const cookie = await signUp("noday-lines@example.com");
  const data = await read(cookie, { text: "2019-05-01 上海-北京 CA1502\n北京-上海\n北京首都国际机场-广州白云国际机场\n当晚飞回上海\n2019-05-09 上海-广州 CZ3524" });
  assert.equal(data.rows.length, 4);
  assert.deepEqual(data.rows.filter((row) => !row.fields.date).map((row) => [row.candidate.above, row.include, `${row.candidate.origin}-${row.candidate.destination}`]), [["2019-05-01", false, "北京-上海"], ["2019-05-01", false, "北京首都国际机场-广州白云国际机场"]]);
  assert.deepEqual(data.sources[0].lines, ["当晚飞回上海"]);
  // Beside lines with only a day and a number it may be anybody's route: it is shown, and they go by their numbers.
  const headed = await read(cookie, { text: "北京-上海\n2019-05-01 CA1501\n2019-06-01 CA1589" });
  assert.deepEqual([headed.rows.length, headed.sources[0].lines], [2, ["北京-上海"]]);
  const sheet = await read(cookie, { file: "日期,航班号,出发,到达\n2019-05-01,CA1502,SHA,PEK\n,,PEK,CAN\n2019-05-08,CZ3525,CAN,SHA\n合计,3,,\n" });
  assert.deepEqual(sheet.rows.map((row) => [row.fields.date, row.fields.origin, row.fields.destination, row.candidate.above ?? ""]), [["2019-05-08", "CAN", "SHA", ""], ["2019-05-01", "SHA", "PEK", ""], ["", "PEK", "CAN", "2019-05-01"]]);
});

test("only the way a trip was made makes it a train's, not how someone got to the airport", async () => {
  const cookie = await signUp("overland@example.com");
  const data = await read(cookie, { text: "2023-10-01 上海飞西宁 青海湖自驾\n2023-12-01 上海-哈尔滨 坐火车去漠河\n2019-05-01 上海-东京 坐大巴去机场\n2019-05-02 迪拜-巴士拉\n2019-05-03 上海-北京 高铁\n2019-05-05 坐高铁 北京-上海\n2019-05-07 LHR-JFK coach\n2019-05-08 London - Edinburgh then train to Inverness\n2019-05-09 London - Paris by train" });
  assert.deepEqual(data.sources[0].ground, ["2019-05-03 上海-北京 高铁", "2019-05-05 坐高铁 北京-上海", "2019-05-09 London - Paris by train"]);
  assert.equal(data.rows.length, 6);
  assert.equal(data.rows.find((row) => row.fields.date === "2019-05-07").fields.cabin, "economy");
  const coach = await read(cookie, { file: "Date,From,To,Class\n2019-05-01,JFK,LAX,Coach\n2019-05-09,LAX,JFK,Bus\n2019-06-09,LAX,SEA,Coach\n" });
  assert.deepEqual([coach.rows.length, coach.sources[0].ground ?? null], [3, null]);
  const rides = await read(cookie, { file: "日期,出发,到达,交通方式,接机\n2019-05-01,上海,北京,高铁,\n2019-05-08,北京,上海,飞机,大巴\n2019-05-09,上海,北京,飞机,开车\n" });
  assert.deepEqual([rides.rows.length, rides.sources[0].ground.length], [2, 1]);
});

test("a route on its own line is never handed to a day beside it by a rule, and prose is no route", async () => {
  const cookie = await signUp("beside@example.com");
  // The number says where each went, unticked, and the routes are listed; which goes with which is for the model or the reader.
  for (const text of [
    "2019-05-01 CA1501\n北京-上海\n2019-05-08 CA1502\n上海-北京",
    "北京-上海\n2019-05-01 CA1501\n2019-05-08 CA1502\n北京-成都\n2019-06-01 CA1405\n2019-06-08 CA1406",
    "北京-上海\n2019-05-01 CA1501\n北京-上海\n2019-05-08 CA1502\n上海-北京",
    "2019-05-01 CA1501\n从上海去杭州玩\n2019-05-08 CA1502\n从北京去天津",
    "Beijing - Shanghai\n2019-05-01 CA1501\nShanghai - Beijing\n2019-05-08 CA1502",
  ]) {
    const { rows, sources } = await read(cookie, { text }), said = text.split("\n");
    assert.deepEqual(sources[0].lines, said.filter((line) => !/\d/.test(line)), text);
    assert.deepEqual(rows.map((row) => [row.fields.date, row.include, row.candidate.origin]).sort(), said.filter((line) => /\d/.test(line)).map((line) => [line.slice(0, 10), false, ""]), text);
  }
  assert.equal((await read(cookie, { text: "北京-上海\n上海-广州\n广州-成都" })).rows?.length ?? 0, 0);
  // A route beside flights that have their own is one more flight, whose day is asked for, however its ends are joined.
  for (const [route, joint] of [["上海-广州", "-"], ["上海/广州", "/"], ["上海➡️广州", "➡️"], ["上海转广州", "-"]]) {
    const more = await read(cookie, { text: `上海${joint}北京\n2019-05-01 上海${joint}北京 CA1502\n2019-05-08 北京${joint}上海 CA1501\n${route}` });
    assert.deepEqual(more.rows.filter((row) => row.state === "problem").map((row) => [row.candidate.destination, row.candidate.above]), [["广州", "2019-05-08"]], route);
    assert.equal(more.rows.length, 3);
  }
  const named = await read(cookie, { text: "2019-05-01 CA1501 北京-上海\n老家-外婆家\n2019-05-08 CA1502 上海-北京" });
  assert.deepEqual([named.rows.length, named.sources[0].lines], [2, ["老家-外婆家"]]);
  const diary = await read(cookie, { text: "2019-05-01 London - Paris BA304\nWent to see the museum\n2019-05-05 Paris - London BA305\n2019-05-09 London - Rome BA550\n2019-05-12 Rome - London BA551" });
  assert.deepEqual([diary.rows.length, diary.sources[0].lines], [4, ["Went to see the museum"]]);
  const names = await read(cookie, { file: "Passenger,Date,Flight,From,To\nSum Wing Kei,2019-05-01,CX251,HKG,LHR\nChan Tai Man,2019-05-01,CX251,HKG,LHR\nSum Wing Kei,2019-05-09,CX252,LHR,HKG\nTotal,,3,,\n" });
  assert.deepEqual([...new Set(names.rows.map((row) => row.fields.date))].sort(), ["2019-05-01", "2019-05-09"]);
});

test("a flight like a logged one only once its day is known is still the same one, and a corrected year lets it in", async () => {
  const cookie = await signUp("later@example.com");
  await api("/api/flights", { cookie, body: { date: "2019-05-02", flight: "MU5101", origin: "SHA", destination: "PEK", seat: "12A" } });
  const draft = await read(cookie, { text: "2019-05-02 SHA-CAN CZ3524\nMU5103 SHA-PEK" }), row = draft.rows.find((one) => one.fields.flight === "MU5103");
  const edits = draft.rows.map((one) => one.key === row.key ? { key: one.key, include: true, same: true, fields: { date: "2019-05-02" }, seen: "duplicate" } : { key: one.key, include: false, fields: {}, seen: one.state });
  const { data: checked } = await act(draft.id, cookie, "check", edits), same = checked.rows.find((one) => one.key === row.key);
  assert.deepEqual([same.state, same.include], ["differ", true]);
  const saved = await act(draft.id, cookie, "save", edits.map((edit) => edit.key === row.key ? { ...edit, seen: "differ" } : edit));
  assert.deepEqual([saved.data.added, saved.data.updated], [0, 1]);
  const year = await read(cookie, { text: "5/2 MU5103 SHA-PEK\n5/9 CA1502 SHA-PEK\n8/20 CA1831 PEK-SHA" }), first = year.rows.find((one) => one.fields.flight === "MU5103").key;
  const inYear = async (value, seen) => (await act(year.id, cookie, "check", year.rows.map((one) => ({ key: one.key, include: seen !== "duplicate" || one.key !== first, fields: { date: `${value}-${one.candidate.yearless}` }, seen: one.key === first ? seen : "new" })))).data.rows.find((one) => one.key === first);
  let one = await inYear(2019, "problem");
  assert.deepEqual([one.state, one.include], ["duplicate", false]);
  one = await inYear(2018, "duplicate");
  assert.deepEqual([one.state, one.include], ["new", true]);
});

test("a flight whose words speak of a train too is still a flight, and a train is not one for speaking of planes", async () => {
  const draft = await read(await signUp("wayhome@example.com"), { text: "2019-05-01 北京-上海 飞机去，高铁回\n2019-05-02 北京-上海 机票500，高铁回来\n2019-05-03 北京-上海 坐飞机 大巴\n2019-05-04 上海-南京 高铁，比飞机舒服\n2019-05-05 上海-南京 机票太贵，坐高铁\n2019-05-06 Paris - Lyon, train" });
  assert.deepEqual(draft.rows.map((row) => row.fields.date).sort(), ["2019-05-01", "2019-05-02", "2019-05-03"]);
  assert.equal(draft.sources[0].ground.length, 3);
});
