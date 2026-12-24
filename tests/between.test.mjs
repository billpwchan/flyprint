import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "rolldown";

const root = resolve(import.meta.dirname, "..");
const scratch = await mkdtemp(join(tmpdir(), "flyprint-between-"));
const entry = join(scratch, "entry.ts");
await writeFile(entry, `
export { registerAtlas } from ${JSON.stringify(join(root, "app/lib/atlas.ts"))};
export { storyOf, staysOf, placesByDay, kmBetweenCodes } from ${JSON.stringify(join(root, "app/lib/between.ts"))};
export { dayText } from ${JSON.stringify(join(root, "app/lib/residence.ts"))};
export { dayOf } from ${JSON.stringify(join(root, "app/lib/residence.ts"))};
export { strandsOf } from ${JSON.stringify(join(root, "app/components/pair/shape.ts"))};
`);
await build({ input: entry, platform: "node", output: { file: join(scratch, "between.mjs"), format: "esm" }, logLevel: "silent" });
const { registerAtlas, storyOf, staysOf, placesByDay, kmBetweenCodes, dayOf, strandsOf } = await import(pathToFileURL(join(scratch, "between.mjs")).href);
test.after(() => rm(scratch, { recursive: true, force: true }));

const at = { VIE: [16.570, 48.110], BTS: [17.213, 48.170], LIS: [-9.136, 38.774], ATH: [23.944, 37.936], DUB: [-6.270, 53.421], YVR: [-123.184, 49.195], YUL: [-73.741, 45.468] };
registerAtlas({ places: Object.fromEntries(Object.entries(at).map(([code, coordinates]) => [code, { city: [code, code, code], name: [code, code, code], country: "", coordinates }])), carriers: {}, countries: {} });

let serial = 0;
const leg = (date, origin, destination, more = {}) =>
  ({ id: `f${++serial}`, date, year: Number(date.slice(0, 4)), airline: "XX", flight: `XX${serial}`, origin, destination, depart: "10:00", arrive: "14:00", arrivalDayOffset: 0, durationMinutes: 240, timeSource: "recorded", km: 1000, ...more });
// Someone who lives in one place and goes away now and then.
const living = (home, ...trips) => trips.flatMap(([there, from, to, out = {}, back = {}]) => [leg(from, home, there, out), leg(to, there, home, back)]);
const TODAY = dayOf("2024-06-01");
const vienna = (...trips) => living("VIE", ["DUB", "2022-01-05", "2022-01-09"], ...trips, ["DUB", "2023-11-05", "2023-11-09"]);
const montreal = (...trips) => living("YUL", ["YVR", "2022-01-06", "2022-01-10"], ...trips, ["YVR", "2023-12-05", "2023-12-09"]);
const told = (story) => story.crossings.map((entry) => `${entry.kind} ${entry.code} ${entry.date} ${entry.days ?? entry.minutes ?? entry.times}`);

test("two visits to one city are the same days there, or a miss by days, or nothing", () => {
  assert.deepEqual(told(storyOf(vienna(["LIS", "2022-05-01", "2022-05-08"]), montreal(["LIS", "2022-05-05", "2022-05-12"]), TODAY)), ["same LIS 2022-05-05 3"]);
  const miss = storyOf(vienna(["LIS", "2022-05-01", "2022-05-08"]), montreal(["LIS", "2022-05-11", "2022-05-15"]), TODAY);
  assert.deepEqual(told(miss), ["miss LIS 2022-05-11 3"]);
  assert.equal(miss.crossings[0].first, "me");
  assert.deepEqual(told(storyOf(vienna(["LIS", "2022-05-01", "2022-05-08"]), montreal(["LIS", "2022-06-11", "2022-06-15"]), TODAY)), []);
});

test("one airport on one day counts by the clock, and never by a time that was guessed", () => {
  const mine = (more) => vienna(["LIS", "2022-05-01", "2022-05-08", { arrive: "12:00", ...more }]);
  const theirs = montreal(["LIS", "2022-04-20", "2022-05-01", {}, { depart: "13:20" }]);
  assert.deepEqual(told(storyOf(mine({}), theirs, TODAY)), ["airport LIS 2022-05-01 80"], "the miss of no days says the same thing and is left out");
  assert.equal(storyOf(mine({ timeSource: "estimated" }), theirs, TODAY).crossings[0].minutes, null);
  assert.ok(!told(storyOf(mine({ arrive: "05:00" }), theirs, TODAY)).some((entry) => entry.startsWith("airport")), "eight hours apart is not crossing");
});

