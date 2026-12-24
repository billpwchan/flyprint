import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import test, { after, before } from "node:test";
import { startProdServer } from "vinext/server/prod-server";

// Keeping an archive complete and right, against the production server:
// reading files without the model, filling a route from a flight number,
// editing in two places, undoing a deletion, and saying where home was.
// Every file here is written in the test but one, a workbook in the old .xls format.
let origin = "", server, cookie = "";
const outDir = fileURLToPath(new URL("../dist", import.meta.url));
before(async () => {
  process.env.FLYPRINT_DATA_DIR = await mkdtemp(join(tmpdir(), "flyprint-archive-"));
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY_BACKUP;
  const started = await startProdServer({ port: 0, host: "127.0.0.1", outDir, silent: true });
  server = started.server;
  origin = `http://127.0.0.1:${started.port}`;
  cookie = await signUp("archive@example.com");
});
after(() => server?.close());

async function api(path, { method, body, form, as = cookie } = {}) {
  const response = await fetch(`${origin}${path}`, {
    method: method ?? (body || form ? "POST" : "GET"),
    headers: { origin, ...(as ? { cookie: as } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: form ?? (body ? JSON.stringify(body) : undefined),
    redirect: "manual",
  });
  const json = (response.headers.get("content-type") ?? "").includes("json");
  return { status: response.status, data: json ? await response.json() : null, headers: response.headers };
}
async function signUp(email) {
  const { status, data, headers } = await api("/api/auth/signup", { body: { email, password: "a-long-password", name: "Archive" }, as: "" });
  assert.equal(status, 201, JSON.stringify(data));
  return headers.get("set-cookie").split(";")[0];
}
async function read(name, content, as = cookie) {
  const form = new FormData();
  form.append("files", new Blob([content]), name);
  const started = await api("/api/imports", { form, as });
  assert.equal(started.status, 202, JSON.stringify(started.data));
  for (let attempt = 0; attempt < 80; attempt++) {
    const { data } = await api(`/api/imports/${started.data.id}`, { as });
    if (data.status !== "reading") return data;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("import did not finish");
}
const add = async (fields, as = cookie) => {
  const { status, data } = await api("/api/flights", { body: fields, as });
  assert.equal(status, 201, JSON.stringify(data));
  return data;
};
const route = (row) => `${row.fields.origin}-${row.fields.destination}`;
const archiveOf = async (as) => (await api("/api/export", { as })).data;
const db = () => new DatabaseSync(join(process.env.FLYPRINT_DATA_DIR, "waypoint.db"));

test("a flight number says where it goes, and an unknown one says nothing", async () => {
  const known = (await api("/api/routes?flight=cx%20255&date=2024-05-01")).data;
  assert.equal(known.flight, "CX255");
  assert.equal(known.lead, true);
  assert.deepEqual([known.legs[0].origin.code, known.legs[0].destination.code], ["HKG", "LHR"]);
  assert.deepEqual((await api("/api/routes?flight=ZZ9999&date=2024-05-01")).data.legs, []);
  assert.deepEqual((await api("/api/routes?flight=not-a-number&date=x")).data.legs, []);
});

test("airports answer to old codes, new fields and names in Chinese", async () => {
  const first = async (query) => (await api(`/api/airports?q=${encodeURIComponent(query)}`)).data;
  assert.equal((await first("PBI")).resolved, "PBI");
  assert.ok(!(await first("West Palm Beach")).airports.some((match) => match.code === "PBI"), "a renamed airport is offered once");
  assert.equal((await first("LIJ")).resolved, "LIJ");
  assert.equal((await first("丽水")).airports[0].code, "LIJ");
  assert.equal((await first("SXF")).resolved, "SXF");
  assert.equal((await first("法兰克福")).airports[0].code, "FRA");
  assert.deepEqual((await first("XIY")).airports[0].city, ["西安", "西安", "Xi'an"], "the city, not the town the runway is in");
  assert.equal((await first("马尔代夫")).airports[0].code, "MLE");
  for (const [name, code] of [["虹桥机场", "SHA"], ["台北桃园", "TPE"], ["上海浦东T2", "PVG"], ["Tokyo Haneda", "HND"]]) {
    const { airports, resolved } = await first(name);
    assert.deepEqual([airports[0].code, resolved], [code, code], name);
  }
  const names = JSON.stringify((await first("BKK")).airports[0].city);
  assert.doesNotMatch(names, /區/);
});

test("a table in the reader's own columns is read, and what is missing comes from the flight number", async () => {
  const draft = await read("我的航班.csv", ["日期,航班号,出发,到达", "2025-02-11,CX520,,", "2016-05-03,CA981,,", "2024-08-12,MU5102,北京,上海", "2025-10-01,JL026,东京,香港", "2024-08-09,,上海,北京"].join("\n"));
  assert.equal(draft.status, "ready", JSON.stringify(draft.sources));
  const row = (date) => draft.rows.find((item) => item.fields.date === date);
  assert.equal(route(row("2025-02-11")), "HKG-NRT");
  assert.equal(row("2025-02-11").filled, "timetable");
  assert.equal(route(row("2016-05-03")), "PEK-JFK");
  assert.equal(row("2016-05-03").filled, "old", "a route read back past the timetable's years says so");
  assert.equal(route(row("2024-08-12")), "PEK-SHA", "the number settles which of a city's airports");
  assert.equal(row("2024-08-12").filled, undefined, "both cities were written, so nothing was filled in");
  assert.deepEqual(row("2025-10-01").among.origin.toSorted(), ["HND", "NRT"]);
  assert.ok(row("2024-08-09").among.origin.includes("PVG") && row("2024-08-09").among.origin.includes("SHA"), "with no number the airport is asked");
});

test("workbooks of before 2007 are read here, whatever they really are inside", async () => {
  const legs = (draft) => { assert.equal(draft.status, "ready", JSON.stringify(draft.sources)); return draft.rows.map((row) => [row.fields.date, row.fields.flight, route(row), row.fields.depart, row.fields.arrive].join(" ")).toSorted(); };
  const expected = ["2024-03-02 MU5101 SHA-PEK 08:00 10:15", "2024-03-09 MU5122 PEK-SHA 19:00 21:20", "2024-05-01 MU5307 SHA-CAN 09:00 11:30"];
  const book = await readFile(new URL("./fixtures/flights.xls", import.meta.url));
  assert.deepEqual(legs(await read("flights.xls", book)), expected);
  const cell = (type, value) => `<Cell><Data ss:Type="${type}">${value}</Data></Cell>`;
  const line = (date, number, from, to, off, on) => `<Row>${cell("DateTime", `${date}T00:00:00.000`)}${cell("String", number)}${cell("String", from)}${cell("String", to)}${cell("DateTime", `1899-12-31T${off}:00.000`)}${cell("DateTime", `1899-12-31T${on}:00.000`)}</Row>`;
  const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="航班"><Table><Row>${["日期", "航班号", "出发地", "目的地", "起飞时间", "到达时间"].map((name) => cell("String", name)).join("")}</Row>${line("2024-03-02", "MU5101", "上海虹桥", "北京首都", "08:00", "10:15")}${line("2024-03-09", "MU5122", "北京首都", "上海虹桥", "19:00", "21:20")}${line("2024-05-01", "MU5307", "上海虹桥", "广州", "09:00", "11:30")}</Table></Worksheet></Workbook>`;
  assert.deepEqual(legs(await read("export.xls", xml)), expected);
  // Cut short, it says so instead of failing.
  for (const length of [600, 2048, 4000]) { const cut = await read("cut.xls", book.subarray(0, length)); assert.ok(["xls", "empty", "damaged"].includes(cut.sources[0].error), JSON.stringify(cut.sources)); }
});

test("two flights that cannot both be right say so on their owner's pages, and nowhere else", async () => {
  const mine = await signUp("clash@example.com");
  const timed = (date, flight, from, to, depart, arrive) => add({ date, flight, origin: from, destination: to, depart, arrive }, mine);
  await timed("2025-03-03", "MU2408", "TYN", "SHA", "08:30", "10:35");
  await timed("2025-03-03", "MU2404", "TYN", "SHA", "11:15", "13:25");
  await timed("2025-04-01", "MU5101", "SHA", "PEK", "08:00", "10:15");
  await timed("2025-04-01", "CA1301", "PEK", "CAN", "13:00", "16:15");
  await timed("2025-05-01", "CX759", "HKG", "SIN", "09:00", "13:00");
  await timed("2025-05-01", "BA246", "GRU", "LHR", "16:20", "06:45");
  const { data } = await api("/api/app/archive", { as: mine });
  const flights = data.archive.flights, by = (number) => flights.find((flight) => flight.flight === number);
  assert.equal(by("MU2408").clash.kind, "repeat");
  assert.equal(by("MU2408").clash.id, by("MU2404").id);
  assert.equal(by("MU2404").clash.id, by("MU2408").id);
  assert.equal(by("MU5101").clash, undefined, "a connection is no clash");
  assert.equal(by("CX759").clash.kind, "unreachable");
  const page = async (path, as) => (await (await fetch(`${origin}${path}`, { headers: { cookie: as, "accept-language": "zh-CN" } })).text());
  assert.match(await page("/log", mine), /时间对不上/);
  assert.match(await page(`/flights/${by("MU2404").id}`, mine), /同一天还记了 MU2408/);
  const { data: shared } = await api("/api/account/share", { body: { on: true }, as: mine });
  const slug = shared?.share;
  if (slug) assert.doesNotMatch(await page(`/s/${slug}`, ""), /"clash"|clash\\"|时间对不上/);
  else assert.fail(JSON.stringify(shared));
});

test("an airport the file gives as a code is never moved to another of its city's", async () => {
  const draft = await read("codes.csv", ["日期,航班号,出发,到达", "2024-05-06,CA1501,PKX,上海", "2024-05-07,BA5,LGW,Tokyo", "2024-05-05,MU5101,PVG,北京", "2015-05-03,CZ3101,广州,北京", "2013-04-01,MU5137,上海,北京"].join("\n"));
  const row = (date) => draft.rows.find((item) => item.fields.date === date);
  assert.equal(row("2024-05-06").fields.origin, "PKX");
  assert.equal(row("2024-05-07").fields.origin, "LGW");
  assert.equal(row("2024-05-05").fields.origin, "PVG");
  for (const date of ["2024-05-06", "2024-05-07", "2024-05-05"]) assert.equal(row(date).sure, false, `${date} is at odds with the timetable, so the reader checks it`);
  for (const date of ["2015-05-03", "2013-04-01"]) {
    // And only China United flew from Nanyuan, so one airport is left; Shanghai still has two.
    assert.deepEqual([row(date).fields.destination, row(date).sure], ["PEK", date === "2015-05-03"], "Daxing opened in 2019");
    assert.ok(!row(date).among?.destination?.includes("PKX"));
  }
});

test("dates that read two ways are asked about, and ones the file settles are not", async () => {
  const table = (days) => ["Date,Flight,From,To", ...days.map((day, index) => `${day},CX${250 + index},HKG,LHR`)].join("\n");
  const unsure = await read("dates.csv", table(["03/04/2024", "05/06/2024"]));
  assert.ok(unsure.sources[0].open, "the file is flagged");
  assert.ok(unsure.rows.every((row) => row.candidate.other), "every row carries its other reading");
  const sure = await read("dates.csv", table(["03/04/2024", "25/06/2024"]));
  assert.ok(!sure.sources[0].open);
  assert.deepEqual(sure.rows.map((row) => row.fields.date).toSorted(), ["2024-04-03", "2024-06-25"]);
});

test("one flight under two numbers in a file is one flight, or pointed out", async () => {
  const table = (times) => ["Date,Flight,From,To,Departure,Arrival", `2024-03-02,CX255,HKG,LHR,${times}`, `2024-03-02,BA4600,HKG,LHR,${times}`].join("\n");
  const timed = await read("codeshare.csv", table("23:05,05:00"));
  assert.deepEqual(timed.rows.map((row) => row.fields.flight), ["CX255"], "the same times make it one flight");
  const untimed = await read("codeshare.csv", table(","));
  assert.equal(untimed.rows.length, 2);
  assert.ok(untimed.rows.some((row) => row.twin), "without times the reader is asked");
});

// The official border record: Song in the font table, nothing embedded.
function borderRecord(rows) {
  const objects = [], push = (body) => objects.push(body);
  const hex = (text) => [...text].map((char) => char.charCodeAt(0).toString(16).padStart(4, "0")).join("");
  const at = [40, 80, 130, 210, 290, 390, 500];
  const words = [[200, 800, "出入境记录查询结果（电子文件）"], [60, 770, "查询人姓名：张三，公民身份号码：000000000000000000"]];
  ["序号", "出境/入境", "出入境日期", "证件名称", "证件号码", "出入境口岸", "航班号"].forEach((title, index) => words.push([at[index], 740, title]));
  rows.forEach((row, line) => [String(line + 1), ...row].forEach((cell, index) => { if (cell) words.push([at[index], 715 - line * 26, cell]); }));
  const stream = words.map(([x, y, text]) => `BT /F1 9 Tf 1 0 0 1 ${x} ${y} Tm <${hex(text)}> Tj ET`).join("\n");
  push("<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [2 0 R] >>");
  push("<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /FontDescriptor 3 0 R /DW 1000 >>");
  push("<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>");
  push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  push("<< /Type /Page /Parent 6 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 1 0 R >> >> /Contents 4 0 R >>");
  push("<< /Type /Pages /Kids [5 0 R] /Count 1 >>");
  push("<< /Type /Catalog /Pages 6 0 R >>");
  let file = "%PDF-1.4\n";
  const offsets = objects.map((body, index) => { const start = file.length; file += `${index + 1} 0 obj\n${body}\nendobj\n`; return start; });
  const table = file.length;
  file += `xref\n0 8\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 8 /Root 7 0 R >>\nstartxref\n${table}\n%%EOF`;
  return Buffer.from(file, "latin1");
}

test("a border record is read here, without the model, and its names and numbers are not kept", async () => {
  const pdf = borderRecord([
    ["出境", "2024-02-01", "往来港澳通行证", "C00000000", "浦东机场", "CX369"],
    ["入境", "2024-02-06", "往来港澳通行证", "C00000000", "浦东机场", "CX368"],
    ["出境", "2024-05-01", "往来港澳通行证", "C00000000", "罗湖", ""],
  ]);
  const draft = await read("张三出入境.pdf", pdf);
  assert.equal(draft.status, "ready", JSON.stringify(draft.sources));
  assert.deepEqual(draft.rows.map(route).toSorted(), ["HKG-PVG", "PVG-HKG"], "the walk across at Luohu is no flight");
  const kept = db().prepare("SELECT * FROM imports WHERE id = ?").get(draft.id);
  assert.doesNotMatch(JSON.stringify(kept), /张三|C00000000|000000000000000000/);
});

test("no piece of a border record goes to the model, however it was saved", async () => {
  // Without a key, a file handed to the model comes back as model_unavailable.
  const rows = [["1", "出境", "2024-02-01", "往来港澳通行证", "C12345678", "浦东机场", "CX369"], ["2", "入境", "2024-02-06", "往来港澳通行证", "C12345678", "浦东机场", "CX 368"], ["3", "出境", "2024-05-01", "往来港澳通行证", "C12345678", "罗湖", ""]];
  const heading = ["序号", "出境/入境", "出入境日期", "证件名称", "证件号码", "出入境口岸", "航班号"], lines = (gap, list = rows) => list.map((row) => row.join(gap)).join("\n");
  const flipped = rows.map(([number, way, day, ...rest]) => [number, day, way, ...rest]);
  for (const [name, text] of [["rows.txt", lines(" ")], ["tabs.txt", lines("\t")], ["unnumbered.txt", lines(" ", rows.map((row) => row.slice(1)))], ["oneline.txt", lines(" ").replaceAll("\n", " ")], ["day-first.txt", lines(" ", flipped)], ["张三.csv", lines(",", [heading, ...rows])], ["bare.csv", lines(",")]]) {
    const draft = await read(name, text);
    assert.equal(draft.sources[0].format, "border", `${name}: ${JSON.stringify(draft.sources)}`);
    assert.deepEqual(draft.rows.map((row) => `${row.fields.flight} ${route(row)}`).toSorted(), ["CX368 HKG-PVG", "CX369 PVG-HKG"], name);
    assert.doesNotMatch(JSON.stringify(db().prepare("SELECT * FROM imports WHERE id = ?").get(draft.id)), /张三|C12345678/, name);
  }
  // Other orders, other headings, and shapes nobody has thought of: read here or not at all.
  const reversed = [["姓名", "证件号码", "出入境日期", "口岸", "出境/入境", "航班号"], ["张三", "C12345678", "2024-02-01", "浦东机场", "出境", "CX369"], ["张三", "C12345678", "2024-02-06", "浦东机场", "入境", "CX368"]];
  const plain = [["姓名", "证件号", "方向", "日期", "口岸", "航班"], ["张三", "E12345678", "出境", "45323", "浦东", "CX369"], ["张三", "E12345678", "入境", "45328", "浦东", "CX368"]];
  for (const [name, text] of [
    ["张三-a.csv", lines(",", reversed)], ["张三-b.csv", lines(",", plain)],
    ["bare-port.txt", "1 出境 2024-02-01 C12345678 浦东 CX369\n2 入境 2024-02-06 C12345678 浦东 CX368"],
    ["packed-day.txt", "出境 20240201 护照 E12345678 浦东机场 CX369\n入境 20240206 护照 E12345678 浦东机场 CX368"],
    ["timed.txt", "2024-02-01 10:20:33 出境 护照 E12345678 浦东机场 CX369\n2024-02-06 21:02:10 入境 护照 E12345678 浦东机场 CX368"],
    ["port-first.txt", "2024-02-01 浦东机场 出境 CX369 护照 E12345678 张三\n2024-02-06 浦东机场 入境 CX368 护照 E12345678 张三"],
    ["name-first.txt", "张三 出境 2024-02-01 护照 E12345678 浦东机场 CX369\n张三 入境 2024-02-06 护照 E12345678 浦东机场 CX368"],
    ["name-last.txt", "出境 2024-02-01 护照 E12345678 浦东机场 CX369 张三\n入境 2024-02-06 护照 E12345678 浦东机场 CX368 张三"],
    ["cells.txt", lines("\n")], ["traditional.txt", "出境 2024-02-01 護照 E12345678 浦東機場 CX369\n入境 2024-02-06 護照 E12345678 浦東機場 CX368"],
  ]) {
    const draft = await read(name, text);
    assert.equal(draft.sources[0].format, "border", `${name}: ${JSON.stringify(draft.sources)}`);
    assert.deepEqual(draft.rows.map((row) => `${row.fields.flight} ${route(row)} ${row.fields.date}`).toSorted(), ["CX368 HKG-PVG 2024-02-06", "CX369 PVG-HKG 2024-02-01"], name);
    assert.doesNotMatch(JSON.stringify(db().prepare("SELECT * FROM imports WHERE id = ?").get(draft.id)), /张三|[CE]12345678/, name);
  }
  const garbled = await read("张三.txt", "张三 往返 出境 去年二月 E12345678 上海");
  assert.equal(garbled.sources[0].error, "border_empty");
  assert.equal(garbled.sources[0].name, "出入境记录.txt");
  // Whatever cannot be read stops here, with nothing that says whose it is.
  for (const text of [
    "出入境记录查询结果\n姓名 张三 证件号码 H1234567800\n出境 二零二四年二月 浦东", "姓名 张三 护照 E 1234 5678 出境 上个月", "台胞证 12345678 出境 浦东 二月初",
    "姓名,护照号,出境日期,入境日期,口岸\n张三,E12345678,2024-02-01,2024-02-06,浦东机场", `${"出境\n入境\n".repeat(60)}${"E12345678\n".repeat(120)}`,
  ]) {
    const draft = await read("张三.txt", text);
    assert.ok(["border_empty", "border_ground"].includes(draft.sources[0].error), `${text.slice(0, 40)}: ${JSON.stringify(draft.sources)}`);
    assert.doesNotMatch(JSON.stringify(db().prepare("SELECT * FROM imports WHERE id = ?").get(draft.id)).replace(/"\w+_at":\d+/g, ""), /张三|1234/);
  }
  const both = await read("张三.csv", ["姓名,证件号码,出入境日期,口岸,前往地,出境/入境,航班号", "张三,C12345678,2024-02-01,浦东机场,香港,出境,CX369", "张三,C12345678,2024-02-06,浦东机场,香港,入境,CX368"].join("\n"));
  assert.deepEqual(both.rows.map((row) => `${row.fields.flight} ${route(row)}`).toSorted(), ["CX368 HKG-PVG", "CX369 PVG-HKG"]);
  assert.doesNotMatch(JSON.stringify(db().prepare("SELECT * FROM imports WHERE id = ?").get(both.id)), /张三|C12345678/);
  for (const [name, content, error] of [["张三出入境记录.pdf", "%PDF-1.4\nbroken", "pdf_closed"], ["张三.json", JSON.stringify([{ date: "2024-02-01", origin: "PVG", destination: "HKG", 方向: "出境", 护照: "E12345678" }]), null], ["张三.txt", "张三 护照 Ｅ１２３４５６７８ 出境 二月 浦东机场", "border_empty"]]) {
    const draft = await read(name, content);
    assert.equal(draft.sources[0].error, error, name);
    assert.doesNotMatch(JSON.stringify(db().prepare("SELECT * FROM imports WHERE id = ?").get(draft.id)), /张三|E12345678/, name);
  }
  const torn = await read("torn.csv", lines(",", [heading, rows[0], ["2", "入境", "2024-02-", "往来港澳通行证", "C12345678", "浦东机场", "CX368"]]));
  assert.equal(torn.sources[0].unread, 1, "a crossing whose date is torn off is counted, not dropped");
  const headed = await read("head.txt", "出入境记录查询结果\n姓名：张三 公民身份号码：000000000000000000");
  assert.equal(headed.sources[0].error, "border_empty");
  const json = await read("record.json", JSON.stringify({ 出入境记录: [{ 证件号码: "C12345678" }] }));
  assert.equal(json.sources[0].error, "border_empty");
  const closed = await read("closed.pdf", "%PDF-1.4\nnot really a PDF");
  assert.equal(closed.sources[0].error, "pdf_closed");
});

test("a flight log that mentions 出境 is still a flight log", async () => {
  const typed = await read("log.csv", ["日期,类型,出发,到达,航班号", "2024-02-01,出境,浦东机场,香港机场,CX369", "2024-03-01,国内,虹桥机场,首都机场,MU5101", "2024-03-02,国内,首都机场,虹桥机场,MU5102"].join("\n"));
  assert.deepEqual(typed.rows.map((row) => `${row.fields.flight} ${route(row)}`).toSorted(), ["CX369 PVG-HKG", "MU5101 SHA-PEK", "MU5102 PEK-SHA"]);
  const all = await read("abroad.csv", ["日期,类型,出发,到达,航班号", "2024-02-01,出境,浦东机场,香港机场,CX369", "2024-02-06,入境,香港机场,浦东机场,CX368"].join("\n"));
  assert.deepEqual(all.rows.map((row) => `${row.fields.flight} ${route(row)}`).toSorted(), ["CX368 HKG-PVG", "CX369 PVG-HKG"]);
  const noted = await read("noted.csv", ["日期,航班号,出发,到达,备注", "2024-02-01,CX369,PVG,HKG,2024年3月1日入境后从虹桥机场转机", "2024-03-01,MU5101,SHA,PEK,出入境记录 证件号已核"].join("\n"));
  assert.deepEqual(noted.rows.map((row) => `${row.fields.flight} ${route(row)}`).toSorted(), ["CX369 PVG-HKG", "MU5101 SHA-PEK"]);
  const english = await read("english.csv", ["Date,Type,From,To,Flight,Dep,Arr,Seat,Cabin", "2024-05-01,出境,Beijing,New York,CA981,13:00,14:30,12A,economy", "2024-05-10,入境,New York,Beijing,CA982,16:50,18:20,14C,economy"].join("\n"));
  assert.deepEqual(english.rows.map(({ fields }) => [fields.date, fields.flight, fields.depart, fields.seat]).toSorted(), [["2024-05-01", "CA981", "13:00", "12A"], ["2024-05-10", "CA982", "16:50", "14C"]]);
  const routed = await read("routed.csv", ["日期,类型,航线,航班号", "2024-02-01,出境,PVG-NRT,NH920", "2024-02-06,入境,NRT-PVG,NH919"].join("\n"));
  assert.deepEqual(routed.rows.map(route).toSorted(), ["NRT-PVG", "PVG-NRT"]);
  const personal = await read("personal.csv", ["日期,航班號,出發,到達,類型,護照號", "2024-05-01,CX520,HKG,NRT,出境,K12345678", "2024-05-10,CX521,NRT,HKG,入境,K12345678"].join("\n"));
  assert.deepEqual(personal.rows.map((row) => `${row.fields.date} ${row.fields.flight} ${route(row)}`).toSorted(), ["2024-05-01 CX520 HKG-NRT", "2024-05-10 CX521 NRT-HKG"]);
  // An itinerary in words is the model's to read; without a key, that is what it says.
  for (const text of ["2024年5月1日出境，请于首都机场T3集合，CA981 北京飞往纽约", "CA981 2024-05-01 出境航班 北京首都机场 起飞 13:00，请携带护照", "CA981 北京 纽约 2024-05-01，国际出发（出境）请携带有效证件，提前3小时到达。客服 4008986999", "乘机人 ZHANG/SAN 护照 E12345678\nCA981 北京首都T3 - 纽约JFK 2024-05-01 13:00"]) {
    const draft = await read("itinerary.txt", text);
    assert.equal(draft.sources[0].error, "model_unavailable", `${text}: ${JSON.stringify(draft.sources)}`);
  }
  // One whose flight stands on a line of its own needs no model.
  const alone = await read("itinerary.txt", "请自备出入境记录和证件号码。\nCA981 2024-05-01 北京 纽约");
  assert.deepEqual(alone.rows.map((row) => `${row.fields.date} ${row.fields.flight} ${route(row)}`), ["2024-05-01 CA981 PEK-JFK"]);
  const line = await read("itinerary.txt", "2024-02-01 出境 NH920 上海-东京");
  assert.deepEqual(line.rows.map((row) => [row.fields.date, row.fields.flight, row.fields.note]), [["2024-02-01", "NH920", ""]]);
});

test("a city with two airports counts once, and is found by every name it goes by", async () => {
  const first = async (text) => (await api(`/api/airports?q=${encodeURIComponent(text)}`)).data.airports[0]?.code;
  for (const [text, code] of [["Dubai", "DXB"], ["Mexico City", "MEX"], ["Newcastle", "NCL"], ["Denpasar", "DPS"], ["Jinghong", "JHG"], ["景洪", "JHG"], ["舊金山", "SFO"], ["溫哥華", "YVR"], ["峇里島", "DPS"], ["夏威夷", "HNL"], ["Edremit", "EDO"], ["Dallas", "DFW"], ["Charleston", "CHS"], ["休斯顿", "IAH"], ["Tromsø", "TOS"], ["乌兰巴托", "UBN"], ["Mauritius", "MRU"]]) assert.equal(await first(text), code, text);
  const as = await signUp("moved-airport@example.com");
  for (const [date, from, to] of [["2024-03-01", "HKG", "PNH"], ["2024-03-08", "PNH", "HKG"], ["2025-11-01", "HKG", "KTI"], ["2025-11-08", "KTI", "HKG"]]) await add({ date, origin: from, destination: to }, as);
  const own = await (await fetch(`${origin}/places`, { headers: { cookie: as, "accept-language": "zh-CN" } })).text();
  assert.equal(own.match(/<strong>金边<\/strong>/g)?.length, 1);
  assert.match(own, /到访 2 次/);
});

test("the app counts the same airports as one city as the web does", async () => {
  const table = async (file, from, to, entry) => {
    const text = await readFile(new URL(file, import.meta.url), "utf8"), start = text.indexOf(from);
    return Object.fromEntries([...text.slice(start, text.indexOf(to, start)).matchAll(entry)].map((found) => [found[1], found[2]]).filter(([code, metro]) => code !== metro).sort());
  };
  const web = await table("../app/lib/places.ts", "const metros", "export const metroOf", /\b([A-Z]{3}): "([A-Z]{3})"/g);
  assert.ok(Object.keys(web).length > 100);
  assert.deepEqual(await table("../ios/Flyprint/Globe/Geo.swift", "let metros", "func metroOf", /"([A-Z]{3})": "([A-Z]{3})"/g), web);
});

test("a city's page lists every flight that left or landed there, and never turns one round", async () => {
  const as = await signUp("one-way@example.com");
  for (const [date, flight, from, to] of [["2018-10-02", "CA1405", "PEK", "CKG"], ["2018-10-06", "CA1430", "CKG", "PEK"], ["2019-01-18", "CA4110", "PEK", "CKG"], ["2019-01-25", "3U8888", "CKG", "WUH"], ["2020-08-01", "CA1407", "PEK", "CKG"], ["2020-08-04", "CA1408", "CKG", "PEK"]]) await add({ date, flight, origin: from, destination: to }, as);
  const page = async (metro) => (await (await fetch(`${origin}/places/${metro}`, { headers: { cookie: as, "accept-language": "zh-CN" } })).text()).replace(/<script[\s\S]*?<\/script>|<!-- -->/g, "");
  const wuhan = await page("WUH"), chongqing = await page("CKG");
  assert.match(wuhan, /aria-label="飞去 0"/);
  assert.match(wuhan, /aria-label="飞来 1"/);
  assert.match(wuhan, /3U8888/);
  assert.match(wuhan, /北京 → 重庆 → 武汉/);
  assert.match(chongqing, /3U8888/);
  assert.match(chongqing, /出发 <span>3/);
  assert.match(chongqing, /第一次是 2018年10月2日，最近一次是 2020年8月1日/);
});

test("an edit changes only what was changed, and a clash is refused rather than lost", async () => {
  const flight = await add({ date: "2023-03-10", flight: "CX255", origin: "HKG", destination: "LHR", depart: "23:05", arrive: "05:00" });
  const was = { date: "2023-03-10", flight: "CX255", origin: "HKG", destination: "LHR", depart: "23:05", arrive: "05:00", seat: "", cabin: "", aircraft: "", registration: "" };
  const patch = (fields) => api(`/api/flights/${flight.id}`, { method: "PATCH", body: { ...was, ...fields, was } });
  assert.equal((await patch({ seat: "31A" })).status, 200);
  // A second device that never saw the seat: its change is kept beside the first.
  assert.equal((await patch({ cabin: "economy" })).status, 200);
  const saved = (await archiveOf(cookie)).flights.find((item) => item.id === flight.id);
  assert.deepEqual([saved.seat, saved.cabin, saved.depart, saved.arrive, saved.timeSource], ["31A", "economy", "23:05", "05:00", "recorded"]);
  // The same field changed in both places.
  const clash = await patch({ seat: "12K" });
  assert.equal(clash.status, 409);
  assert.equal(clash.data.error, "conflict");
  assert.equal((await archiveOf(cookie)).flights.find((item) => item.id === flight.id).seat, "31A");
});

test("a deleted flight can be put back as it was, by its owner", async () => {
  const flight = await add({ date: "2023-07-01", flight: "CX520", origin: "HKG", destination: "NRT", seat: "40A" });
  const find = async () => (await archiveOf(cookie)).flights.find((item) => item.id === flight.id);
  const before = await find();
  assert.equal((await api(`/api/flights/${flight.id}`, { method: "DELETE" })).status, 200);
  assert.equal(await find(), undefined);
  const other = await signUp("other@example.com");
  assert.equal((await api(`/api/flights/${flight.id}`, { method: "POST", as: other })).status, 404);
  assert.equal((await api(`/api/flights/${flight.id}`, { method: "POST" })).status, 200);
  assert.deepEqual(await find(), before);
  assert.equal((await api(`/api/flights/${flight.id}`, { method: "POST" })).status, 404, "once");
  // Logged again meanwhile: putting the old one back would make two.
  await api(`/api/flights/${flight.id}`, { method: "DELETE" });
  await add({ date: "2023-07-01", flight: "CX520", origin: "HKG", destination: "NRT" });
  assert.deepEqual((await api(`/api/flights/${flight.id}`, { method: "POST" })).data, { error: "duplicate" });
});

test("homes the reader states redraw the trips, and can be taken back", async () => {
  const as = await signUp("homes@example.com");
  for (const [date, origin, destination, depart, arrive] of [["2024-02-01", "HKG", "LHR", "23:05", "05:00"], ["2024-02-10", "LHR", "HKG", "12:20", "09:15"], ["2024-06-01", "HKG", "NRT", "10:30", "15:55"], ["2024-06-08", "HND", "HKG", "10:05", "13:55"]]) await add({ date, origin, destination, depart, arrive }, as);
  const session = await fetch(`${origin}/api/auth/login`, { method: "POST", headers: { "x-flyprint-client": "ios", "content-type": "application/json" }, body: JSON.stringify({ email: "homes@example.com", password: "a-long-password" }) }).then((response) => response.json());
  const trips = async () => {
    const response = await fetch(`${origin}/api/app/archive`, { headers: { "x-flyprint-client": "ios", authorization: `Bearer ${session.token}` } });
    const { archive, trips: list, homes } = await response.json();
    assert.ok(archive);
    return { list: list.map((trip) => `${trip.kind} ${trip.start}..${trip.end}`).toSorted(), homes: homes.map((home) => home.code) };
  };
  assert.deepEqual((await trips()).homes, ["HKG"]);
  const put = (homes) => api("/api/account/homes", { method: "PUT", body: { homes }, as });
  assert.equal((await put([{ code: "XXX", from: "" }])).status, 400);
  assert.equal((await put([{ code: "LHR", from: "" }, { code: "HKG", from: "2024-05-01" }])).status, 200);
  const told = await trips();
  assert.deepEqual(told.homes, ["LHR", "HKG"]);
  // They were in Hong Kong from February, so that landing was the move and Tokyo a trip from there.
  assert.ok(told.list.includes("move 2024-02-10..2024-02-11"), JSON.stringify(told.list));
  assert.ok(told.list.includes("round 2024-06-01..2024-06-08"), JSON.stringify(told.list));
  assert.equal((await put(null)).status, 200);
  assert.deepEqual((await trips()).homes, ["HKG"]);
});

test("a public page never says where its owner lives, stated or worked out", async () => {
  const as = await signUp("quiet@example.com");
  for (const [date, from, to] of [["2024-03-01", "HKG", "NRT"], ["2024-03-08", "NRT", "HKG"], ["2024-05-01", "HKG", "LHR"], ["2024-05-20", "LHR", "HKG"]]) await add({ date, origin: from, destination: to }, as);
  assert.equal((await api("/api/account/homes", { method: "PUT", body: { homes: [{ code: "HKG", from: "" }] }, as })).status, 200);
  const page = async (path, reader) => (await fetch(`${origin}${path}`, { headers: { cookie: reader, "accept-language": "zh-CN" } })).text();
  assert.match(await page("/places", as), /常住/, "their own page says so");
  const slug = (await api("/api/account/share", { body: { on: true }, as })).data.share;
  const visitor = async (path, headers = {}) => (await fetch(`${origin}${path}`, { headers: { "accept-language": "zh-CN", ...headers } })).text();
  const shared = await visitor(`/s/${slug}`);
  assert.match(shared, /<strong>东京<\/strong><small>2 班/, "every city by its flights, so none stands out as home");
  // The data under the page, too: a home on no flight must not be in it at all.
  assert.equal((await api("/api/account/homes", { method: "PUT", body: { homes: [{ code: "MAN", from: "" }, { code: "BHX", from: "2024-04-15" }] }, as })).status, 200);
  assert.match(await page("/places", as), /MAN/, "their own page has it");
  for (const sent of [shared, await visitor(`/s/${slug}`), await visitor(`/s/${slug}?year=2024`), await visitor(`/s/${slug}`, { RSC: "1" })]) {
    assert.match(sent, /NRT/);
    const told = sent.match(/.{0,60}(?:常住|住过|起飞或降落过的都算|homes\\*"|homeAfter|\bMAN\b|\bBHX\b).{0,60}/)?.[0];
    assert.equal(told, undefined);
  }
});

test("a home stated after the last flight is kept and shown", async () => {
  const as = await signUp("moved@example.com");
  for (const [date, from, to] of [["2024-03-01", "HKG", "NRT"], ["2024-03-08", "NRT", "HKG"]]) await add({ date, origin: from, destination: to }, as);
  const homes = [{ code: "HKG", from: "" }, { code: "LHR", from: "2025-09-01" }];
  assert.equal((await api("/api/account/homes", { method: "PUT", body: { homes }, as })).status, 200);
  const { archive, homes: shown } = (await api("/api/app/archive", { as })).data;
  assert.deepEqual(archive.homes, homes);
  assert.deepEqual(shown.map(({ code, from, to }) => [code, from, to]), [["HKG", "2024-03-01", "2025-09-01"], ["LHR", "2025-09-01", null]]);
  // Two cities near each other are still two homes, and saving twice changes nothing.
  const close = [{ code: "HKG", from: "" }, { code: "SZX", from: "2018-01-01" }];
  for (let time = 0; time < 2; time++) {
    assert.equal((await api("/api/account/homes", { method: "PUT", body: { homes: close }, as })).status, 200);
    assert.deepEqual((await api("/api/app/archive", { as })).data.archive.homes, close);
  }
  // Back to a city lived in before, with no flight to show for the years between.
  const thrice = [{ code: "HKG", from: "" }, { code: "CDG", from: "2025-01-01" }, { code: "HKG", from: "2025-06-01" }];
  assert.equal((await api("/api/account/homes", { method: "PUT", body: { homes: thrice }, as })).status, 200);
  assert.deepEqual((await api("/api/app/archive", { as })).data.homes.map(({ code, to }) => [code, to]), [["HKG", "2025-01-01"], ["CDG", "2025-06-01"], ["HKG", null]]);
  assert.equal((await api("/api/account/homes", { method: "PUT", body: { homes }, as })).status, 200);
  const own = await (await fetch(`${origin}/places`, { headers: { cookie: as, "accept-language": "zh-CN" } })).text();
  assert.match(own, /伦敦/);
});

test("a sign-up the server could not save says so, not that the address is taken", async () => {
  const file = db();
  file.exec("CREATE TRIGGER fault BEFORE INSERT ON users WHEN NEW.email = 'fault@example.com' BEGIN SELECT RAISE(ABORT, 'disk'); END");
  const refused = await api("/api/auth/signup", { body: { email: "fault@example.com", password: "a-long-password", name: "F" }, as: "" });
  file.exec("DROP TRIGGER fault");
  file.close();
  assert.equal(refused.status, 500);
  assert.equal(refused.data.error, "server");
});

test("the health check answers without a session and says nothing about anyone", async () => {
  // While nothing can be written it says so every time, not only the first.
  const blocked = db();
  blocked.exec("CREATE TRIGGER full BEFORE INSERT ON facts BEGIN SELECT RAISE(ABORT, 'full'); END");
  for (let time = 0; time < 2; time++) assert.deepEqual((await api("/api/health", { as: "" })).data.failing.filter((what) => what === "database"), ["database"]);
  blocked.exec("DROP TRIGGER full");
  blocked.close();
  const { status, data } = await api("/api/health", { as: "" });
  assert.equal(status, data.ok ? 200 : 503);
  assert.deepEqual(Object.keys(data).toSorted(), ["failing", "ok"]);
});

test("flights already logged follow a corrected airport table once", async () => {
  const folder = await mkdtemp(join(tmpdir(), "flyprint-derive-"));
  const source = db();
  source.exec(`VACUUM INTO '${join(folder, "waypoint.db")}'`);
  source.close();
  const copy = new DatabaseSync(join(folder, "waypoint.db"));
  const right = copy.prepare("SELECT id, km, duration_minutes, time_source FROM flights WHERE origin = 'HKG' AND destination = 'NRT' AND time_source = 'estimated'").get();
  copy.prepare("UPDATE flights SET km = 1, duration_minutes = 1 WHERE id = ?").run(right.id);
  copy.prepare("DELETE FROM facts WHERE key = 'airports'").run();
  copy.close();
  // A fresh process, as a release is.
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import { startProdServer } from "vinext/server/prod-server";
    const { port, server } = await startProdServer({ port: 0, host: "127.0.0.1", outDir: ${JSON.stringify(outDir)}, silent: true });
    await fetch("http://127.0.0.1:" + port + "/log");
    server.close(); process.exit(0);
  `], { env: { ...process.env, FLYPRINT_DATA_DIR: folder }, cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "ignore" });
  const again = new DatabaseSync(join(folder, "waypoint.db"));
  const now = again.prepare("SELECT km, duration_minutes FROM flights WHERE id = ?").get(right.id);
  again.close();
  assert.deepEqual([now.km, now.duration_minutes], [right.km, right.duration_minutes]);
});
