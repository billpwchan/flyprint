// Builds the server's airport gazetteer: every airport with an IATA code, its
// position, country and IANA time zone.
//
// OurAirports (public domain) says which airports exist, where they are and
// what their codes are; mwgg/Airports (MIT) gives time zones and plain city
// names. Where the two put one code in different places, OurAirports wins and
// the time zone is worked out again. A code only mwgg knows (an airport since
// closed) stays, because people flew there.
//
// A small field counts when airlines fly there: it is marked as scheduled, or
// the timetable (scripts/build-routes.mjs) has a flight to it.
//
// Usage: node scripts/build-airports.mjs [ourairports.csv] [mwgg.json] [zone.tab]
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import zoneAt from "@photostructure/tz-lookup";
import { parseCsv } from "./csv.mjs";

const OURAIRPORTS = "https://davidmegginson.github.io/ourairports-data/airports.csv";
const MWGG = "https://raw.githubusercontent.com/mwgg/Airports/master/airports.json";
const ZONES = "https://data.iana.org/time-zones/tzdb/zone.tab";
const output = resolve(import.meta.dirname, "../app/lib/server/airports.json");
const [csvPath, jsonPath, zonePath] = process.argv.slice(2);
const served = new Set(await readFile(resolve(import.meta.dirname, "../app/lib/server/routes.json"), "utf8").then((text) => JSON.parse(text).airports, () => []));
const load = async (path, url) => path ? readFile(path, "utf8") : (await fetch(url)).text();
const [csv, json, zoneTab] = await Promise.all([load(csvPath, OURAIRPORTS), load(jsonPath, MWGG), load(zonePath, ZONES)]);

const round = (value) => Math.round(value * 1e5) / 1e5;
const km = (a, b) => {
  const rad = Math.PI / 180;
  const h = Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const zonesOf = new Map();
for (const line of zoneTab.split("\n")) {
  if (!line || line.startsWith("#")) continue;
  const [countries, , zone] = line.split("\t");
  for (const country of countries.split(",")) zonesOf.set(country, [...(zonesOf.get(country) ?? []), zone]);
}
// Kosovo is no ISO 3166 country, so the zone table leaves it out.
zonesOf.set("XK", ["Europe/Belgrade"]);

const known = {};
for (const airport of Object.values(JSON.parse(json))) {
  if (!/^[A-Z]{3}$/.test(airport.iata ?? "")) continue;
  known[airport.iata] = { at: [round(airport.lon), round(airport.lat)], country: airport.country, tz: airport.tz, city: airport.city || "", name: tidy(airport.name), icao: airport.icao || "" };
}
function tidy(name) { return name.replace(/\s*\((formerly|under construction)[^)]*\)/i, "").replace(/\s+(International\s+)?Airport$/i, "").trim(); }

const { rows, column } = parseCsv(csv);
const RANK = { large_airport: 4, medium_airport: 3, small_airport: 2, seaplane_base: 1, heliport: 0 };
const best = new Map();
for (const row of rows) {
  const code = column(row, "iata_code"), type = column(row, "type");
  if (!/^[A-Z]{3}$/.test(code) || !(type in RANK)) continue;
  const scheduled = column(row, "scheduled_service") === "yes";
  // A strip nobody sells tickets to is left out unless mwgg already had it.
  if (!scheduled && RANK[type] < 3 && !known[code] && !served.has(code)) continue;
  const rank = RANK[type] + (scheduled ? 10 : served.has(code) ? 5 : 0);
  if ((best.get(code)?.rank ?? -1) < rank) best.set(code, { row, rank });
}

