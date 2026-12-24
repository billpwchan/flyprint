import type { Flight } from "./data";

// What people type that is not written on a flight: an airline by the name
// everyone calls it, a month, a seat, a cabin. Each such word becomes a test
// of its own; any other word is looked for in the flight's text (search.ts).

// The short names, by IATA code. "南航" is China Southern and never Hainan,
// though 海南航空 holds the same two characters.
const NICKNAMES: Record<string, string[]> = {
  CA: ["国航", "國航"], MU: ["东航", "東航"], CZ: ["南航"], HU: ["海航"], MF: ["厦航", "廈航"], ZH: ["深航"], "3U": ["川航"], SC: ["山航"], FM: ["上航"],
  HO: ["吉祥"], "9C": ["春秋"], "8L": ["祥鹏", "祥鵬"], JD: ["首航", "首都航空"], GS: ["天航", "天津航空"], PN: ["西部航空"], EU: ["成航", "成都航空"], KY: ["昆航"], TV: ["藏航"],
  G5: ["华夏", "華夏"], KN: ["联航", "聯航", "中联航", "中聯航"], BK: ["奥凯", "奧凱"], KA: ["港龙", "港龍"], HX: ["港航"], UO: ["快运", "快運"], CX: ["国泰", "國泰"], NX: ["澳门航空", "澳門航空"],
  CI: ["华航", "華航"], BR: ["长荣", "長榮"], JX: ["星宇"], NH: ["全日空"], JL: ["日航"], MM: ["乐桃", "樂桃"], KE: ["大韩", "大韓"], OZ: ["韩亚", "韓亞"],
  SQ: ["新航"], TR: ["酷航"], MH: ["马航", "馬航"], TG: ["泰航"], VN: ["越航"], GA: ["印尼鹰航", "印尼鷹航"], EK: ["阿联酋航空", "阿聯酋航空"], QR: ["卡航"], TK: ["土航"],
  BA: ["英航"], AF: ["法航"], KL: ["荷航"], LH: ["汉莎", "漢莎", "德航"], LX: ["瑞航"], AY: ["芬航"], SK: ["北欧航空", "北歐航空"], SU: ["俄航"], UA: ["美联航", "美聯航"], AA: ["美航"], DL: ["达美", "達美"], AC: ["加航"], QF: ["澳航"], NZ: ["纽航", "紐航"],
};
const CALLED = new Map(Object.entries(NICKNAMES).flatMap(([code, names]) => names.map((name) => [name, code] as const)));

const CABINS: [RegExp, string][] = [
  [/^((?:超级|超級|豪华|豪華|特选|特選|高端)(?:经济|經濟)[舱艙]?|超经|超經|premium)$/i, "premium"], [/^(经济舱|經濟艙|economy)$/i, "economy"],
  [/^(公务舱?|公務艙?|商务舱?|商務艙?|business)$/i, "business"], [/^(头等舱?|頭等艙?|first)$/i, "first"],
];
const MAKERS: [RegExp, string][] = [[/^(空客|空中巴士)/, "airbus"], [/^波音/, "boeing"], [/^(商飞|商飛)/, "comac"], [/^(巴航工业|巴航工業)/, "embraer"], [/^(庞巴迪|龐巴迪)/, "bombardier"]];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthOf = (word: string) => { const at = MONTHS.findIndex((name) => name === word || (word.length === 3 && name.startsWith(word)) || (word === "sept" && name === "september")); return at < 0 ? 0 : at + 1; };
const two = (value: string | number) => String(value).padStart(2, "0");

export type Test = (flight: Flight) => boolean;
const dated = (year: string, month: string, day: string): Test => (flight) =>
  (!year || flight.date.startsWith(year)) && (!month || flight.date.slice(5, 7) === two(month)) && (!day || flight.date.slice(8, 10) === two(day));

