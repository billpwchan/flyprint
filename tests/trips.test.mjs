import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "rolldown";

const root = resolve(import.meta.dirname, "..");
const scratch = await mkdtemp(join(tmpdir(), "flyprint-trips-"));
const entry = join(scratch, "entry.ts");
await import("node:fs/promises").then(({ writeFile }) => writeFile(entry, `
export { registerAtlas } from ${JSON.stringify(join(root, "app/lib/atlas.ts"))};
export { buildTrips, inYear } from ${JSON.stringify(join(root, "app/lib/trips.ts"))};
export { visitsOf, changesOf, visitDays, visitsIn, firstVisits, connectionsOf } from ${JSON.stringify(join(root, "app/lib/footprint.ts"))};
export { inOrder, numbered, interleaved } from ${JSON.stringify(join(root, "app/lib/order.ts"))};
export { tripVia, tripFacts } from ${JSON.stringify(join(root, "app/lib/titles.ts"))};
export { residenceOf, homeOn, mainHome } from ${JSON.stringify(join(root, "app/lib/residence.ts"))};
export { facing } from ${JSON.stringify(join(root, "app/lib/geo.ts"))};
`));
await build({ input: entry, platform: "node", output: { file: join(scratch, "trips.mjs"), format: "esm" }, logLevel: "silent" });
const { registerAtlas, buildTrips, visitsOf, changesOf, visitDays, visitsIn, firstVisits, connectionsOf, tripVia, tripFacts, inOrder, numbered, interleaved, inYear, residenceOf, homeOn, mainHome, facing } = await import(pathToFileURL(join(scratch, "trips.mjs")).href);
test.after(() => rm(scratch, { recursive: true, force: true }));

const at = { VIE: [16.570, 48.110], BTS: [17.213, 48.170], LIS: [-9.136, 38.774], OPO: [-8.681, 41.248], ATH: [23.944, 37.936], DUB: [-6.270, 53.421], TFS: [-16.573, 28.044], YVR: [-123.184, 49.195], SEA: [-122.309, 47.449], YUL: [-73.741, 45.468], YHZ: [-63.509, 44.881], NRT: [140.386, 35.765], HNL: [-157.922, 21.319], LAX: [-118.408, 33.943], CKG: [106.642, 29.719], TSN: [117.346, 39.124], KMG: [102.929, 25.102], LJG: [100.246, 26.680], CAN: [113.299, 23.392], SZX: [113.811, 22.639] };
const CHINA = new Set(["CKG", "TSN", "KMG", "LJG", "CAN", "SZX"]);
registerAtlas({ places: Object.fromEntries(Object.entries(at).map(([code, coordinates]) => [code, { city: [code, code, code], name: [code, code, code], country: CHINA.has(code) ? "CN" : "", coordinates }])), carriers: {}, countries: {} });

let serial = 0;
const leg = (date, origin, destination, depart = "10:00", arrive = "14:00", arrivalDayOffset = 0) =>
  ({ id: `f${++serial}`, date, year: Number(date.slice(0, 4)), airline: "XX", flight: `XX${serial}`, origin, destination, depart, arrive, arrivalDayOffset, durationMinutes: 240, timeSource: "recorded", km: 1000 });
const shape = (trip) => `${trip.kind} ${trip.flights[0].origin}-${trip.flights.map((flight) => flight.destination).join("-")}`;

