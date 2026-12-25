import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { startProdServer } from "vinext/server/prod-server";

// The site at a new address: links to the old one still arrive, and whoever
// was signed in there still is.
const NEW = "https://new.example.com", OLD = "old.example.com", COOKIE = "waypoint_session";
let local = "", server;
before(async () => {
  Object.assign(process.env, { FLYPRINT_DATA_DIR: mkdtempSync(join(tmpdir(), "flyprint-move-")), ANTHROPIC_API_KEY: "", FLYPRINT_ORIGIN: NEW, FLYPRINT_FORMER_HOSTS: `older.example.com, ${OLD}` });
  const started = await startProdServer({ port: 0, host: "127.0.0.1", outDir: fileURLToPath(new URL("../dist", import.meta.url)), silent: true });
  server = started.server;
  local = `http://127.0.0.1:${started.port}`;
});
after(() => { server?.close(); for (const name of ["FLYPRINT_ORIGIN", "FLYPRINT_FORMER_HOSTS"]) delete process.env[name]; });

const ask = (host, path, { cookie = "", agent = "Browser/1", from = "203.0.113.5", ...rest } = {}) => fetch(`${local}${path}`, { redirect: "manual", ...rest, headers: { "x-forwarded-host": host, "x-forwarded-proto": "https", "x-forwarded-for": from, "user-agent": agent, "accept-language": "en", cookie, ...rest.headers } });
const host = new URL(NEW).host;
const follow = (response, options) => { const to = new URL(response.headers.get("location")); assert.equal(to.origin, NEW); return ask(host, to.pathname + to.search, options); };
const given = (response) => Object.fromEntries(response.headers.getSetCookie().map((line) => { const [pair] = line.split(";"), at = pair.indexOf("="); return [pair.slice(0, at), pair.slice(at + 1)]; }));
const who = async (cookie, at = host) => (await (await ask(at, "/api/app/archive", { cookie })).json()).viewer;
let people = 0;
async function begin(path, body) {
  const made = await ask(OLD, path, { method: "POST", from: `198.51.100.${++people}`, headers: { origin: `https://${OLD}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.ok(made.ok, `${path} ${made.status}`);
  return `${COOKIE}=${given(made)[COOKIE]}`;
}

async function tryOut(at) {
  const form = new FormData();
  form.append("files", new Blob(["date,flight,from,to\n2024-05-01,LH400,FRA,JFK"]), "log.csv");
  const started = await ask(at, "/api/imports", { method: "POST", body: form, from: `198.51.100.${++people}`, headers: { origin: `https://${at}` } });
  assert.equal(started.status, 202);
  return { id: (await started.json()).id, cookie: `${COOKIE}=${given(started)[COOKIE]}` };
}

test("a link to the old address opens the same page at the new one", async () => {
  for (const path of ["/", "/log?year=2024&x=a%20b", "/privacy?hl=zh-Hans"]) {
    const answer = await ask(OLD, path);
    assert.deepEqual([answer.status, answer.headers.get("location")], [301, NEW + path]);
    assert.match(answer.headers.get("cache-control"), /no-store/);
  }
  assert.equal((await ask("older.example.com", "/log")).headers.get("location"), `${NEW}/log`);
  assert.equal((await ask(host, "/")).status, 200);
});

test("whoever is signed in at the old address is signed in at the new one", async () => {
  const cookie = await begin("/api/auth/signup", { email: "moved@example.com", password: "a-long-password", name: "moved" });
  const left = await ask(OLD, "/log?year=2024", { cookie: `${cookie}; flight-atlas-locale=zh-Hant; waypoint-zone=Asia%2FHong_Kong; flyprint_ref=gh-about; other=1` });
  assert.equal(left.status, 302);
  assert.match(left.headers.get("cache-control"), /no-store/);
  assert.ok(!left.headers.get("location").includes(cookie.split("=")[1]), "the session itself is never in an address");
  const arrived = await follow(left);
  assert.deepEqual([arrived.status, arrived.headers.get("location")], [302, `${NEW}/log?year=2024`]);
  const cookies = given(arrived);
  assert.deepEqual([cookies["flight-atlas-locale"], cookies["waypoint-zone"], cookies.flyprint_ref, cookies.other], ["zh-Hant", "Asia%2FHong_Kong", "gh-about", undefined]);
  assert.match(arrived.headers.getSetCookie().find((line) => line.startsWith(COOKIE)), /HttpOnly.*Secure/);
  assert.equal((await who(`${COOKIE}=${cookies[COOKIE]}`)).email, "moved@example.com");
  // The code is spent.
  assert.deepEqual(given(await follow(left, { cookie: `${COOKIE}=${cookies[COOKIE]}` })), {});
});

test("a trial without an account keeps its flights", async () => {
  const { id, cookie } = await tryOut(OLD);
  const cookies = given(await follow(await ask(OLD, "/import", { cookie })));
  assert.equal((await ask(host, `/api/imports/${id}`, { cookie: `${COOKIE}=${cookies[COOKIE]}` })).status, 200);
});

test("a code is worth nothing to another browser, and never replaces another account", async () => {
  const first = await begin("/api/auth/signup", { email: "first@example.com", password: "a-long-password", name: "first" });
  const second = await begin("/api/auth/signup", { email: "second@example.com", password: "a-long-password", name: "second" });
  const left = await ask(OLD, "/", { cookie: first });
  assert.deepEqual(given(await follow(left, { agent: "Browser/2", cookie: second })), {});
  assert.deepEqual(given(await follow(left, { cookie: second })), {});
  // A session that has ended is not carried, nor is a made-up one, nor what only looks like a language.
  for (const cookie of [`${COOKIE}=made-up`, "flight-atlas-locale=x", "flyprint_ref=%20"]) assert.equal((await ask(OLD, "/", { cookie })).status, 301);
});

test("a network that changes on the way signs nobody out", async () => {
  const cookie = await begin("/api/auth/signup", { email: "roaming@example.com", password: "a-long-password", name: "roaming" });
  const cookies = given(await follow(await ask(OLD, "/", { cookie }), { from: "203.0.113.99" }));
  assert.equal((await who(`${COOKIE}=${cookies[COOKIE]}`)).email, "roaming@example.com");
});

test("a trial at the old address joins the account that is signed in at the new one", async () => {
  const account = await begin("/api/auth/signup", { email: "joins@example.com", password: "a-long-password", name: "joins" });
  const { id, cookie } = await tryOut(OLD);
  const left = await ask(OLD, `/import?id=${id}`, { cookie });
  const arrived = await follow(left, { cookie: account });
  assert.equal(given(arrived)[COOKIE], undefined);
  assert.equal((await ask(host, `/api/imports/${id}`, { cookie: account })).status, 200);
  assert.equal((await ask(OLD, "/", { cookie })).status, 301);
});

test("a trial begun at the new address joins the account carried over from the old one", async () => {
  const account = await begin("/api/auth/signup", { email: "carried@example.com", password: "a-long-password", name: "carried" });
  const { id, cookie } = await tryOut(host);
  const cookies = given(await follow(await ask(OLD, "/", { cookie: account }), { cookie }));
  assert.equal((await who(`${COOKIE}=${cookies[COOKIE]}`)).email, "carried@example.com");
  assert.equal((await ask(host, `/api/imports/${id}`, { cookie: `${COOKIE}=${cookies[COOKIE]}` })).status, 200);
});

test("a code that was lost is made again, once", async () => {
  const cookie = await begin("/api/auth/signup", { email: "lost@example.com", password: "a-long-password", name: "lost" });
  const back = await ask(host, `/api/move?${new URLSearchParams({ code: "lost", to: "/log?year=2024", from: OLD })}`);
  assert.equal(back.headers.get("location"), `https://${OLD}/log?year=2024&_moved=1`);
  const left = await ask(OLD, "/log?year=2024&_moved=1", { cookie }), arrived = await follow(left);
  assert.equal(arrived.headers.get("location"), `${NEW}/log?year=2024`);
  assert.ok(given(arrived)[COOKIE]);
  // Lost a second time, it is left at that; and nobody is sent to an address the site never had.
  assert.equal((await follow(left)).headers.get("location"), `${NEW}/log?year=2024`);
  assert.equal((await ask(host, `/api/move?${new URLSearchParams({ code: "x", to: "/", from: "evil.example" })}`)).headers.get("location"), `${NEW}/`);
  assert.equal((await ask(OLD, "/?_moved=1")).headers.get("location"), `${NEW}/`);
});

test("a rush from one address does not turn others away", async () => {
  const cookie = await begin("/api/auth/signup", { email: "rush@example.com", password: "a-long-password", name: "rush" });
  const left = await ask(OLD, "/", { cookie });
  for (let round = 0; round < 15; round++) await Promise.all(Array.from({ length: 20 }, (_, at) => ask(OLD, "/", { cookie: "flight-atlas-locale=en", from: `198.18.0.${at % 3}` })));
  assert.ok(given(await follow(left))[COOKIE]);
});

test("only pages of the site are opened", async () => {
  for (const to of ["https://evil.example/", "//evil.example/x", "/\\evil.example", "javascript:alert(1)", "/api/export"]) {
    const answer = await ask(host, `/api/move?${new URLSearchParams({ code: "x", to })}`);
    assert.equal(answer.headers.get("location"), `${NEW}/`, to);
  }
});

test("apps and open pages at the old address are still answered there", async () => {
  const cookie = await begin("/api/auth/signup", { email: "app@example.com", password: "a-long-password", name: "app" });
  assert.equal((await who(cookie, OLD)).email, "app@example.com");
  assert.equal((await ask(OLD, "/api/health")).status, 200);
  const part = await ask(OLD, "/log?_rsc", { cookie, headers: { rsc: "1", "sec-fetch-dest": "empty" } });
  assert.deepEqual([part.status, part.headers.get("content-type").split(";")[0]], [200, "text/x-component"]);
  assert.equal((await ask(OLD, "/log", { headers: { "sec-fetch-dest": "document" } })).status, 301);
});
