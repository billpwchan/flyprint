import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "rolldown";

const root = resolve(import.meta.dirname, "..");
const scratch = await mkdtemp(join(tmpdir(), "flyprint-search-"));
const entry = join(scratch, "entry.ts");
await writeFile(entry, `
export { registerAtlas } from ${JSON.stringify(join(root, "app/lib/atlas.ts"))};
export { searchFlights, searchTrips, typedIn, fieldsOf } from ${JSON.stringify(join(root, "app/lib/search.ts"))};
`);
await build({ input: entry, platform: "node", output: { file: join(scratch, "search.mjs"), format: "esm" }, logLevel: "silent" });
const { registerAtlas, searchFlights, searchTrips, typedIn, fieldsOf } = await import(pathToFileURL(join(scratch, "search.mjs")).href);
test.after(() => rm(scratch, { recursive: true, force: true }));

const place = (hans, hant, en, airport, country) => ({ city: [hans, hant, en], name: [airport, airport, airport], country, coordinates: [0, 0] });
registerAtlas({
  places: {
    CKG: place("重庆", "重慶", "Chongqing", "江北", "CN"), TSN: place("天津", "天津", "Tianjin", "滨海", "CN"), SHA: place("上海", "上海", "Shanghai", "虹桥", "CN"),
    PVG: place("上海", "上海", "Shanghai", "浦东", "CN"), PEK: place("北京", "北京", "Beijing", "首都", "CN"), LHR: place("伦敦", "倫敦", "London", "Heathrow", "GB"),
    JFK: place("纽约", "紐約", "New York", "Kennedy", "US"), YYZ: place("多伦多", "多倫多", "Toronto", "Pearson", "CA"), HHN: place("法兰克福", "法蘭克福", "Frankfurt", "Frankfurt-Hahn", "DE"),
  },
  carriers: {}, countries: { CN: ["中国", "中國", "China"], GB: ["英国", "英國", "United Kingdom"], US: ["美国", "美國", "United States"], CA: ["加拿大", "加拿大", "Canada"], DE: ["德国", "德國", "Germany"] },
});

let serial = 0;
const leg = (date, flight, origin, destination) => ({ id: `f${++serial}`, date, year: Number(date.slice(0, 4)), airline: flight.slice(0, 2), flight, origin, destination, depart: "", arrive: "" });
const log = [
  leg("2019-03-06", "CA1234", "SHA", "CKG"), leg("2019-03-13", "3U8888", "CKG", "TSN"), leg("2020-06-10", "CA1500", "TSN", "CKG"),
  leg("2021-05-01", "BA117", "LHR", "JFK"), leg("2021-06-01", "BA112", "JFK", "LHR"), leg("2022-07-01", "CA1519", "PEK", "PVG"), leg("2022-08-01", "AC848", "YYZ", "LHR"), leg("2023-08-01", "FR1", "HHN", "LHR"),
];
const found = (query) => searchFlights(log, query).map((flight) => `${flight.origin}${flight.destination}`).join(" ");

test("a search that says which way finds the flights that went that way", () => {
  for (const query of ["重庆→天津", "重庆 → 天津", "重庆->天津", "重庆到天津", "从重庆到天津", "从重庆飞天津", "重庆飞往天津", "重慶-天津", "重庆 - 天津", "CKG-TSN", "ckg > tsn", "Chongqing to Tianjin", "from Chongqing to Tianjin", "从重庆出发", "重庆出发", "從重慶", "from Chongqing", "重庆→", "到天津", "飞往天津", "→天津", "to Tianjin"]) assert.equal(found(query), "CKGTSN", query);
  for (const query of ["到重庆", "重庆到达", "to Chongqing", "→重庆", "去重庆"]) assert.equal(found(query), "SHACKG TSNCKG", query);
  assert.equal(found("from New York to London 2021"), "JFKLHR");
  assert.equal(found("London to New York"), "LHRJFK");
  assert.equal(found("2020 天津→重庆"), "TSNCKG");
  assert.equal(found("到重庆 2019"), "SHACKG");
  assert.equal(found("从中国到英国"), "");
  assert.equal(found("美国→英国"), "JFKLHR");
});

test("a search that says no direction means either, and ordinary words stay words", () => {
  assert.equal(found("重庆 天津"), "CKGTSN TSNCKG");
  assert.equal(found("重庆"), "SHACKG CKGTSN TSNCKG");
  assert.equal(found("Toronto"), "YYZLHR");
  assert.equal(found("Frankfurt-Hahn"), "HHNLHR");
  assert.equal(found("3U 8888"), "CKGTSN");
  assert.equal(found("从火星"), "");
  assert.equal(found("重庆→火星"), "");
});

