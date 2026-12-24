// Builds the timetable that turns a flight number into its route: which
// airports each airline's number has flown between, and from which year.
//
// Source: vradarserver/standing-data (CC0), the routes behind each callsign,
// kept by hand by receiver owners. The repository's own history gives earlier
// years, since numbers move between routes. Only callsigns that are an
// airline's code and a plain number are flight numbers; the rest are not.
//
//   git clone https://github.com/vradarserver/standing-data work/standing-data
//   node scripts/build-routes.mjs [work/standing-data]
//
// Output, committed: app/lib/server/routes.json
//   { asOf, airports: ["HKG", ...], routes: { CX: "251 HKGLHR,25:HKGLGW;..." } }
// One entry per number: its route now, then each earlier one after the last
// two digits of the latest year it was seen. Airports run on, three letters
// each, in the order they are flown.
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseCsv } from "./csv.mjs";

const repository = resolve(process.argv[2] ?? "work/standing-data");
const output = resolve(import.meta.dirname, "../app/lib/server/routes.json");
const git = (...args) => execFileSync("git", ["-C", repository, ...args], { maxBuffer: 1 << 30, encoding: "utf8" });
const FIRST_YEAR = 2023;

const latest = git("log", "-1", "--format=%as").trim();
const snapshots = [[Number(latest.slice(0, 4)), "HEAD"]];
for (let year = snapshots[0][0] - 1; year >= FIRST_YEAR; year--) snapshots.push([year, git("rev-list", "-1", `--before=${year}-06-01`, "HEAD").trim()]);

// Every CSV under a folder at one commit, as one read.
function files(commit, folder) {
  const names = git("ls-tree", "-r", "--name-only", commit, folder).split("\n").filter((name) => name.endsWith(".csv"));
  const out = execFileSync("git", ["-C", repository, "cat-file", "--batch"], { input: names.map((name) => `${commit}:${name}`).join("\n"), maxBuffer: 1 << 30 });
  const texts = [];
  for (let at = 0; at < out.length;) {
    const end = out.indexOf(10, at);
    const size = Number(out.subarray(at, end).toString().split(" ")[2]);
    texts.push(out.subarray(end + 1, end + 1 + size).toString("utf8"));
    at = end + 2 + size;
  }
  return texts;
}

const iataOf = new Map();
for (const text of files("HEAD", "airports/schema-01")) {
  const { rows, column } = parseCsv(text);
  for (const row of rows) if (/^[A-Z]{3}$/.test(column(row, "IATA"))) iataOf.set(column(row, "ICAO"), column(row, "IATA"));
}
// EuroAirport has three codes; the airport table has it as Basel.
iataOf.set("LFSB", "BSL");
const airlineOf = new Map();
for (const text of files("HEAD", "airlines/schema-01")) {
  const { rows, column } = parseCsv(text);
  for (const row of rows) if (/^[A-Z0-9]{2}$/.test(column(row, "IATA")) && /^[A-Z]{3}$/.test(column(row, "ICAO"))) airlineOf.set(column(row, "ICAO"), column(row, "IATA"));
}

// number → [year, route][] per airline, newest first. Two airlines can share
// an IATA code (a cargo arm, a defunct namesake): the busier one speaks first.
const airlines = new Map();
for (const [year, commit] of snapshots) {
  for (const text of files(commit, "routes/schema-01")) {
    const { rows, column } = parseCsv(text);
    for (const row of rows) {
      const icao = column(row, "Code"), number = column(row, "Number");
      if (!airlineOf.has(icao) || !/^\d{1,4}$/.test(number) || !Number(number)) continue;
      const airports = column(row, "AirportCodes").split("-").map((code) => iataOf.get(code));
      if (airports.length < 2 || airports.includes(undefined)) continue;
      const route = airports.join("");
      const numbers = airlines.get(icao) ?? airlines.set(icao, new Map()).get(icao);
      const seen = numbers.get(Number(number)) ?? numbers.set(Number(number), []).get(Number(number));
      if (seen.at(-1)?.[1] !== route) seen.push([year, route]);
    }
  }
}

const now = snapshots[0][0];
const byCode = new Map();
for (const [icao, numbers] of [...airlines].sort((a, b) => b[1].size - a[1].size)) {
  const code = airlineOf.get(icao);
  const merged = byCode.get(code) ?? byCode.set(code, new Map()).get(code);
  for (const [number, seen] of numbers) {
    const list = merged.get(number) ?? merged.set(number, []).get(number);
    for (const [year, route] of seen) if (!list.some((entry) => entry[1] === route)) list.push([year, route]);
  }
}
const used = new Set();
const routes = {};
let count = 0;
for (const code of [...byCode.keys()].sort()) {
  routes[code] = [...byCode.get(code)].sort((a, b) => a[0] - b[0]).map(([number, list]) => {
    count++;
    for (const [, route] of list) for (let at = 0; at < route.length; at += 3) used.add(route.slice(at, at + 3));
    return `${number} ${list.map(([year, route]) => `${year === now ? "" : `${String(year).slice(2)}:`}${route}`).join(",")}`;
  }).join(";");
}
await writeFile(output, `${JSON.stringify({ asOf: latest, airports: [...used].sort(), routes })}\n`);
console.log(`${count} flight numbers of ${byCode.size} airlines, ${used.size} airports, as of ${latest} → ${output}`);
