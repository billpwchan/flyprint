import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, mock, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { startProdServer } from "vinext/server/prod-server";

// The files people import: kept until deleted, read again when a read failed, opened
// only by those who may, and gone when they should be. The model is a stand-in
// that can be taken down; letters are caught on their way out.
let origin = "", server, model, down = false, found = true;
const letters = [];
const dir = mkdtempSync(join(tmpdir(), "flyprint-originals-"));
const FLIGHT = { date: "2025-03-12", flight: "BA432", airline: "BA", origin: "LHR", originName: "", destination: "AMS", destinationName: "", depart: "10:30", arrive: "12:50", arrivalDate: "", seat: "14A", cabin: "", aircraft: "", registration: "", passenger: "", status: "flown", sure: true };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
const { fetch: outside } = globalThis;

before(async () => {
  mock.timers.enable({ apis: ["setInterval"] });
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("https://api.resend.com/")) return outside(url, init);
    letters.push(JSON.parse(init.body));
    return new Response("{}");
  };
  model = createServer((request, response) => {
    request.resume().on("end", () => {
      if (down) { response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "model: not found" } })); return; }
      response.writeHead(200, { "content-type": "text/event-stream" });
      const send = (event) => response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      send({ type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "stand-in", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      send({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
      send({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: JSON.stringify({ flights: found ? [FLIGHT] : [] }) } });
      send({ type: "content_block_stop", index: 0 });
      send({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } });
      send({ type: "message_stop" });
      response.end();
    });
  });
  await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
  Object.assign(process.env, { FLYPRINT_DATA_DIR: dir, ANTHROPIC_BASE_URL: `http://127.0.0.1:${model.address().port}`, ANTHROPIC_API_KEY: "first", RESEND_API_KEY: "stand-in", MAIL_FROM: "Flyprint <no-reply@example.com>", FLYPRINT_ORIGIN: "https://flyprint.example", FLYPRINT_ADMIN: "owner@example.com" });
  delete process.env.ANTHROPIC_API_KEY_BACKUP;
  const started = await startProdServer({ port: 0, host: "127.0.0.1", outDir: fileURLToPath(new URL("../dist", import.meta.url)), silent: true });
  server = started.server;
  origin = `http://127.0.0.1:${started.port}`;
});
after(() => { server?.close(); model?.close(); globalThis.fetch = outside; mock.timers.reset(); for (const name of ["RESEND_API_KEY", "MAIL_FROM", "FLYPRINT_ORIGIN", "FLYPRINT_ADMIN"]) delete process.env[name]; });