const table = {};
const report = { added: [], moved: [], replaced: [], zoned: [], shared: [], kept: 0 };
const sameCountry = [];
for (const [code, { row }] of best) {
  const at = [round(Number(column(row, "longitude_deg"))), round(Number(column(row, "latitude_deg")))];
  const country = column(row, "iso_country");
  const icao = column(row, "icao_code") || (/^[A-Z]{4}$/.test(column(row, "gps_code")) ? column(row, "gps_code") : "");
  // "Heze (Dingtao)" is the city and its district; the city is what people say.
  const city = column(row, "municipality").replace(/\s*[(/].*$/, "").trim();
  const was = known[code];
  const apart = was ? km(at, was.at) : Infinity;
  const same = was && was.country === country && apart < 100;
  table[code] = { at, country, tz: same ? was.tz : "", city: same ? was.city || city : city, name: same && apart < 20 ? was.name : tidy(column(row, "name")), icao: icao || (same ? was.icao : "") };
  if (!was) report.added.push(`${code} ${country} ${city}`);
  else if (!same) report.replaced.push(`${code} ${country} ${city} (${Math.round(apart)} km)`);
  else if (apart > 10) report.moved.push(`${code} ${city} ${Math.round(apart)} km`);
}
for (const [code, was] of Object.entries(known)) if (!table[code]) { table[code] = { ...was }; report.kept++; }

// Codes on old tickets that no table carries any more: an airport given a new
// code keeps its old one beside it, and two that closed keep their place.
for (const [code, now, name] of [["PBI", "DJT", "Palm Beach"], ["TSE", "NQZ", "Astana"]]) table[code] ??= { ...table[now], name, icao: "" };
table.SXF ??= { at: [13.5225, 52.38], country: "DE", tz: "Europe/Berlin", city: "Berlin", name: "Berlin Schönefeld", icao: "" };
table.FBU ??= { at: [10.6172, 59.8958], country: "NO", tz: "Europe/Oslo", city: "Oslo", name: "Oslo Fornebu", icao: "" };

// The city travellers name, where the sources give the town the runway is in,
// the city's own spelling, or an island's full address.
const CITY = {
  FRA: "Frankfurt", IST: "Istanbul", XIY: "Xi'an", CEB: "Cebu", CHQ: "Chania", DWC: "Dubai", MFM: "Macau", VCE: "Venice", NAP: "Naples", TRN: "Turin", SVQ: "Seville",
  BEG: "Belgrade", KBP: "Kyiv", IEV: "Kyiv", CTS: "Sapporo", NGO: "Nagoya", EZE: "Buenos Aires", SAL: "San Salvador", PQC: "Phu Quoc", OKA: "Okinawa", CVG: "Cincinnati",
  IAD: "Washington", MDE: "Medellin", PTY: "Panama City", MLA: "Valletta", LCA: "Larnaca", KHH: "Kaohsiung", TSA: "Taipei", RMQ: "Taichung", MZG: "Penghu", KNH: "Kinmen",
  RHO: "Rhodes", CJU: "Jeju", NLU: "Mexico City", DPS: "Bali", BSL: "Basel", MLH: "Basel", CFU: "Corfu", KGS: "Kos", TFS: "Tenerife", TFN: "Tenerife", LPA: "Gran Canaria",
  FUE: "Fuerteventura", ACE: "Lanzarote", MAH: "Menorca", ZTH: "Zakynthos", PMI: "Palma de Mallorca", GIG: "Rio de Janeiro", SDU: "Rio de Janeiro", SZB: "Kuala Lumpur",
  BOD: "Bordeaux", LIL: "Lille", TLS: "Toulouse", RDU: "Raleigh", STL: "St. Louis", RFD: "Rockford", BVA: "Paris", CRK: "Clark", JHG: "Xishuangbanna", OGG: "Maui", PRN: "Pristina",
  USM: "Koh Samui", KNO: "Medan", DVO: "Davao", JTR: "Santorini", SID: "Sal", UPG: "Makassar", KWL: "Guilin", JHB: "Johor Bahru", GOI: "Goa", GOX: "Goa", FLR: "Florence",
  JER: "Jersey", GCI: "Guernsey", TRF: "Sandefjord", XNA: "Fayetteville", HLD: "Hulunbuir", KOA: "Kona", DSS: "Dakar", LUM: "Mangshi", PVK: "Preveza", OVD: "Oviedo", DLU: "Dali",
  BTH: "Batam", JMK: "Mykonos", GUM: "Guam", CIA: "Rome", AUA: "Aruba", BPN: "Balikpapan", BRC: "Bariloche", PTP: "Pointe-a-Pitre", ILO: "Iloilo", CGY: "Cagayan de Oro",
  ZIA: "Moscow", GOA: "Genoa", DYG: "Zhangjiajie", OUL: "Oulu", BJX: "Leon", ZNZ: "Zanzibar", NAT: "Natal", MCY: "Sunshine Coast", SRG: "Semarang", MPL: "Montpellier",
  XRY: "Jerez de la Frontera", SPC: "La Palma", EFL: "Kefalonia", GNB: "Grenoble", MPH: "Boracay", NTL: "Newcastle", PKU: "Pekanbaru", HYN: "Taizhou", BVC: "Boa Vista",
  TAG: "Bohol", FSC: "Figari", PDG: "Padang", NYO: "Stockholm", PNK: "Pontianak", SMI: "Samos", KRS: "Kristiansand", BIQ: "Biarritz", LOP: "Lombok", VCS: "Con Dao",
  PLM: "Palembang", NAG: "Nagpur", LDE: "Tarbes", CMF: "Chambery", FAE: "Faroe Islands", CLY: "Calvi", BDO: "Bandung", KJT: "Bandung", RNS: "Rennes", LPB: "La Paz",
  PLS: "Providenciales", EVE: "Harstad", BDJ: "Banjarmasin", LCG: "A Coruna", MJT: "Mytilene", MFE: "McAllen", CNN: "Kannur", SAP: "San Pedro Sula", PMV: "Margarita Island",
  HAU: "Haugesund", AOK: "Karpathos", ARH: "Arkhangelsk", USH: "Ushuaia", UIH: "Quy Nhon", BKO: "Bamako", VIT: "Vitoria-Gasteiz", GIZ: "Jazan", MDC: "Manado", SEZ: "Mahe",
  NBS: "Changbaishan", XFN: "Xiangyang", SZZ: "Szczecin", MKK: "Molokai", JOG: "Yogyakarta", COV: "Adana", BQS: "Blagoveshchensk", TAB: "Tobago", KUO: "Kuopio", MLN: "Melilla",
  OKJ: "Okayama", TLN: "Toulon", UVF: "St Lucia", TKG: "Bandar Lampung", MMY: "Miyakojima", SOC: "Solo", DGT: "Dumaguete", DJB: "Jambi", IAO: "Siargao", PZO: "Ciudad Guayana",
  RTB: "Roatan", VCL: "Chu Lai", BXU: "Butuan", IOM: "Isle of Man", ANU: "Antigua", GCM: "Grand Cayman", BDA: "Bermuda", YHU: "Montreal", TRI: "Tri-Cities", UTP: "Pattaya",
  SDF: "Louisville", ISP: "Long Island", PPS: "Puerto Princesa", ZAM: "Zamboanga", TAC: "Tacloban", BCD: "Bacolod", EDO: "Edremit", ULN: "Ulaanbaatar", UBN: "Ulaanbaatar", DFW: "Dallas", JIQ: "Qianjiang", CWJ: "Cangyuan", DEJ: "Dejiang", DTU: "Wudalianchi", JRJ: "Ruijin", MWX: "Muan", XSP: "Singapore", VPS: "Fort Walton Beach", BIA: "Bastia", AJA: "Ajaccio", BES: "Brest",
  LZN: "Nangan", MFK: "Beigan", HUN: "Hualien", BOR: "Golden Triangle", IXL: "Leh", KUV: "Gunsan", KCO: "Izmit", IVL: "Ivalo", LYR: "Longyearbyen",
};
// The name it replaces stays findable: Denpasar is on many a ticket to Bali.
for (const [code, city] of Object.entries(CITY)) if (table[code] && table[code].city !== city) { table[code].town = table[code].city; table[code].city = city; }

// One ICAO code names one airport. mwgg keeps some under a code since retired
// (Alexandria's HBE airport also as ALY); OurAirports' holder has it.
const holders = new Map();
for (const [code, row] of Object.entries(table)) if (row.icao) holders.set(row.icao, [...(holders.get(row.icao) ?? []), code]);
for (const [icao, codes] of holders) {
  if (codes.length < 2) continue;
  const weight = (code) => best.has(code) ? 100 + best.get(code).rank + (column(best.get(code).row, "icao_code") === icao ? 50 : 0) : 0;
  const [keeper, ...others] = codes.sort((a, b) => weight(b) - weight(a));
  for (const code of others) table[code].icao = "";
  report.shared.push(`${icao} ${keeper}, not ${others}`);
}

// A zone has to belong to the airport's country. mwgg puts Eilat on Jordan's
// clock and Uzhhorod on Slovakia's; a lookup by position errs the same way
// near a border, so the country decides between them, then the nearest
// airport of that country. All of China flies on Beijing time.
const settled = Object.values(table).filter((row) => zonesOf.get(row.country)?.includes(row.tz) && row.country !== "CN");
for (const row of settled) sameCountry.push(row);
for (const [code, row] of Object.entries(table)) {
  const zones = zonesOf.get(row.country) ?? [];
  if (row.country === "CN") { row.tz = "Asia/Shanghai"; continue; }
  if (zones.includes(row.tz)) continue;
  const looked = zoneAt(row.at[1], row.at[0]);
  const before = row.tz;
  if (zones.includes(looked)) row.tz = looked;
  else if (zones.length === 1) row.tz = zones[0];
  else row.tz = sameCountry.filter((other) => other.country === row.country).sort((a, b) => km(row.at, a.at) - km(row.at, b.at))[0]?.tz || before || looked;
  if (before && before !== row.tz) report.zoned.push(`${code} ${row.country} ${before} → ${row.tz}`);
}

const out = {};
for (const code of Object.keys(table).sort()) {
  const { at, country, tz, city, name, icao, town } = table[code];
  if (!tz) throw new Error(`No time zone for ${code}`);
  out[code] = [at[0], at[1], country, tz, city, name, icao, ...(town ? [town] : [])];
}
await writeFile(output, `${JSON.stringify(out)}\n`);
console.log(`${Object.keys(out).length} airports → ${output}`);
for (const [what, list] of Object.entries(report)) console.log(what, Array.isArray(list) ? `${list.length}: ${list.slice(0, process.env.FULL ? 9999 : 12).join(" · ")}` : list);