test("a move makes the new city home: later trips start there, and visits to the old one are trips", () => {
  const archive = [
    leg("2025-01-10", "VIE", "LIS"), leg("2025-01-15", "LIS", "VIE"),
    leg("2025-03-01", "VIE", "YUL"),
    leg("2025-05-01", "YUL", "VIE"), leg("2025-05-04", "VIE", "YUL"),
    leg("2025-07-01", "YUL", "VIE"), leg("2025-07-05", "VIE", "YUL"),
    leg("2025-09-02", "YUL", "YHZ"), leg("2025-09-06", "YHZ", "YUL"),
    leg("2025-11-01", "YUL", "VIE"), leg("2025-11-06", "VIE", "YUL"),
  ];
  const trips = buildTrips(archive).reverse();
  assert.deepEqual(trips.map(shape), ["round VIE-LIS-VIE", "move VIE-YUL", "round YUL-VIE-YUL", "round YUL-VIE-YUL", "round YUL-YHZ-YUL", "round YUL-VIE-YUL"]);
  const halifax = trips[4];
  assert.equal(halifax.nights, 4);
  assert.equal(halifax.destination, "YHZ");
  assert.equal(homeOn(archive, "2025-02-01"), "VIE");
  assert.equal(homeOn(archive, "2025-10-01"), "YUL");
});

test("Vienna and Bratislava are one place to live, so flying out of either starts a trip from home", () => {
  const archive = [
    leg("2024-01-01", "VIE", "LIS"), leg("2024-01-06", "LIS", "VIE"),
    leg("2024-02-10", "BTS", "ATH"), leg("2024-02-20", "ATH", "BTS"),
    leg("2024-04-01", "VIE", "TFS"), leg("2024-04-05", "TFS", "BTS"),
  ];
  const trips = buildTrips(archive).reverse();
  assert.deepEqual(trips.map(shape), ["round VIE-LIS-VIE", "round BTS-ATH-BTS", "round VIE-TFS-BTS"]);
  assert.deepEqual(trips.map((trip) => trip.nights), [5, 10, 4]);
});

test("a summer back with family stays a trip; half a year abroad becomes a home", () => {
  const summer = [
    leg("2023-01-05", "VIE", "LIS"), leg("2023-01-09", "LIS", "VIE"),
    leg("2023-06-01", "VIE", "ATH"), leg("2023-09-25", "ATH", "VIE"),
    leg("2023-11-05", "VIE", "TFS"), leg("2023-11-09", "TFS", "VIE"),
  ];
  assert.deepEqual(buildTrips(summer).reverse().map(shape), ["round VIE-LIS-VIE", "round VIE-ATH-VIE", "round VIE-TFS-VIE"]);
  assert.equal(residenceOf(summer).homes.length, 1);

  const abroad = [
    leg("2022-01-05", "VIE", "LIS"), leg("2022-01-09", "LIS", "VIE"),
    leg("2022-02-01", "VIE", "YVR"), leg("2022-04-01", "YVR", "SEA"), leg("2022-04-04", "SEA", "YVR"), leg("2022-09-01", "YVR", "VIE"),
    leg("2022-10-05", "VIE", "TFS"), leg("2022-10-09", "TFS", "VIE"), leg("2022-12-05", "VIE", "TFS"), leg("2022-12-09", "TFS", "VIE"),
  ];
  assert.deepEqual(buildTrips(abroad).reverse().map(shape), ["round VIE-LIS-VIE", "move VIE-YVR", "round YVR-SEA-YVR", "move YVR-VIE", "round VIE-TFS-VIE", "round VIE-TFS-VIE"]);
  assert.equal(mainHome(abroad), "YVR", "more nights in Vancouver than at home that year");
});

test("legs are joined by connections, stays and stretches on the ground", () => {
  const archive = [
    leg("2024-05-01", "VIE", "TFS", "09:00", "11:00"), leg("2024-05-01", "TFS", "YVR", "13:30", "20:00"),
    leg("2024-05-05", "YVR", "SEA"), leg("2024-05-09", "SEA", "VIE", "12:00", "07:00", 1),
    leg("2024-07-01", "VIE", "LIS"), leg("2024-07-06", "OPO", "VIE"),
    leg("2024-08-01", "VIE", "DUB", "08:00", "11:00"), leg("2024-08-01", "DUB", "VIE", "18:00", "21:30"),
  ];
  const [daytrip, portugal, west] = buildTrips(archive);
  assert.deepEqual(west.gaps.map((gap) => [gap.kind, gap.nights, gap.minutes]), [["connection", 0, 150], ["stay", 4, 5160], ["stay", 4, 5640]]);
  assert.deepEqual(west.stays, ["YVR", "SEA"]);
  assert.equal(west.kind, "round");
  assert.equal(portugal.kind, "round");
  assert.deepEqual(portugal.gaps.map((gap) => [gap.kind, gap.at, gap.to, gap.nights]), [["ground", "LIS", "OPO", 5]]);
  assert.deepEqual(portugal.stays, ["LIS", "OPO"]);
  assert.equal(daytrip.kind, "round");
  assert.equal(daytrip.nights, 0);
  assert.equal(daytrip.gaps[0].kind, "stay", "a same-day turnaround is a visit, not a connection");
});