test("going to the city the other lives in is a visit, counted once however often", () => {
  const story = storyOf(vienna(["YUL", "2022-05-01", "2022-05-08"], ["YUL", "2022-09-01", "2022-09-04"]), montreal(), TODAY);
  assert.deepEqual(told(story), ["visit YUL 2022-05-01 2"]);
  assert.equal(story.crossings[0].who, "me");
  assert.equal(story.first, null);
  assert.deepEqual(story.reunions, [], "without a flight together nothing says they were a pair");
});

test("a reunion is told by who flew to whom, only after two weeks apart and only when both were accounted for", () => {
  const both = (date, origin, destination) => leg(date, origin, destination, { side: "both" });
  const mine = [...vienna(["LIS", "2022-05-01", "2022-05-08"]).slice(0, 2), both("2022-05-01", "VIE", "LIS"), both("2022-05-08", "LIS", "VIE"), leg("2023-03-01", "VIE", "YUL"), leg("2023-03-10", "YUL", "VIE"), leg("2023-11-05", "VIE", "DUB"), leg("2023-11-09", "DUB", "VIE")];
  const theirs = [leg("2022-01-06", "YUL", "YVR"), leg("2022-01-10", "YVR", "YUL"), leg("2022-04-25", "YUL", "VIE"), both("2022-05-01", "VIE", "LIS"), both("2022-05-08", "LIS", "VIE"), leg("2022-05-12", "VIE", "YUL"), leg("2023-12-05", "YUL", "YVR"), leg("2023-12-09", "YVR", "YUL")];
  const story = storyOf(mine, theirs, TODAY);
  assert.equal(story.first, mine.find((flight) => flight.side === "both").id);
  assert.deepEqual(story.reunions.map(({ date, code, days, how, who }) => [date, code, days, how, who]), [["2023-03-01", "YUL", 293, "came", "me"]]);
  assert.deepEqual([story.farthest.mine, story.farthest.theirs, story.farthest.km], ["VIE", "YVR", 8526]);
});

test("leaving as the other lands is not being together, nor is passing through one airport hours apart", () => {
  const both = (date, origin, destination) => leg(date, origin, destination, { side: "both" });
  const trip = [both("2022-02-01", "VIE", "LIS"), both("2022-02-10", "LIS", "VIE")];
  const start = [...living("VIE", ["DUB", "2021-10-05", "2021-10-09"])];
  // Ben is home in Montreal from February, and lands in Vienna on the evening I left in the morning.
  const ben = (land) => [leg("2021-10-06", "YUL", "YVR"), leg("2021-10-10", "YVR", "YUL"), leg("2022-01-28", "YUL", "VIE"), ...trip, leg("2022-02-10", "VIE", "YUL", { depart: "20:00", arrive: "23:00" }), leg("2022-06-10", "YUL", "VIE", { arrive: land }), leg("2022-08-01", "VIE", "YUL")];
  const mine = (leave) => [...start, ...trip, leg("2022-06-10", "VIE", "DUB", { depart: leave }), leg("2022-07-20", "DUB", "VIE"), ...living("VIE", ["ATH", "2023-11-05", "2023-11-09"])];
  const days = (story) => story.reunions.map((entry) => [entry.date, entry.days, entry.how]);
  assert.deepEqual(days(storyOf(mine("10:00"), ben("23:00"), TODAY)), [["2022-07-20", 160, "home"]]);
  assert.deepEqual(days(storyOf(mine("21:00"), ben("09:00"), TODAY)), [["2022-06-10", 120, "came"], ["2022-07-20", 40, "home"]], "twelve hours in one city is");
  const via = (home, away, land, leave) => [leg("2022-06-10", home, "LIS", { arrive: land }), leg("2022-06-10", "LIS", away, { depart: leave, arrive: "23:30" }), leg("2022-06-20", away, home)];
  const transit = storyOf([...start, ...trip, ...via("VIE", "DUB", "05:00", "07:00")], [...ben("23:00").slice(0, 6), ...via("YUL", "ATH", "21:00", "22:30")], TODAY);
  assert.deepEqual(days(transit), []);
});