// A day, a month or a year, as one word: 2019年6月18日, 6月, 2019/6, 2019.6.18, 去年.
function dayTest(word: string): Test | null {
  const han = /^(?:((?:19|20)\d{2})年)?(?:(\d{1,2})月(?:份|(\d{1,2})[日号號]?)?)?$/u.exec(word);
  if (han && (han[1] || han[2])) return dated(han[1] ?? "", han[2] ?? "", han[3] ?? "");
  const run = /^((?:19|20)\d{2})[/.-](\d{1,2})(?:[/.-](\d{1,2}))?$/.exec(word);
  if (run) return dated(run[1], run[2], run[3] ?? "");
  // "6/18", "18/6": a month and a day, whichever way they read.
  const pair = /^(\d{1,2})[/.-](\d{1,2})$/.exec(word);
  // "19-05" may be a year and a month as well.
  if (pair) { const [, a, b] = pair, ways = [dated("", a, b), dated("", b, a), ...(a.length === 2 && Number(a) > 12 ? [dated(`20${a}`, b, "")] : [])]; return (flight) => ways.some((way) => way(flight)); }
  const past = ["前年", "去年", "今年", "明年"].indexOf(word);
  return past < 0 ? null : dated(String(new Date().getFullYear() + past - 2), "", "");
}

// The tests a list of typed words comes to. text: whether a flight's own text
// holds a word, for what has no meaning of its own or may also be written there.
export function testsOf(words: string[], text: (word: string) => Test): Test[] {
  const tests: Test[] = [];
  const lower = words.map((word) => word.toLowerCase());
  // "18 June 2019", "June 2019", "Jun 18": a short month name needs a number beside it.
  const month = lower.findIndex((word) => monthOf(word) > 0 && (word.length > 3 || lower.some((other) => /^\d{1,2}$|^(19|20)\d{2}$/.test(other))));
  const day = month < 0 ? -1 : lower.findIndex((word) => /^\d{1,2}(st|nd|rd|th)?$/.test(word));
  for (const [index, word] of words.entries()) {
    if (index === month) { tests.push(dated("", String(monthOf(lower[index])), day < 0 ? "" : String(parseInt(lower[day], 10)))); continue; }
    if (index === day || (index && /^class$/i.test(word) && CABINS.some(([name]) => name.test(words[index - 1])))) continue;
    // "2019 05", "2019 05 01": a month and a day beside their year, or what else such a number may be.
    const place = /^\d{1,2}$/.test(word) ? [words[index - 1], words[index + 1]].some((near) => /^(?:19|20)\d{2}$/.test(near ?? "")) ? 5 : /^\d{1,2}$/.test(words[index - 1] ?? "") && /^(?:19|20)\d{2}$/.test(words[index - 2] ?? "") ? 8 : 0 : 0;
    if (place && Number(word) >= 1 && Number(word) <= (place === 5 ? 12 : 31)) { const other = text(word); tests.push((flight) => flight.date.slice(place, place + 2) === two(word) || other(flight)); continue; }
    const when = dayTest(word);
    if (when) { tests.push(when); continue; }
    const airline = CALLED.get(word);
    if (airline) { tests.push((flight) => flight.airline === airline || !!flight.operation?.flight.startsWith(airline)); continue; }
    const cabin = CABINS.find(([name]) => name.test(word))?.[1];
    if (cabin) { tests.push((flight) => flight.cabin === cabin); continue; }
    const maker = MAKERS.find(([name]) => name.test(word));
    if (maker) { const rest = word.replace(maker[0], ""), made = text(maker[1]), model = rest ? text(rest) : null; tests.push((flight) => made(flight) && (!model || model(flight))); continue; }
    // A seat only ever matches whole: 7A is not 37A. 9C is a seat and an airline.
    const seat = /^\d{1,2}[A-L]$/i.test(word) ? word.toUpperCase().replace(/^0/, "") : "";
    const found = text(word);
    tests.push(seat ? (flight) => flight.seat === seat || found(flight) : found);
  }
  return tests;
}