test("a night in the city before the next flight is a stay; a wait at the airport is a connection", () => {
  const archive = [
    leg("2024-06-01", "VIE", "ATH", "07:30", "11:15"), leg("2024-06-02", "ATH", "DUB", "10:00", "12:20"), leg("2024-06-06", "DUB", "VIE"),
    leg("2024-09-01", "VIE", "YVR", "23:30", "05:30", 1), leg("2024-09-02", "YVR", "SEA", "15:20", "17:30"), leg("2024-09-06", "SEA", "VIE", "12:00", "07:00", 1),
  ];
  const [west, south] = buildTrips(archive);
  assert.deepEqual(south.gaps.map((gap) => [gap.kind, gap.minutes]), [["stay", 1365], ["stay", 5620]]);
  assert.deepEqual(west.gaps.map((gap) => [gap.kind, gap.minutes]), [["connection", 590], ["stay", 5430]]);
});

test("a long silence between far-apart airports ends one trip and begins another", () => {
  const archive = [
    leg("2019-04-01", "VIE", "YVR"), leg("2019-06-01", "YVR", "ATH"),
    leg("2020-03-01", "DUB", "VIE"),
  ];
  assert.deepEqual(buildTrips(archive).reverse().map(shape), ["outbound VIE-YVR-ATH", "return DUB-VIE"]);
});

test("a student's log that starts with the flight out keeps the city they come back to as the first home", () => {
  const student = [
    leg("2022-09-10", "VIE", "YUL"), leg("2022-12-18", "YUL", "VIE"), leg("2023-01-06", "VIE", "YUL"),
    leg("2023-06-10", "YUL", "VIE"), leg("2023-07-20", "VIE", "YUL"), leg("2023-12-18", "YUL", "VIE"), leg("2024-01-06", "VIE", "YUL"),
  ];
  assert.deepEqual(residenceOf(student).homes.map((home) => home.code), ["VIE", "YUL"]);
  assert.equal(homeOn(student, "2022-10-01"), "YUL");
});

test("homes the reader gives replace the ones read from the flights", () => {
  const weekly = [];
  for (let week = 0; week < 45; week++) {
    const day = (offset) => new Date(Date.UTC(2024, 0, 1 + week * 7 + offset)).toISOString().slice(0, 10);
    weekly.push(leg(day(0), "VIE", "ATH"), leg(day(5), "ATH", "VIE"));
  }
  assert.equal(residenceOf(weekly).homes.at(-1).code, "ATH", "nights alone say Athens");
  const told = weekly.map((flight) => ({ ...flight, homes: ["VIE", "VIE"] }));
  assert.deepEqual(residenceOf(told).homes.map((home) => home.code), ["VIE"]);
  assert.ok(buildTrips(told).every((trip) => shape(trip) === "round VIE-ATH-VIE"));
});

test("a change of planes without a landing time is still a change", () => {
  const at = (date, hour) => Date.parse(`${date}T${hour}:00Z`);
  const archive = [
    { ...leg("2024-05-01", "VIE", "LIS", "06:00", ""), departAt: at("2024-05-01", "06:00") },
    { ...leg("2024-05-01", "LIS", "TFS", "13:00", ""), departAt: at("2024-05-01", "13:00") },
    { ...leg("2024-05-08", "TFS", "VIE", "13:00", ""), departAt: at("2024-05-08", "13:00") },
  ];
  assert.deepEqual(buildTrips(archive)[0].gaps.map((gap) => gap.kind), ["connection", "stay"]);
});