test("a filter from another page is exact, and is told apart from what was typed", () => {
  assert.equal(found("from:CKG"), "CKGTSN");
  assert.equal(found("to:CKG"), "SHACKG TSNCKG");
  assert.equal(found("city:SHA"), "SHACKG PEKPVG");
  assert.equal(found("route:TSN/CKG 2020"), "TSNCKG");
  assert.equal(typedIn("city:CKG 2019 国航"), "2019 国航");
  assert.deepEqual(fieldsOf("city:ckg 2019"), [{ name: "city", value: "CKG" }]);
});

test("a trip is found by a flight that went that way", () => {
  const trips = [{ id: "a", flights: log.slice(0, 2), start: "2019-01-18", end: "2019-01-25" }, { id: "b", flights: log.slice(2, 3), start: "2020-05-01", end: "2020-05-01" }];
  assert.deepEqual(searchTrips(trips, "重庆→天津").map((trip) => trip.id), ["a"]);
  assert.deepEqual(searchTrips(trips, "上海 天津").map((trip) => trip.id), ["a"]);
  assert.deepEqual(searchTrips(trips, "from:TSN").map((trip) => trip.id), ["b"]);
});

test("an airline by its short name is that airline, and not one that holds the same characters", () => {
  const some = [{ ...leg("2019-06-18", "CZ3109", "PEK", "SHA"), seat: "37A", cabin: "business", aircraft: { model: "Airbus A350-900", icao: "A359" } }, { ...leg("2019-06-19", "HU7601", "SHA", "PEK"), seat: "7A", cabin: "economy" }, { ...leg("2020-06-01", "9C8888", "SHA", "CKG"), seat: "9C", note: "和妈妈一起" }, { ...leg("2020-11-11", "CZ1", "CKG", "SHA"), cabin: "first", aircraft: { model: "Boeing 777-300ER", icao: "B77W" } }];
  registerAtlas({ places: {}, carriers: { CZ: ["中国南方航空", "中國南方航空", "China Southern"], HU: ["海南航空", "海南航空", "Hainan Airlines"], "9C": ["春秋航空", "春秋航空", "Spring Airlines"] }, countries: {} });
  const hits = (query) => searchFlights(some, query).map((flight) => flight.flight).join(" ");
  assert.equal(hits("南航"), "CZ3109 CZ1");
  assert.equal(hits("海航"), "HU7601");
  assert.equal(hits("東航"), "");
  assert.equal(hits("南航 2019"), "CZ3109");
  for (const query of ["2019年6月", "2019年 6月", "2019/6", "2019.06", "2019-06", "June 2019", "Jun 2019"]) assert.equal(hits(query), "CZ3109 HU7601", query);
  for (const query of ["2019年6月18日", "2019/6/18", "2019-06-18", "18 June 2019", "June 18 2019", "6月18日"]) assert.equal(hits(query), "CZ3109", query);
  assert.equal(hits("6月"), "CZ3109 HU7601 9C8888");
  assert.equal(hits("37A"), "CZ3109");
  assert.equal(hits("7A"), "HU7601");
  assert.equal(hits("9C"), "9C8888");
  assert.equal(hits("公务舱"), "CZ3109");
  assert.equal(hits("business class"), "CZ3109");
  assert.equal(hits("first class 2020"), "CZ1");
  assert.equal(hits("空客"), "CZ3109");
  assert.equal(hits("波音777"), "CZ1");
  assert.equal(hits("妈妈"), "9C8888");
});

test("words typed without a space between them come apart, and a number is not found in a date", () => {
  const year = new Date().getFullYear() - 1;
  const some = [leg(`${year}-05-02`, "CA933", "PEK", "LHR"), leg("2019-03-04", "CA1501", "SHA", "PEK"), leg("2015-01-12", "MU5101", "SHA", "CKG"), leg("2019-06-18", "FM100", "CKG", "PVG")];
  const hits = (query) => searchFlights(some, query).map((flight) => flight.flight).join(" ");
  assert.equal(hits("去年伦敦"), "CA933");
  assert.equal(hits(`${year}伦敦`), "CA933");
  assert.equal(hits(`london${year}`), "CA933");
  assert.equal(hits("重庆上海"), "MU5101 FM100");
  assert.equal(hits("国航2019"), "CA1501");
  assert.equal(hits("上海北京2019"), "CA1501");
  assert.equal(hits("上海火星"), "");
  assert.equal(hits("CA 1501"), "CA1501");
  assert.equal(hits("1501"), "CA1501");
  for (const query of ["2015-01-12", "20150112", "2015", "1/12"]) assert.equal(hits(query), "MU5101", query);
  // A date being typed, and the ways of writing one short.
  for (const query of ["2019 03", "2019 3", "2019 03 04", "03 2019", "190304", "19-03", "2019-03", "201903"]) assert.equal(hits(query), "CA1501", query);
  assert.equal(hits("20"), "CA933 CA1501 MU5101 FM100");
  assert.equal(hits("201"), "CA1501 MU5101 FM100");
  assert.equal(hits("虹桥机场"), "CA1501 MU5101");
  assert.equal(hits("首都国际机场"), "CA933 CA1501");
  assert.equal(hits("到浦东机场"), "FM100");
});
