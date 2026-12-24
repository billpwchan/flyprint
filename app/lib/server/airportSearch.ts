import airportTable from "./airports.json";
import { airportCode, countryFor, iataOfIcao, placeFor } from "./gazetteer";
import { airportOfMetro, metroOf } from "../places";
import { served, traffic } from "./timetable";
import { EXONYMS } from "../exonyms";
import type { Names } from "../data";

// Airports by what a person types: a code, a city or an airport's name in
// any of the three languages. A city with several airports leads with the
// one most flown: the metro's own airport, else the one with the most flights.

export type AirportMatch = { code: string; city: Names; name: Names; country: string; countryName: Names };

type Entry = { code: string; cities: string[]; names: string[]; weight: number; service: boolean; match: AirportMatch };

// Air bases, heliports and fields no airline flies to keep their codes but are never what a city name means.
const SHARED = 50;
const NOT_SERVICE = /\b(air base|air force|afb|naval|army|military|heliport|airbase)\b/i;

// An airport's code before the one it has now. A ticket may carry it, so it is
// taken as typed, but its city offers the airport once, under today's code.
const OLD_CODES = new Set(["PBI", "TSE"]);

const table = airportTable as unknown as Record<string, string[]>;
const codes = Object.keys(table);

// One character written two ways in traditional Chinese.
const VARIANTS: Record<string, string> = { 溫: "温", 臺: "台", 衞: "衛", 峯: "峰", 裏: "裡", 啓: "啟", 羣: "群" };
// Letters no accent can be taken off.
const LETTERS: Record<string, string> = { ø: "o", ł: "l", đ: "d", ı: "i", ß: "ss", æ: "ae", œ: "oe" };
export const fold = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .replace(/[øłđıßæœ]/g, (letter) => LETTERS[letter])
  .replace(/[\s'’.,\-·・()（）]/g, "")
  .replace(/[溫臺衞峯裏啓羣]/g, (character) => VARIANTS[character])
  .replace(/(internationalairport|international|airport|國際機場|国际机场|機場|机场)$/u, "");

// "北京大兴" is also 大兴, as the board, the ticket and the border record say it.
const withoutCity = (name: string, city: string) => city && name.length > city.length + 1 && name.startsWith(city) ? [name, name.slice(city.length)] : [name];

let index: Entry[] | null = null;

function entries(): Entry[] {
  if (index) return index;
  const built: Entry[] = [];
  for (const code of codes) {
    const place = placeFor(code, false);
    if (!place) continue;
    const home = airportOfMetro(metroOf(code)) === code && metroOf(code) !== code;
    // A base airlines fly to as well (Charleston) is an airport like any other.
    const calls = traffic.get(code) ?? 0, service = served.has(code) && (calls >= SHARED || !NOT_SERVICE.test(place.name[2]));
    built.push({
      code,
      cities: OLD_CODES.has(code) ? [] : [...new Set([...place.city, ...(EXONYMS[code] ?? [])].map(fold).filter(Boolean))],
      names: OLD_CODES.has(code) ? [] : [...new Set([...place.name.flatMap((name, language) => withoutCity(fold(name), fold(place.city[language]))), fold(table[code][7] ?? "")].filter(Boolean))],
      weight: calls / 500 + (home ? 5 : 0) - (service ? 0 : 5),
      service,
      match: { code, city: place.city, name: place.name, country: place.country, countryName: countryFor(place.country) ?? [place.country, place.country, place.country] },
    });
  }
  return (index = built);
}

const HAN = /\p{Script=Han}/u;
const CHINESE = new Set(["CN", "HK", "MO", "TW"]);

function score(entry: Entry, value: string, upper: string) {
  if (entry.code === upper) return 1000;
  let best = 0;
  for (const city of entry.cities) {
    if (city === value) best = Math.max(best, 500);
    else if (city.startsWith(value)) best = Math.max(best, 300);
    else if (value.length >= 2 && city.includes(value)) best = Math.max(best, 120);
  }
  for (const name of entry.names) {
    if (name === value) best = Math.max(best, 480);
    else if (name.startsWith(value)) best = Math.max(best, 280);
    else if (value.length >= 2 && name.includes(value)) best = Math.max(best, 110);
  }
  // Of two cities written alike (丽水 is also Yeosu), Chinese means the Chinese one first.
  const near = best && HAN.test(value) && CHINESE.has(entry.match.country) ? 12 : 0;
  return best ? best + entry.weight + near : 0;
}

export function searchAirports(query: string, limit = 6): AirportMatch[] {
  const trimmed = query.trim().slice(0, 60);
  const value = fold(trimmed);
  if (!value) return [];
  const upper = trimmed.toUpperCase();
  const icao = /^[A-Z]{4}$/.test(upper) ? iataOfIcao(upper) : null;
  // A metro's own code (LON, TYO) lists its airports.
  const metro = /^[A-Z]{3}$/.test(upper) ? upper : null;
  const matches = entries()
    .map((entry) => ({ entry, score: entry.code === icao ? 900 : metro && metroOf(entry.code) === metro && entry.code !== metro ? 800 + entry.weight : score(entry, value, upper) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.code.localeCompare(b.entry.code))
    .slice(0, limit)
    .map((item) => item.entry.match);
  // A city and its airport in one breath, as a ticket has them: 台北桃园, 上海浦东T2, Tokyo Haneda.
  const together = matches.length ? null : cityAndAirport(trimmed.replace(/\s*T\s?\d[A-Z]?$/i, "").trim());
  return together ? entries().filter((entry) => entry.code === together).map((entry) => entry.match) : matches;
}

// What a typed field means, decided only where there is one answer: a code
// written in capitals (HKG, VHHH), a code in lower case that names no place
// (hkg), or a name that exactly one passenger airport in the world answers to,
// with nothing else even partly matching (希思罗, Heathrow, 香港). A city with
// several airports (London, Shanghai, Madrid), a name several countries share
// (Santiago, Lima) or a city spelled like a code (Nan) is the reader's to pick
// from the suggestions: which airport it was is part of the record.
export type Resolved = { code: string } | { ambiguous: true } | { unknown: true };

export function resolveAirport(text: string): Resolved {
  const typed = text.trim();
  const value = fold(typed);
  if (!value) return { unknown: true };
  const capitals = typed === typed.toUpperCase();
  const code = airportCode(typed);
  if (code && capitals && /^[A-Z]{3,4}$/.test(typed)) return { code };
  const upper = typed.toUpperCase();
  const found = entries()
    .map((entry) => ({ entry, score: score(entry, value, upper) }))
    .filter((item) => item.score > 0 && item.score < 900)
    .sort((a, b) => b.score - a.score);
  const named = found.filter((item) => item.score >= 480 && item.entry.service);
  if (code && /^[a-z]{3,4}$/i.test(typed)) return named.length ? { ambiguous: true } : { code };
  // One airport by its full name, and no other whose name starts the same way.
  if (named.length === 1 && !found.some((item) => item.entry !== named[0].entry && item.score >= 280)) return { code: named[0].entry.code };
  // Part of one airport's name and of no other, when that part says something:
  // Chinese characters, or five letters or more. A few letters are more likely
  // a code nobody knows: LIJ, before it was in the table, became Lijiang.
  const [only] = found;
  if (!named.length && found.length === 1 && only.entry.service && (/\p{Script=Han}/u.test(value) || value.length >= 5)) return { code: only.entry.code };
  if (found.length) return { ambiguous: true };
  const together = cityAndAirport(typed.replace(/\s*T\s?\d[A-Z]?$/i, "").trim());
  return together ? { code: together } : { unknown: true };
}

// An airport as a spreadsheet or a ticket writes it: everything the form
// takes, and also a city and its airport run together (上海浦东T2, Tokyo
// Haneda, New York JFK). Where a city has several, all of them come back, the
// busiest first, for the timetable or the reader to choose from.
export type Written = { code: string } | { among: string[] };
const written = new Map<string, Written>();

export function readAirport(text: string): Written {
  const raw = text.trim().slice(0, 160);
  if (!raw) return { among: [] };
  const known = written.get(raw);
  if (known) return known;
  const answer = readFresh(raw);
  if (written.size > 4000) written.clear();
  written.set(raw, answer);
  return answer;
}

function readFresh(raw: string): Written {
  const code = airportCode(raw);
  if (code) return { code };
  const typed = raw.replace(/\s*(?:航站楼|航站樓|terminal|候机楼)\s*\w?$/i, "").replace(/\s*T\s?\d[A-Z]?$/i, "").replace(/市$/, "").trim();
  // A country, a province or a note in brackets after the name.
  const bare = typed.replace(/\s*[(（[].*?[)）\]]\s*$/, "").trim();
  for (const name of new Set([typed, bare, bare.split(/\s*[,，]\s*/)[0]])) {
    if (!name) continue;
    const found = resolveAirport(name);
    if ("code" in found) return found;
    const together = cityAndAirport(name);
    if (together) return { code: together };
  }
  const upper = bare.toUpperCase();
  const front = bare.split(/\s*[,，]\s*/)[0];
  for (const text of new Set([bare, front])) {
    const value = fold(text);
    if (!value) continue;
    const ranked = entries()
      .map((entry) => ({ entry, score: /^[A-Z]{3}$/.test(upper) && metroOf(entry.code) === upper && entry.code !== upper ? 800 + entry.weight : score(entry, value, "") }))
      .filter((item) => item.entry.service)
      .sort((a, b) => b.score - a.score || a.entry.code.localeCompare(b.entry.code));
    const exact = ranked.filter((item) => item.score >= 480);
    // "Frankfurt" where the table says Frankfurt am Main: a whole word the
    // name begins with, long enough to say something.
    const close = exact.length || value.length < (HAN.test(value) ? 2 : 6) ? exact : ranked.filter((item) => item.score >= 280);
    if (close.length) return { among: close.slice(0, 8).map((item) => item.entry.code) };
  }
  return { among: [] };
}

// "上海浦东", "Tokyo Haneda", "New York JFK": the front names the city and the
// rest one airport of it.
function cityAndAirport(text: string): string | null {
  const cuts: [string, string][] = [];
  if (/\s/.test(text)) { const words = text.split(/[\s-]+/); for (let at = 1; at < words.length; at++) cuts.push([words.slice(0, at).join(" "), words.slice(at).join(" ")]); }
  else if (/\p{Script=Han}/u.test(text)) for (let at = 2; at < text.length - 1; at++) cuts.push([text.slice(0, at), text.slice(at)]);
  for (const [front, rest] of cuts) {
    const city = fold(front), name = fold(rest);
    if (!city || name.length < 2) continue;
    const served = entries().filter((entry) => entry.service && entry.cities.includes(city));
    if (!served.length) continue;
    const upper = rest.trim().toUpperCase();
    const hits = served.filter((entry) => entry.code === upper || entry.names.some((full) => full.includes(name)) || entry.cities.includes(name));
    if (hits.length === 1) return hits[0].code;
  }
  return null;
}