test("changing planes in a city is not a visit, even on a trip that stopped nowhere else", () => {
  const trips = buildTrips([
    leg("2025-01-10", "VIE", "DUB"), leg("2025-01-15", "DUB", "VIE"),
    // Away through Athens, and home through Athens with the way out not on record.
    leg("2025-03-01", "VIE", "ATH", "08:00", "11:00"), leg("2025-03-01", "ATH", "LIS", "13:00", "16:00"), leg("2025-03-08", "LIS", "VIE"),
    leg("2025-06-02", "OPO", "ATH", "08:00", "12:00"), leg("2025-06-02", "ATH", "VIE", "14:00", "16:00"),
    leg("2025-09-01", "VIE", "DUB"), leg("2025-09-05", "DUB", "VIE"),
  ]);
  assert.deepEqual([visitsOf(trips).get("ATH"), changesOf(trips).get("ATH")], [undefined, 2]);
  assert.deepEqual([visitsOf(trips).get("DUB"), changesOf(trips).get("DUB")], [2, undefined]);
  assert.equal(visitsOf(trips).get("LIS"), 1);
});

test("a city says which way its flights went, and when it was come to", () => {
  // Home in Vienna; Lisbon for a week and on to Dublin, then home by another way.
  const archive = [
    leg("2024-02-01", "VIE", "ATH"), leg("2024-02-05", "ATH", "VIE"),
    leg("2025-01-10", "VIE", "LIS"), leg("2025-01-17", "LIS", "DUB"),
    leg("2025-06-01", "VIE", "LIS"), leg("2025-06-04", "LIS", "VIE"),
  ];
  const trips = buildTrips(archive);
  const [toDublin] = connectionsOf(archive, "DUB");
  assert.deepEqual([toDublin.metro, toDublin.out, toDublin.back, toDublin.count], ["LIS", 0, 1, 1]);
  assert.deepEqual(connectionsOf(archive, "LIS").map((entry) => [entry.metro, entry.out, entry.back]), [["VIE", 1, 2], ["DUB", 1, 0]]);
  // A visit is one day however many flights it took, the day it began.
  assert.deepEqual(visitDays(trips, "LIS"), ["2025-01-10", "2025-06-01"]);
  assert.deepEqual(visitDays(trips, "DUB"), ["2025-01-17"]);
  // A trip that did not end where it began says its whole path.
  assert.equal(tripVia(trips.find((trip) => trip.start === "2025-01-10"), "en"), "VIE → LIS → DUB");
  assert.equal(tripVia(trips.find((trip) => trip.start === "2025-06-01"), "en"), "");
});

const untimed = (date, origin, destination, id) => ({ ...leg(date, origin, destination, "", ""), id });
const ids = (list) => list.map((flight) => flight.id);

test("flights are told in the order they left, even across the date line", () => {
  // Tokyo 17:00 lands in Honolulu that same morning; Honolulu 09:00 leaves after it.
  const tokyo = { ...leg("2025-06-10", "NRT", "HNL", "17:00", "05:30"), id: "NRT-HNL", departAt: Date.UTC(2025, 5, 10, 8) };
  const honolulu = { ...leg("2025-06-10", "HNL", "LAX", "09:00", "17:30"), id: "HNL-LAX", departAt: Date.UTC(2025, 5, 10, 19) };
  assert.deepEqual(ids(inOrder([honolulu, tokyo])), ["NRT-HNL", "HNL-LAX"]);
  // Just past midnight on the 1st, landing on the 31st, and on from there the same day.
  const newYear = { ...leg("2025-01-01", "NRT", "HNL", "00:05", "12:00", -1), id: "over", departAt: Date.UTC(2024, 11, 31, 15, 5) };
  const onward = { ...leg("2024-12-31", "HNL", "LAX", "15:00", "23:00"), id: "on", departAt: Date.UTC(2025, 0, 1, 1) };
  assert.deepEqual(ids(inOrder([onward, newYear])), ["over", "on"]);
  // One order, kept without the instants, as the public page has it.
  const told = numbered([honolulu, tokyo]).map((flight) => ({ ...flight, departAt: undefined }));
  assert.deepEqual(ids(inOrder(told.reverse())), ["NRT-HNL", "HNL-LAX"]);
});