test("where a log ends is not a day someone left", () => {
  const mine = [...living("VIE", ["DUB", "2022-01-05", "2022-01-09"], ["ATH", "2022-08-05", "2022-08-09"]), leg("2023-06-01", "VIE", "LIS")];
  const story = storyOf(mine, montreal(["LIS", "2023-07-19", "2023-07-25"]), TODAY);
  assert.deepEqual(told(story), []);
  assert.equal(story.crossed, 0);
});

test("one long visit is one, though the one who lives there came and went", () => {
  const story = storyOf(vienna(["YUL", "2022-05-01", "2022-05-30"]), montreal(["YVR", "2022-05-05", "2022-05-08"], ["YVR", "2022-05-15", "2022-05-18"]), TODAY);
  assert.deepEqual(told(story), ["visit YUL 2022-05-01 1"]);
});

test("living in one city is told for the years both did, and a miss or a few shared days is not called a crossing", () => {
  const until = dayOf("2021-06-01");
  const stayed = living("VIE", ...[2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020].map((year) => ["DUB", `${year}-03-01`, `${year}-03-06`]));
  const moved = [...living("VIE", ["LIS", "2012-01-05", "2012-01-09"], ["LIS", "2012-06-05", "2012-06-09"]), leg("2013-01-05", "VIE", "YUL"),
    ...living("YUL", ...[2013, 2014, 2015, 2016, 2017, 2018].map((year) => ["YVR", `${year}-07-01`, `${year}-07-09`])), leg("2019-01-05", "YUL", "VIE"), ...living("VIE", ["ATH", "2019-09-01", "2019-09-08"], ["ATH", "2020-09-01", "2020-09-08"])];
  const periods = storyOf(stayed, moved, until).crossings.filter((entry) => entry.kind === "neighbours");
  assert.deepEqual(periods.map((entry) => [entry.date.slice(0, 7), entry.until.slice(0, 7)]), [["2012-03", "2013-01"], ["2019-01", "2021-06"]]);
  const miss = storyOf(vienna(["LIS", "2022-05-01", "2022-05-08"]), montreal(["LIS", "2022-05-11", "2022-05-15"]), TODAY);
  assert.deepEqual([miss.crossed, miss.met, miss.crossings.length], [0, false, 1]);
  assert.deepEqual([storyOf(vienna(), montreal(), TODAY).crossed, storyOf(vienna(), montreal(), TODAY).met], [0, false]);
});

test("days are claimed only while the flights account for them", () => {
  const code = (archive, day) => placesByDay(staysOf(archive, TODAY).map((stay) => [stay.code, stay.from, stay.to]), dayOf(day), dayOf(day))[0];
  const gap = [...living("VIE", ["DUB", "2022-01-05", "2022-01-09"]), leg("2022-05-01", "VIE", "LIS"), leg("2022-05-20", "ATH", "VIE"), ...living("VIE", ["DUB", "2022-08-05", "2022-08-09"])];
  assert.equal(code(gap, "2022-03-01"), "VIE");
  assert.equal(code(gap, "2022-05-10"), undefined, "left Lisbon by land, on a day nobody knows");
  const stopped = living("VIE", ["DUB", "2020-01-05", "2020-01-09"], ["LIS", "2020-03-05", "2020-03-09"]);
  assert.equal(code(stopped, "2020-12-01"), "VIE");
  assert.equal(code(stopped, "2023-12-01"), undefined, "a log that stopped says nothing about years later");
  assert.equal(kmBetweenCodes("VIE", "BTS"), 0, "near enough to live in one and fly from the other");
});

test("the strands join only after the first flight together, and break where a day is unknown", () => {
  const story = { from: dayOf("2022-01-01"), to: dayOf("2022-12-31") }, days = 365;
  const me = new Array(days).fill("VIE"), them = me.map((_, index) => index < 100 ? "YUL" : index < 200 ? "VIE" : index < 240 ? undefined : "VIE");
  const apart = strandsOf(story, me, them, story.to + 1), joined = strandsOf(story, me, them, story.from + 100);
  assert.equal(apart.joined, "");
  assert.ok(joined.joined.length > 0);
  assert.equal(joined.me.match(/M/g).length, 2, "one strand before the unknown days and one after");
  assert.doesNotMatch(joined.me + joined.them + joined.gap, /NaN|undefined/);
});