const rows = (sql, ...values) => { const db = new DatabaseSync(join(dir, "waypoint.db")); try { return db.prepare(sql).all(...values).map((row) => ({ ...row })); } finally { db.close(); } };
const files = () => { try { return readdirSync(join(dir, "originals")); } catch { return []; } };
async function api(path, { method, body, form, cookie = "", locale = "en", from = "" } = {}) {
  const response = await fetch(`${origin}${path}`, { method: method ?? (body || form ? "POST" : "GET"), redirect: "manual", headers: { origin, cookie, "accept-language": locale, ...(from ? { "x-forwarded-for": from } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: form ?? (body ? JSON.stringify(body) : undefined) });
  const json = (response.headers.get("content-type") ?? "").includes("json");
  return { response, status: response.status, data: json ? await response.json() : null };
}
// Each from an address of its own: sign-ups are few an hour for one.
let people = 0;
const signUp = async (email, cookie = "") => { const made = await api("/api/auth/signup", { from: `198.51.100.${++people}`, body: { email, password: "a-long-password", name: email.split("@")[0] }, cookie }); assert.equal(made.status, 201, JSON.stringify(made.data)); return made.response.headers.get("set-cookie").split(";")[0]; };
const settled = async (id, cookie) => { for (let attempt = 0; attempt < 80; attempt++) { const { data } = await api(`/api/imports/${id}`, { cookie }); if (data.status !== "reading") return data; await new Promise((resolve) => setTimeout(resolve, 60)); } throw new Error("still reading"); };
async function upload(list, cookie) {
  const form = new FormData();
  for (const [name, content] of list) form.append("files", new Blob([content]), name);
  const started = await api("/api/imports", { form, cookie });
  assert.equal(started.status, 202, JSON.stringify(started.data));
  const session = cookie || started.response.headers.get("set-cookie").split(";")[0];
  return { session, ...(await settled(started.data.id, session)) };
}
const CSV = "日期,航班号,出发,到达,起飞,到达时间\n2024-03-02,MU5101,SHA,PEK,08:00,10:15";

test("what failed is read again from the file that was kept, and what was found stays", async () => {
  const mine = await signUp("again@example.com"), other = await signUp("nosy@example.com");
  down = true;
  const draft = await upload([["log.csv", CSV], ["shot.png", PNG]], mine);
  assert.deepEqual([draft.status, draft.rows.length, draft.sources.map((source) => source.error)], ["ready", 1, [null, "model_failed"]]);
  assert.deepEqual(draft.originals, [{ position: 0, name: "log.csv", size: Buffer.byteLength(CSV) }, { position: 1, name: "shot.png", size: PNG.length }]);
  assert.equal(statSync(join(dir, "originals", files()[0])).mode & 0o777, 0o600);
  // Back to its owner as it came, and to nobody else.
  const file = await api(`/api/imports/${draft.id}/files/1`, { cookie: mine });
  assert.deepEqual(Buffer.from(await file.response.arrayBuffer()), PNG);
  assert.equal(file.response.headers.get("content-type"), "image/png");
  assert.match(file.response.headers.get("content-security-policy"), /sandbox/);
  assert.match((await api(`/api/imports/${draft.id}/files/0`, { cookie: mine })).response.headers.get("content-disposition"), /^attachment/);
  for (const cookie of [other, ""]) assert.ok([401, 404].includes((await api(`/api/imports/${draft.id}/files/1`, { cookie })).status));
  for (const action of ["again", "ask", "forget"]) assert.equal((await api(`/api/imports/${draft.id}`, { body: { action }, cookie: other })).status, 404, action);
  // While it is still down nothing is lost by trying.
  assert.equal((await api(`/api/imports/${draft.id}`, { body: { action: "again" }, cookie: mine })).status, 202);
  assert.equal((await settled(draft.id, mine)).rows.length, 1);
  down = false;
  assert.equal((await api(`/api/imports/${draft.id}`, { body: { action: "again" }, cookie: mine })).data.id, draft.id);
  const done = await settled(draft.id, mine);
  assert.deepEqual(done.rows.map((row) => row.fields.flight).toSorted(), ["BA432", "MU5101"]);
  assert.deepEqual(done.sources.map((source) => source.error), [null, null]);
  assert.equal((await api(`/api/imports/${draft.id}`, { body: { action: "again" }, cookie: mine })).status, 404, "nothing left to read again");
  assert.equal(letters.length, 0, "someone reading again themselves needs no letter");
});

test("reading the rest again keeps every row as its reader left it", async () => {
  const mine = await signUp("careful@example.com");
  const plain = "日期,航班号,出发,到达\n2024-03-02,MU5101,SHA,PEK\n2024-04-02,CA1502,SHA,PEK";
  const timed = "日期,航班号,出发,到达,起飞,到达时间,座位\n2024-03-02,MU5101,SHA,PEK,08:00,10:15,31A";
  down = true;
  const draft = await upload([["a.csv", plain], ["b.csv", timed], ["shot.png", PNG]], mine);
  const [first, second] = ["MU5101", "CA1502"].map((flight) => draft.rows.find((row) => row.fields.flight === flight));
  assert.deepEqual([first.fields.depart, first.fields.seat, first.sources], ["08:00", "31A", ["a.csv", "b.csv"]]);
  down = false;
  // One seat put right and one flight left out, neither saved yet.
  const edits = [{ key: first.key, include: true, fields: { seat: "2C" }, seen: first.state }, { key: second.key, include: false, fields: {}, seen: second.state }];
  assert.equal((await api(`/api/imports/${draft.id}`, { body: { action: "again", edits }, cookie: mine })).status, 202);
  const done = await settled(draft.id, mine);
  const now = (key) => done.rows.find((row) => row.key === key);
  assert.deepEqual([now(first.key).fields.depart, now(first.key).fields.seat, now(first.key).include], ["08:00", "2C", true]);
  assert.equal(now(second.key).include, false);
  assert.equal(done.rows.length, 3);
  // A page still open from before never saves what it did not show.
  const stale = await api(`/api/imports/${draft.id}`, { body: { action: "save", edits }, cookie: mine });
  assert.deepEqual([stale.data.changed, stale.data.rows.length], [true, 3]);
  const all = stale.data.rows.map((row) => ({ key: row.key, include: row.include, fields: {}, seen: row.state }));
  assert.equal((await api(`/api/imports/${draft.id}`, { body: { action: "save", edits: all }, cookie: mine })).data.added, 2);
  assert.deepEqual(rows("SELECT flight, seat FROM flights WHERE import_id = ? ORDER BY flight", draft.id), [{ flight: "BA432", seat: "14A" }, { flight: "MU5101", seat: "2C" }]);
});

test("a restart in the middle of a read loses no file and says which were not read", { timeout: 30_000 }, async (t) => {
  const mine = await signUp("cut@example.com");
  down = true;
  const draft = await upload([["log.csv", CSV], ["shot.png", PNG], ["two.png", PNG]], mine);
  down = false;
  const copy = mkdtempSync(join(tmpdir(), "flyprint-restart-"));
  rows(`VACUUM INTO '${join(copy, "waypoint.db")}'`);
  cpSync(join(dir, "originals"), join(copy, "originals"), { recursive: true });
  // As the server leaves it when it stops while the second file is read again and the third is missing.
  const db = new DatabaseSync(join(copy, "waypoint.db"));
  const sources = draft.sources.map((source, index) => index ? { ...source, format: "", error: null } : source);
  db.prepare("UPDATE imports SET status = 'reading', sources = ? WHERE id = ?").run(JSON.stringify({ sources }), draft.id);
  db.prepare("DELETE FROM originals WHERE import_id = ? AND position = 2").run(draft.id);
  db.close();
  const child = spawn(process.execPath, ["--input-type=module", "-e", `import { startProdServer } from "vinext/server/prod-server"; const { port } = await startProdServer({ port: 0, host: "127.0.0.1", outDir: ${JSON.stringify(fileURLToPath(new URL("../dist", import.meta.url)))}, silent: true }); console.log("PORT " + port);`], { cwd: fileURLToPath(new URL("..", import.meta.url)), env: { ...process.env, FLYPRINT_DATA_DIR: copy } });
  t.after(() => child.kill());
  const port = await new Promise((resolve) => { let text = ""; child.stdout.on("data", (data) => { text += data; const found = /PORT (\d+)/.exec(text); if (found) resolve(found[1]); }); });
  const next = await (await fetch(`http://127.0.0.1:${port}/api/imports/${draft.id}`, { headers: { cookie: mine } })).json();
  assert.deepEqual([next.status, next.rows.length, next.sources.map((source) => source.error)], ["ready", 1, [null, "interrupted", "gone_file"]]);
  const again = await fetch(`http://127.0.0.1:${port}/api/imports/${draft.id}`, { method: "POST", headers: { cookie: mine, origin: `http://127.0.0.1:${port}`, "content-type": "application/json" }, body: JSON.stringify({ action: "again" }) });
  assert.equal(again.status, 202, await again.text());
});

test("after saving, the files that failed become an import of their own", async () => {
  const mine = await signUp("saved@example.com");
  down = true;
  const draft = await upload([["log.csv", CSV], ["shot.png", PNG]], mine);
  assert.equal((await api(`/api/imports/${draft.id}`, { body: { action: "save", edits: [] }, cookie: mine })).data.added, 1);
  down = false;
  const next = (await api(`/api/imports/${draft.id}`, { body: { action: "again" }, cookie: mine })).data.id;
  assert.notEqual(next, draft.id);
  const fresh = await settled(next, mine);
  assert.deepEqual(fresh.rows.map((row) => [row.fields.flight, row.state]), [["BA432", "new"]]);
  assert.deepEqual(fresh.originals.map((item) => item.name), ["shot.png"]);
  assert.equal((await settled(draft.id, mine)).status, "saved");
});

test("a read that failed on this side is taken up again by itself, and its owner is written to once", async (t) => {
  const mine = await signUp("waits@example.com");
  letters.length = 0;
  down = true;
  const draft = await upload([["shot.png", PNG]], mine);
  assert.equal(draft.rows.length, 0);
  const page = await (await fetch(`${origin}/import`, { headers: { cookie: mine, "accept-language": "en" } })).text();
  assert.match(page, /Pick up where you left off/);
  const tries = () => rows("SELECT tries FROM imports WHERE id = ?", draft.id)[0].tries;
  const pass = async () => { mock.timers.tick(300_000); await new Promise((resolve) => setTimeout(resolve, 400)); };
  await pass();
  assert.equal(tries(), 0, "not at once");
  const real = Date.now;
  t.after(() => { Date.now = real; });
  Date.now = () => real() + 11 * 60_000;
  await pass();
  assert.equal(tries(), 1);
  await pass();
  assert.equal(tries(), 1, "then less often");
  down = false;
  Date.now = () => real() + 80 * 60_000;
  await pass();
  assert.equal(tries(), 2);
  assert.equal((await settled(draft.id, mine)).rows.length, 1);
  assert.deepEqual(letters.map((letter) => letter.to), [["waits@example.com"]]);
  assert.match(letters[0].text, new RegExp(`1 flight is waiting[^]*https://flyprint\\.example/import\\?id=${draft.id}$`));
  assert.doesNotMatch(letters[0].text, /BA432|LHR/);
  await pass();
  assert.equal(letters.length, 1);
});

test("a border record is not kept once it was read, whatever it is called; one that was not stays", async () => {
  const mine = await signUp("border@example.com");
  const before = files().length;
  const text = "出入境记录查询结果\n1 出境 2024-05-01 普通护照 E12345678 浦东机场 CX369\n2 入境 2024-05-06 普通护照 E12345678 浦东机场 CX368";
  const draft = await upload([["zhangsan.txt", text], ["出入境记录截图.png", PNG], ["other.txt", "张三 护照 E12345678 出境 二月 浦东机场"]], mine);
  assert.deepEqual(draft.sources.map((source) => [source.name, source.error]), [["出入境记录.txt", null], ["出入境记录.png", null], ["出入境记录.txt", "border_empty"]]);
  // A picture of one goes to the model like any other, and is kept like one.
  assert.deepEqual(draft.originals.map((item) => [item.position, item.name]), [[1, "出入境记录.png"], [2, "出入境记录.txt"]]);
  assert.equal(files().length, before + 2);
  down = true;
  const unread = await upload([["出入境记录截图.png", PNG]], mine);
  down = false;
  assert.deepEqual([unread.sources[0].error, unread.originals.length], ["model_failed", 1]);
  assert.equal((await api(`/api/imports/${unread.id}`, { body: { action: "again" }, cookie: mine })).status, 202);
});

test("someone can be asked to look: they see the file, that is written down, and the owner hears when it is read", async (t) => {
  const owner = await signUp("owner@example.com"), mine = await signUp("helped@example.com");
  const lines = t.mock.method(console, "log", () => {});
  await api("/api/admin", { body: { do: "print" }, cookie: owner });
  const token = lines.mock.calls.map((call) => String(call.arguments[0])).find((line) => line.includes("/admin/open/")).split("/admin/open/")[1];
  const opened = await api("/api/admin", { body: { do: "open", token }, cookie: owner });
  const admin = `${owner}; ${opened.response.headers.get("set-cookie").split(";")[0]}`;
  found = false;
  const draft = await upload([["shot.png", PNG]], mine);
  assert.deepEqual([draft.rows.length, draft.sources[0].error], [0, null]);
  letters.length = 0;
  assert.equal((await api(`/api/imports/${draft.id}`, { body: { action: "ask", note: "From my old phone" }, cookie: mine })).status, 200);
  assert.equal((await settled(draft.id, mine)).asked, true);
  assert.deepEqual(letters.map((letter) => letter.to), [["owner@example.com"]]);
  assert.doesNotMatch(letters[0].text + letters[0].subject, /helped|old phone/);
  assert.match(await (await fetch(`${origin}/admin`, { headers: { cookie: admin } })).text(), /From my old phone/);
  // The letter opens the to-do itself.
  const asked = rows(`SELECT asked_at FROM imports WHERE id = '${draft.id}'`)[0].asked_at;
  assert.equal(new URL(letters[0].text).searchParams.get("at"), `ask:${draft.id}:${asked}`);
  assert.equal((await api(`/api/admin?view=original&id=${draft.id}&n=0`, { cookie: mine })).status, 404);
  for (let time = 0; time < 2; time++) assert.equal((await api(`/api/admin?view=original&id=${draft.id}&n=0`, { cookie: admin })).status, 200);
  assert.equal(rows("SELECT * FROM admin_log WHERE action = 'import.open'").length, 1);
  found = true;
  letters.length = 0;
  assert.equal((await api("/api/admin", { body: { do: "again", id: draft.id }, cookie: admin })).status, 200);
  assert.equal((await settled(draft.id, mine)).rows.length, 1);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(letters.map((letter) => letter.to), [["helped@example.com"]]);
  // On their pages, on their behalf: the same marks are left.
  const theirs = rows("SELECT id FROM users WHERE email = 'helped@example.com'")[0].id;
  const acting = (path, body) => fetch(`${origin}${path}`, { method: body ? "POST" : "GET", headers: { origin, cookie: admin, "x-flyprint-for": theirs, ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
  found = false;
  const second = await upload([["shot.png", PNG]], mine);
  assert.equal((await acting(`/api/imports/${second.id}/files/0`)).status, 200);
  assert.equal((await acting(`/api/imports/${second.id}`, { action: "again" })).status, 202);
  await settled(second.id, mine);
  assert.equal((await acting(`/api/imports/${second.id}`, { action: "forget" })).status, 200);
  found = true;
  assert.deepEqual(rows("SELECT action FROM admin_log WHERE user_id = ? ORDER BY id", theirs).map((row) => row.action), ["import.open", "import.again", "import.open", "import.again", "import.forget"]);
});

test("the files go when they are deleted, given up, or their account goes, and not before", async (t) => {
  const mine = await signUp("leaves@example.com");
  const held = () => rows("SELECT o.id FROM originals o JOIN imports i ON i.id = o.import_id JOIN users u ON u.id = i.user_id WHERE u.email = 'leaves@example.com'").map((row) => row.id);
  const gone = (ids) => ids.every((id) => !existsSync(join(dir, "originals", id)));
  const one = await upload([["a.csv", CSV]], mine);
  let ids = held();
  assert.equal(ids.length, 1);
  assert.equal((await api(`/api/imports/${one.id}`, { body: { action: "forget" }, cookie: mine })).status, 200);
  assert.ok(gone(ids) && !held().length);
  const two = await upload([["b.csv", CSV]], mine);
  ids = held();
  await api(`/api/imports/${two.id}`, { method: "DELETE", cookie: mine });
  assert.ok(gone(ids) && !held().length, "giving an import up");
  await upload([["c.csv", CSV]], mine);
  ids = held();
  assert.equal((await api("/api/imports", { method: "DELETE", cookie: mine })).status, 200);
  assert.ok(gone(ids) && !held().length, "all at once");
  // While more are still coming in, none of them stays either.
  const form = new FormData();
  for (let index = 0; index < 40; index++) form.append("files", new Blob([CSV]), `${index}.csv`);
  const many = (await api("/api/imports", { form, cookie: mine })).data.id;
  assert.equal((await api("/api/imports", { method: "DELETE", cookie: mine })).status, 200);
  assert.equal((await settled(many, mine)).originals.length, 0, "during a read");
  await upload([["d.csv", CSV]], mine);
  ids = held();
  writeFileSync(join(dir, "originals", "o_leftover"), "x");
  const real = Date.now;
  t.after(() => { Date.now = real; });
  mock.timers.tick(3_600_000);
  assert.ok(!gone(ids) && gone(["o_leftover"]));
  Date.now = () => real() + 400 * 86_400_000;
  mock.timers.tick(3_600_000);
  assert.ok(!gone(ids), "a year later");
  Date.now = real;
  assert.equal((await api("/api/account", { method: "DELETE", body: { password: "a-long-password" }, cookie: mine })).status, 200);
  assert.ok(gone(ids), "with the account");
});

test("a trial's unfinished import goes on in the account it signs in to, and ends with the trial otherwise", async () => {
  await signUp("back@example.com");
  down = true;
  const trial = await upload([["shot.png", PNG]], "");
  down = false;
  assert.equal((await api(`/api/imports/${trial.id}`, { body: { action: "ask" }, cookie: trial.session })).status, 403, "a trial has no address to write to");
  const signedIn = await api("/api/auth/login", { body: { email: "back@example.com", password: "a-long-password" }, cookie: trial.session });
  assert.equal(signedIn.status, 200, JSON.stringify(signedIn.data));
  const mine = signedIn.response.headers.get("set-cookie").split(";")[0];
  assert.deepEqual((await settled(trial.id, mine)).originals.map((item) => item.name), ["shot.png"]);
  const other = await upload([["shot.png", PNG]], "");
  const before = files().length;
  await api("/api/auth/logout", { method: "POST", cookie: other.session });
  assert.equal(files().length, before - 1);
});