test("a day with no times is put in the only order it could have been flown, whatever the ids", () => {
  for (const [a, b] of [["1", "2"], ["2", "1"]]) {
    const back = leg("2025-05-06", "LJG", "CKG");
    assert.deepEqual(ids(inOrder([back, untimed("2025-05-01", "KMG", "LJG", a), untimed("2025-05-01", "CKG", "KMG", b)])), [b, a, back.id]);
    // There and back in a day, at home before and after: one trip, not a flight home and another out.
    const archive = [leg("2025-02-01", "CKG", "TSN"), leg("2025-02-05", "TSN", "CKG"), untimed("2025-03-03", "CAN", "CKG", a), untimed("2025-03-03", "CKG", "CAN", b), leg("2025-04-01", "CKG", "TSN"), leg("2025-04-05", "TSN", "CKG")];
    assert.deepEqual(buildTrips(archive).map(shape), ["round CKG-TSN-CKG", "round CKG-CAN-CKG", "round CKG-TSN-CKG"]);
    // Only the way back without a time.
    const half = [untimed("2025-03-03", "CAN", "CKG", a), { ...leg("2025-03-03", "CKG", "CAN", "08:00", "10:00"), id: b }];
    assert.deepEqual(ids(inOrder(half)), [b, a]);
  }
});

test("two people's flights keep each one's own order, and a flight both took is told once", () => {
  const both = { ...untimed("2025-05-02", "KMG", "LJG", "both"), side: "both" };
  const mine = { ...untimed("2025-05-02", "CKG", "KMG", "z-mine"), side: "me" }, theirs = { ...untimed("2025-05-02", "LJG", "CAN", "a-theirs"), side: "them" };
  assert.deepEqual(ids(interleaved([both, mine], [theirs, both])), ["z-mine", "both", "a-theirs"]);
});

test("months without a flight, in a city with a train home, are neither a home nor a long stay", () => {
  const archive = [leg("2024-03-10", "CKG", "TSN"), leg("2025-03-10", "TSN", "CKG")];
  assert.equal(mainHome(archive), "CKG");
  const [back, out] = buildTrips(archive);
  assert.deepEqual([shape(out), shape(back)], ["outbound CKG-TSN", "return TSN-CKG"]);
  // Flights that leave from the new city are what says they live there.
  const moved = [leg("2024-01-10", "CKG", "TSN"), leg("2024-06-20", "TSN", "CAN"), leg("2024-06-25", "CAN", "TSN"), leg("2024-09-10", "TSN", "KMG"), leg("2024-09-14", "KMG", "TSN"), leg("2024-12-10", "TSN", "CAN"), leg("2024-12-14", "CAN", "TSN")];
  assert.equal(homeOn(moved, "2024-08-01"), "TSN");
  // Nobody takes the train home from across an ocean: a season there is a season there.
  const abroad = [leg("2024-01-10", "VIE", "YUL"), leg("2024-09-10", "YUL", "VIE")];
  assert.equal(homeOn(abroad, "2024-05-01"), "YUL");
});

