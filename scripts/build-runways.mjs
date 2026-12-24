// Builds the server's runway table from OurAirports (public domain): for each
// airport in the gazetteer, every open runway with both ends surveyed, as
// [lon, lat, lon, lat] of its thresholds, its width in metres, end names and
// declared length in metres. An open runway without both ends (or with both
// at one point) is listed under `unsurveyed` by its declared length, so the
// page can count it without drawing a guess; an airport with none surveyed is
// left out.
// Usage: node scripts/build-runways.mjs [runways.csv] [airports.csv]
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseCsv } from "./csv.mjs";

const SOURCE = "https://davidmegginson.github.io/ourairports-data/runways.csv";
const AIRPORTS = "https://davidmegginson.github.io/ourairports-data/airports.csv";
const airportsPath = resolve(import.meta.dirname, "../app/lib/server/airports.json");
const output = resolve(import.meta.dirname, "../app/lib/server/runways.json");
const [input, airportsInput] = process.argv.slice(2);
const raw = input ? await readFile(input, "utf8") : await (await fetch(SOURCE)).text();

const { rows, column } = parseCsv(raw);
// A runway names its airport by OurAirports' own ident, which is not always
// the ICAO code (a new airport keeps the ident it was first entered under).
const listed = parseCsv(airportsInput ? await readFile(airportsInput, "utf8") : await (await fetch(AIRPORTS)).text());
const airports = JSON.parse(await readFile(airportsPath, "utf8"));
const iataByIdent = new Map(Object.entries(airports).filter(([, row]) => row[6]).map(([iata, row]) => [row[6], iata]));
for (const row of listed.rows) {
  const iata = listed.column(row, "iata_code"), at = airports[iata];
  // The same code in the same place, not a closed or reassigned one.
  if (at && listed.column(row, "type") !== "closed" && Math.abs(Number(listed.column(row, "latitude_deg")) - at[1]) < 0.01) iataByIdent.set(listed.column(row, "ident"), iata);
}

const round = (value) => Math.round(value * 1e5) / 1e5;
const byAirport = new Map();
const unsurveyed = new Map();
for (const row of rows) {
  const iata = iataByIdent.get(column(row, "airport_ident"));
  if (!iata || column(row, "closed") === "1") continue;
  const fields = ["le_longitude_deg", "le_latitude_deg", "he_longitude_deg", "he_latitude_deg"].map((name) => column(row, name));
  const ends = fields.map(Number);
  const length = Math.round(Number(column(row, "length_ft")) * 0.3048) || 0;
  const missing = fields.some((value) => !value) || ends.some((value) => !Number.isFinite(value));
  if (missing || (ends[0] === ends[2] && ends[1] === ends[3])) {
    unsurveyed.set(iata, [...(unsurveyed.get(iata) ?? []), length]);
    continue;
  }
  const width = Math.round(Number(column(row, "width_ft")) * 0.3048) || 45;
  const list = byAirport.get(iata) ?? [];
  list.push([...ends.map(round), width, column(row, "le_ident"), column(row, "he_ident"), length]);
  byAirport.set(iata, list);
}
const table = { runways: {}, unsurveyed: {} };
for (const [iata, list] of [...byAirport.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
  table.runways[iata] = list;
  if (unsurveyed.has(iata)) table.unsurveyed[iata] = unsurveyed.get(iata);
}
await writeFile(output, `${JSON.stringify(table)}\n`);
const partial = Object.keys(table.unsurveyed).length;
const none = [...unsurveyed.keys()].filter((iata) => !byAirport.has(iata)).length;
console.log(`${Object.keys(table.runways).length} airports with runways → ${output} (${partial} with some runways unsurveyed; ${none} with none surveyed, left out)`);
