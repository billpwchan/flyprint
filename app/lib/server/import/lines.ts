import { carrierNamed } from "../gazetteer";
import { cabinOf } from "./cabins";
import { dayOf, daysBetween, daysOf, otherDay, otherYearless, parseClock, parseDay, shiftDay, yearlessDay, type Days } from "./dates";
import { BOTH, CLOCK_AT, GROUND, isPlace, isTrain, NEXT_DAY, numbersIn, offIn, overland, ROUND, stopsOf, withoutCancelled, yearIn, type Read } from "./table";
import { blank, NOTE, type Candidate } from "./types";

// Flights written out by hand, one to a line, as people keep them in their
// notes: "2018年7月3日 CA1234", "7/3 国航1590 北京-成都 12A". Each line is
// taken apart, and a list is read here only when nothing much is left over;
// a ticket or a letter, whose lines say other things, is not one.

const DATES = [
  /(?:19|20)\d{2}\s*[-/.年]\s*\d{1,2}\s*[-/.月]\s*\d{1,2}\s*[日号號]?/,
  /(?<!\d)(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?!\d)/,
  /(?<!\d)\d{1,2}[/.-]\d{1,2}[/.-](?:(?:19|20)?\d{2}|\d)(?!\d)/,
  /(?<![a-z\d])\d{1,2}[\s-]*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?[\s-]*(?:(?:19|20)\d{2}(?!\d)|\d{2}(?![\da-z:]))/i,
  /(?<![a-z])(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*\d{1,2},?\s*(?:19|20)\d{2}(?!\d)/i,
  /(?<!\d)\d{1,2}\s*月\s*\d{1,2}\s*[日号號]?/,
  /(?<![a-z\d])\d{1,2}\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?![a-z])/i,
  /(?<![a-z])(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*\d{1,2}(?!\d)/i,
  /(?<![\d:])\d{1,2}[/.]\d{1,2}(?![\d:])/,
];
const HAN = "\\p{Script=Han}";
const CLOCKS = new RegExp(CLOCK_AT.source, "gi");
// An airline by name and a number, or a number with its code, wherever in the line.
const CODED = /(?<![A-Z0-9])(?:[A-Z]\d|\d[A-Z]|[A-Z]{2,3})\s?-?\s?\d{1,4}[A-Z]?(?![A-Z0-9])(?:次航班|次|航班)?/gi;
const NAMED = new RegExp(`(?:[${HAN}]{2,8}|[A-Z][A-Z ]{3,24}?)\\s?\\d{2,4}(?!\\d|\\s?[元块塊円圆圓%])(?:次航班|次|航班)?`, "iu");
const AIRCRAFT = /(?<![A-Z0-9])(?:(?:boeing|airbus|波音|空客|空中客车)\s?[AB]?|[AB])(?:3[0-8]\d|2[0-2]\d|7[0-8]\d)(?:-\d{1,3}[A-Z]{0,2}|\s?(?:neo|max)(?:\s?\d{1,2})?)?(?![A-Z0-9])/i;
const SEAT = /(?<![A-Z0-9])\d{1,2}[A-L](?![A-Z0-9])/i;
const CABIN = /(?:超级|超級|豪华|豪華|高端|特选|特選)?(?:经济|經濟|商务|商務|公务|公務|头等|頭等)[舱艙]?|\b(?<!by )(?:premium economy|economy|coach|business|first)(?: class)?\b/i;
const NOISE = /周[一二三四五六日天]|星期[一二三四五六日天]|週[一二三四五六日]|\b(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?\b|(?<!\p{L})(?:座位|出境|入境|航班(?:号|號|编号|編號)?)(?!\p{L})|\bseat\b|\bflight\b/giu;
const EDGES = /^[\s,，;；、|·:：()（）\-–—]+|[\s,，;；、|·:：()（）\-–—。.]+$/g;

// A train's number among the words; T2 beside a city is a terminal.
const TRAIN = /(?<![A-Z0-9])(?!C9[01]9(?!\d))([GDCKTZ]\d{1,4})\s?次?(?!\s?(?:航班|航站|航厦|航廈|候机|候機|terminal))(?![A-Z0-9])(?!\s?-?\s?\d)/gi;
const TERMINAL = /^T[1-5]$/i;
// "3.1-3.8", "3月1日至8日": the day back beside the day out.
const UNTIL = /\|\s*(?:-|–|—|~|～|至|到)\s*(\d{1,2}[/.]\d{1,2}|\d{1,2}\s*月\s*\d{1,2}\s*[日号號]?|\d{1,2}\s*[日号號]?)(?![\dA-Z:])/i;
// "上海飞东京，3.8回": the day back at the end.
const HOME = /(\d{1,2}[/.]\d{1,2}|\d{1,2}\s*月\s*\d{1,2}\s*[日号號]?)\s*(?:返程|回程|返回|飞回|飛回|回来|回來|回|返)(?!\p{L})/iu;
// A year said apart from the day: "2023年国庆 10/1".
const YEAR_SAID = [/(?<![A-Z\d])((?:19[5-9]|20[0-4])\d)\s*年(?!\s*\d)/i, /^\s*((?:19[5-9]|20[0-4])\d)(?=\s)/];

// A flight spoken of and not taken: "比飞机舒服", "机票太贵", "rather than fly".
const COMPARED = /(?:比|不如|没有?|沒有?|不想?|代替|\b(?:than|instead of|not|no))\s*(?:坐|乘|搭|买到|買到|taking|the|a|by|\s)*(?:飞机票?|飛機票?|机票|機票|航班|飞|飛|fly(?:ing)?|flights?|planes?)|(?:飞机票?|飛機票?|机票|機票|航班|\b(?:flights?|planes?))\s*(?:都|又|实在|實在|was|were|is|are|\s)*(?:太?贵|太?貴|卖完|賣完|售罄|没了|沒了|too expensive|expensive|sold out)/gi;
// From one place to another, said outright.
const LINKED = /[→⇒➔➡⟶✈>⇄↔⇋⇌~～—–/／|｜至到往去回飞飛转轉-]|\bto\b|\b[A-Z]{3}\s+[A-Z]{3}\b/;
type Line = { candidates: Candidate[]; short: string; whole: boolean; route: string };

// undated: a line without a day of its own, which the reader is asked for; above is the day of the line over it.
function readLine(text: string, source: string, days: Days, heading: string, undated?: { above: string }): Line | "ground" | null {
  const plain = text.normalize("NFKC").replace(/^\s*(?:[-•*·]|\d{1,3}[.)、](?!\d))\s*/, "");
  let left = ` ${plain} `;
  const cut = (found: string) => { left = left.replace(found, " | "); return found.trim(); };
  const take = (pattern: RegExp) => { const match = left.match(pattern); return match ? cut(match[0]) : ""; };
  const written = DATES.reduce((found, pattern) => found || take(pattern), "");
  let year = heading;
  if (written && !dayOf(written, days, "")) {
    const said = YEAR_SAID.map((pattern) => left.match(pattern)).find(Boolean);
    if (said) { year = said[1]; left = left.replace(said[0], " "); }
  }
  const date = dayOf(written, days, year), yearless = date ? "" : yearlessDay(written, days);
  if (undated ? !!written : !date && !yearless) return null;
  let round = ROUND.test(left) || BOTH.test(left);
  left = left.replace(ROUND, " | ");
  // A second date is the day it landed, or of a round trip the day back, or else a second flight.
  const home = left.match(HOME), until = home ?? left.match(UNTIL);
  if (home) round = true;
  if (until) cut(until[0]);
  const second = until?.[1] ?? DATES.slice(0, 6).reduce((found, pattern) => found || take(pattern), "");
  let landed = !second || !date ? "" : /^\d{1,2}\s*[日号號]?$/.test(second) ? parseDay(`${date.slice(0, 7)}-${second.match(/\d+/)![0].padStart(2, "0")}`) : dayOf(second, days, year || date.slice(0, 4)), back = "";
  if (until && landed && landed < date) landed = parseDay(`${Number(landed.slice(0, 4)) + 1}${landed.slice(4)}`);
  const yearlessBack = second && !date && round ? yearlessDay(second, days) : "";
  if (second && !yearlessBack) {
    const apart = date && landed ? daysBetween(date, landed) : -1;
    if (apart > 1 && apart < 200 || (home && apart >= 0)) { back = landed; landed = ""; } else if (![0, 1].includes(apart)) return null;
  }
  const clocks = left.match(CLOCKS) ?? [], next = left.match(NEXT_DAY);
  left = left.replace(CLOCKS, " | ").replace(NEXT_DAY, " ");
  const aircraft = take(AIRCRAFT);
  const coded = [...left.matchAll(CODED)].map((match) => match[0]).filter((found) => numbersIn(found).length), slashed = coded.length < 2 || /\/\s*$/.test(left.slice(0, left.indexOf(coded[1])));
  let numbers = coded.flatMap(numbersIn);
  for (const found of coded) cut(found);
  if (!coded.length) { const named = left.match(NAMED); numbers = named ? numbersIn(named[0].trim()) : []; if (named && numbers.length) cut(named[0]); }
  const trains = numbers.length ? [] : [...left.matchAll(TRAIN)].filter((found, _, all) => !TERMINAL.test(found[1]) || (all.length === 1 && /[\s|]/.test(left[found.index - 1])));
  for (const [found] of trains) cut(found);
  const seat = numbers.length || clocks.length ? take(SEAT) : "", cabin = take(CABIN);
  // What is left names the two ends, together or apart, and perhaps the airline again.
  const pieces = left.replace(NOISE, " ").split("|").map((piece) => piece.replace(EDGES, "")).filter((piece) => /[\p{L}\d]/u.test(piece));
  let stops: string[] | null = null;
  const over: string[] = [];
  for (const piece of pieces) {
    const run: ReturnType<typeof endsIn> = stops ? null : endsIn(piece);
    if (run) { stops = run.stops; if (run.rest) over.push(run.rest); } else over.push(piece);
  }
  if (!stops && over.length === 2 && over.every(isPlace)) stops = over.splice(0);
  // "北京 上海 和妈妈": the two ends among words of one's own.
  for (let at = 0; at < over.length && !stops; at++) {
    const words = over[at].split(/[\s,，、]+/), near = Math.min(words.length, 12);
    for (let length = near - 1 + Number(words.length > near); length > 0 && !stops; length--) for (let start = 0; start + length <= near && !stops; start++) {
      const run = endsIn(words.slice(start, start + length).join(" "));
      if (run) { stops = run.stops; over[at] = [...words.slice(0, start), run.rest, ...words.slice(start + length)].filter(Boolean).join(" "); }
    }
  }
  // Gone by train or by road: not a flight, though the way is written the same.
  // "Paris - Lyon, train": said with the last stop.
  const flown = /[飞飛]|航班|机票|機票|\b(?:fly|flew|flown|flights?|planes?)\b/i.test(text.replace(COMPARED, " ")), tagged = stops?.some((stop) => stop.split(/[,，]/).slice(1).some(overland));
  if (!numbers.length && (trains.some((found) => isTrain(found[1], stops ?? [])) || (!flown && GROUND.test(text) && (!stops || tagged || over.some(byLand))))) return "ground";
  if (coded.length && coded.every((found) => isTrain(found, stops ?? []))) return "ground";
  if (!numbers.length && !stops) return null;
  // Prose finds places in anything, "Went to see the museum"; a line of a list says little else.
  if (undated && (!stops || stops.some((stop) => /^[a-z]{3}$/i.test(stop) && stop !== stop.toUpperCase()) || over.join(" ").length > (/\p{Script=Han}/u.test(over.join("")) ? 16 : 30))) return null;
  // Out and back under two numbers, with both days; two days and one way say too little.
  round ||= !!back && numbers.length === 2;
  const returns = back || yearlessBack;
  // Two flights written out in full on one line, each with its number and its ends.
  const apart = numbers.length === 2 && stops?.length === 2 ? over.findIndex((piece) => { const run = endsIn(piece); return run?.stops.length === 2 && !run.rest; }) : -1;
  if (stops && stops.length === 2 && round && apart < 0) stops = [...stops, stops[0]];
  const ways = stops ? stops.slice(1).map((stop, at) => [stops![at], stop]) : [["", ""]];
  if (apart >= 0) ways.push(endsIn(over.splice(apart, 1)[0])!.stops);
  const legs = ways.length;
  if ((returns && !((round || apart >= 0) && legs === 2)) || (!slashed && numbers.length !== legs)) return null;
  // The airline named again beside its number says nothing new.
  const airline = over.find((piece) => carrierNamed(piece)) ?? "";
  const candidate = blank(source);
  // Words nobody asked for are kept as the reader's own, times that could be any of several among them.
  const timed = legs === 1 && clocks.length <= 2, words = over.filter((piece) => piece !== airline && withoutCancelled(piece).trim()), rest = [...words, ...(legs > 1 && seat ? [seat] : []), ...(timed ? [] : clocks.map((clock) => clock.trim()))].join(" ").slice(0, NOTE);
  Object.assign(candidate, { date, flight: numbers[0] ?? "", origin: ways[0][0], destination: ways[0][1], airline, seat: legs === 1 ? seat : "", cabin: cabinOf(cabin), aircraft, depart: timed ? parseClock(clocks[0]?.trim() ?? "") : "", arrive: timed ? parseClock(clocks[1]?.trim() ?? "") : "" });
  if (rest) candidate.note = rest;
  // A place in the words that is neither end: the number's route may not be the one they mean.
  if (!stops && words.some((piece) => piece.split(/[\s,，、]+/).some(isPlace))) candidate.sure = false;
  const off = offIn(over.filter((piece) => piece !== airline).join("，")) || (offIn(plain) && "perhaps");
  if (off) candidate.doubted = off;
  const other = date ? otherDay(written, days, year) : otherYearless(written, days);
  if (yearless) candidate.yearless = yearless;
  if (undated?.above) candidate.above = undated.above;
  if (other) candidate[date ? "other" : "yearlessOther"] = other;
  if (landed) candidate.arrivalDate = landed;
  else if (date && next && clocks.length === 2) candidate.arrivalDate = shiftDay(date, Number(next[1] ?? 1));
  // The flights after the first: their day is asked for, unless the line gives the day back.
  const others = Array.from({ length: legs - 1 }, (_, at): Candidate => ({ ...blank(source), date: back, ...(yearlessBack ? { yearless: yearlessBack } : {}), ...(returns || !(date || undated?.above) ? {} : { above: date || undated!.above }), flight: numbers.length === legs ? numbers[at + 1] : "", origin: ways[at + 1][0], destination: ways[at + 1][1], airline: numbers.length === legs ? "" : airline, cabin: candidate.cabin, status: candidate.status, ...(off ? { doubted: off } : {}) }));
  if (legs === 1 && numbers.length > 1) candidate.also = numbers.slice(1);
  // Written as a list is, with a few words of one's own in one place.
  const list = !!numbers.length && !!stops && words.length === 1 && !/[,，。;；:：请請]/.test(words[0]) && (/\p{Script=Han}/u.test(words[0]) ? words[0].length <= 24 && plain.includes(words[0]) : words[0].length <= 40 && plain.trim().endsWith(words[0]));
  return { candidates: [candidate, ...others], short: other ? written : "", whole: !rest || off === "off" || list, route: stops?.join(" ") ?? "" };
}

const GO = /\s*(?:[飞飛](?:往|到|回|去|抵)?|[去前]往|去到|回到|返回|[到至去回往返转轉经經])\s*|\s+to\s+/i;
// "PVG-NRT", "北京 成都", "从上海飞北京看展": the places in order, and what else was said beside them.
function endsIn(text: string): { stops: string[]; rest: string } | null {
  const run = stopsOf(text);
  if (run) return { stops: run, rest: "" };
  const parts = text.split(GO).map((part) => part.trim());
  if (parts.length > 1 && parts.length <= 5) {
    const [before, from = ""] = parts[0].match(/^(.*?)(?:从|從|由|自)\s*(.+)$/)?.slice(1) ?? ["", parts[0]];
    const ends = [from.replace(/(?:出发|出發|起飞|起飛)$/, "").trim(), ...parts.slice(1)], last = ends.at(-1)!;
    if (ends.slice(0, -1).every((part) => part && isPlace(part))) {
      if (last && isPlace(last)) return { stops: ends, rest: before.trim() };
      // The last place runs on into what was done there.
      if (/^\p{Script=Han}/u.test(last)) for (let length = Math.min(8, last.length - 1); length > 1; length--) {
        if (isPlace(last.slice(0, length))) return { stops: [...ends.slice(0, -1), last.slice(0, length)], rest: [before.trim(), last.slice(length).replace(EDGES, "")].filter(Boolean).join(" ") };
      }
    }
  }
  const cuts = text.split(/[\s,，、]+/).flatMap((_, at, words) => at ? [[words.slice(0, at).join(" "), words.slice(at).join(" ")]] : []);
  const pair = cuts.find((cut) => cut.every((part) => part.trim() && isPlace(part.trim())));
  return pair ? { stops: pair.map((part) => part.trim()), rest: "" } : null;
}

// The way they went, said alone or among words of one's own; "then train to Inverness" came after.
const byLand = (piece: string) => overland(piece) || piece.split(/[\s,，、]+/).some((word) => /\p{Script=Han}/u.test(word) && overland(word))
  || (new RegExp(`^(?:by\\s+|took\\s+(?:the\\s+|a\\s+)?|on\\s+the\\s+)?(?:${GROUND.source})`, "i").test(piece) && !/\p{Script=Han}|\b(?:to|airport)\b/iu.test(piece));
const placesIn = (line: string) => line.split(/[\s,，、\-–—→⇒➔➡⟶>/／~～|｜转轉]+/).filter((word) => word && isPlace(word)).length;

// known: the share of a list that gave a flight, whatever else it said; one line is none.
export function readLines(text: string, source: string): (Read & { left: string[]; known: number }) | null {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length || lines.length > 5000 || lines.some((line) => line.length > 240)) return null;
  const days = daysOf(lines.map((line) => DATES.map((pattern) => line.match(pattern)?.[0]).find(Boolean) ?? ""), text);
  const candidates: Candidate[] = [], left: string[] = [], ground: string[] = [];
  let year = "", whole = 0, read = 0, held = 0, open = "";
  const all: { line: string; heads: boolean; year: string; title?: boolean; unread?: boolean; found: ReturnType<typeof readLine> }[] = [];
  for (const line of lines) {
    // A year, or a word or two, on a line of its own heads the lines under it.
    const heads = line.length <= 14 && !/\d/.test(line.replace(/(?:19|20)\d{2}/, ""));
    if (heads) { year = yearIn(line) || year; all.push({ line, heads, year, found: null }); continue; }
    read++;
    const found = readLine(line, source, days, year);
    if (found) held++;
    // Two hundred lines in, and a day on fewer than one in three: a letter or a log of another kind.
    if (read >= 200 && held * 3 < read) return null;
    all.push({ line, heads, year, found });
  }
  // Lines without a day of their own: a flight whose day has to be asked for, or the heading of the lines
  // under it. Beside lines that give only a day and a number it may be the route of any of them, and which
  // is not for a rule to say: the model reads such a list, and without one the route is listed as unread.
  const flight = ({ found }: (typeof all)[number]) => found && found !== "ground" ? found : null;
  const dated = all.flatMap((one) => flight(one) ?? []), apart = dated.some((one) => !one.route);
  let above = "", routes = 0, under: Line | "ground" | null = null;
  // The flight each line stands over.
  const next = all.map(() => under);
  for (let at = all.length - 1; at >= 0; at--) { next[at] = under; under = all[at].found ?? under; }
  if (dated.length) for (const [at, one] of all.entries()) {
    if (one.found) { above = flight(one)?.candidates.at(-1)!.date || above; continue; }
    if (!LINKED.test(one.line) && one.line.search(CODED) < 0) continue;
    const said = readLine(one.line, source, days, "", { above });
    if (!said || (said === "ground" && one.heads && placesIn(one.line) < 2)) continue;
    if (said !== "ground" && !said.candidates.some((candidate) => candidate.flight)) {
      if (apart) { one.unread = true; routes++; if (one.heads) read++; continue; }
      const over = next[at];
      if (over && over !== "ground" && over.route === said.route) { one.title = true; if (!one.heads) read--; continue; }
    }
    one.found = said;
    held++;
    if (one.heads) read++;
  }
  for (const { line, heads, title, unread, found } of all) {
    if (!found) { if (title) continue; if (unread || heads ? unread || /[飞飛]|\p{L}\s*[→⇒➔➡⟶/／—–|=·…-]\uFE0F?\s*\p{L}/u.test(line) || placesIn(line) > 1 : /\d|[飞飛]|\b(?:fly|flew|flight)\b/i.test(line) || placesIn(line)) left.push(line); continue; }
    if (found === "ground") { ground.push(line); whole++; continue; }
    open ||= found.short;
    candidates.push(...found.candidates);
    if (found.whole) whole++;
  }
  return held ? { candidates, clean: whole / read, known: read > 1 ? (held + routes) / read : 0, open, headed: false, left, ground } : null;
}