test("a trip ends the day they got home, and getting home past midnight is no night more", () => {
  const nights = (...flights) => { const [trip] = buildTrips(flights); return [trip.end, trip.nights]; };
  assert.deepEqual(nights(leg("2025-07-18", "VIE", "LIS"), leg("2025-07-19", "LIS", "VIE", "21:00", "00:45", 1)), ["2025-07-19", 1]);
  assert.deepEqual(nights(leg("2025-07-18", "VIE", "LIS"), leg("2025-07-18", "LIS", "VIE", "21:00", "00:40", 1)), ["2025-07-18", 0]);
  assert.deepEqual(nights(leg("2025-03-15", "NRT", "LAX"), leg("2025-03-20", "LAX", "NRT", "11:00", "15:00", 1)), ["2025-03-21", 6]);
});

test("a trip over New Year is in both years, and each visit in the year it began", () => {
  const trips = buildTrips([leg("2023-12-29", "VIE", "LIS"), leg("2024-01-02", "LIS", "OPO"), leg("2024-01-04", "OPO", "VIE")]);
  assert.ok(inYear(trips[0], 2023) && inYear(trips[0], 2024) && !inYear(trips[0], 2025));
  assert.deepEqual([...visitsOf(trips, 2023).keys(), "|", ...visitsOf(trips, 2024).keys()], ["LIS", "|", "OPO"]);
});

test("going somewhere is staying there: not home, not where planes were changed", () => {
  const trips = buildTrips([leg("2025-05-01", "VIE", "LIS", "08:00", "10:00"), leg("2025-05-01", "LIS", "DUB", "12:00", "14:00"), leg("2025-05-08", "DUB", "VIE")]);
  assert.deepEqual(firstVisits(trips).map((coming) => coming.metro), ["DUB"]);
  assert.deepEqual(visitsIn(trips).map((coming) => [coming.metro, coming.date]), [["DUB", "2025-05-08".replace("08", "01")]]);
  assert.equal(tripFacts(trips[0], "en"), "7 nights · 3 legs");
  assert.equal(tripFacts(buildTrips([leg("2025-05-01", "VIE", "LIS")])[0], "en"), "One way");
  // A round trip begun from another city than home is as long as it was, and that city is no stop of it.
  const elsewhere = buildTrips([...["2025-01-05", "2025-02-05", "2025-03-05"].flatMap((day) => [leg(day, "VIE", "DUB"), leg(day.replace("-05", "-09"), "DUB", "VIE")]), leg("2025-05-01", "LIS", "TFS"), leg("2025-05-05", "TFS", "LIS"), leg("2025-06-05", "VIE", "DUB"), leg("2025-06-09", "DUB", "VIE")]);
  assert.equal(tripFacts(elsewhere.find((trip) => trip.start === "2025-05-01"), "en"), "4 nights · 2 legs");
});

test("saying one lived in Shenzhen, then Guangzhou, turns no holiday into a move", () => {
  const homes = ["SZX", "CAN"];
  const archive = [{ ...leg("2025-02-01", "SZX", "TSN"), homes }, { ...leg("2025-02-06", "TSN", "CAN"), homes: ["CAN", "CAN"] }];
  assert.deepEqual(buildTrips(archive).map(shape), ["round SZX-TSN-CAN"]);
});

test("a globe with flights on every side turns to the face that has most of them", () => {
  const vec = (lon, lat) => { const a = lon * Math.PI / 180, b = lat * Math.PI / 180; return [Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)]; };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // Someone in London who went once to Sydney and often around Europe and to New York.
  const often = [[-0.45, 51.47], [-73.78, 40.64], [2.55, 49.01], [8.57, 50.03], [2.08, 41.3], [55.36, 25.25]].map(([lon, lat]) => vec(lon, lat));
  const once = vec(151.18, -33.95), look = facing([...often, once]);
  assert.ok(Math.abs(Math.hypot(...look) - 1) < 1e-9);
  for (const point of often) assert.ok(dot(look, point) > 0.4, "the usual places face the reader");
  // Weight moves the view: told that Sydney is most of the flying, it goes there.
  assert.ok(dot(facing([...often, once], [1, 1, 1, 1, 1, 1, 40]), once) > 0.9);
  assert.deepEqual(facing([]), [0, 0, 1]);
});
