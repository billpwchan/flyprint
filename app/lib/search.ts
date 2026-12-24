import { testsOf, type Test } from "./ask";
import type { Flight } from "./data";
import { EXONYMS } from "./exonyms";
import { localModel } from "./fleet";
import { airportName, carrierName, cityName, type Locale } from "./i18n";
import { countryName, countryOf, metroOf } from "./places";

const LOCALES: Locale[] = ["zh-Hans", "zh-Hant", "en"];

// Case, accents and spacing never decide a match: "sao paulo" finds São Paulo, "lh 731" finds LH731.
export const normalize = (value: string) => value.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[\s·・\-–—→>]+/g, "");
const words = (query: string) => query.trim().split(/[\s,，、]+/).filter(Boolean);

// Exact filters a link can put in the query, where a loose match would
// overcount: "type:A320" is not the A320neo, "airline:CA" is not Cathay.
// Places are metro codes: route:SHA/HKG in either order, city:SHA at either
// end, from:SHA and to:SHA at one.
// check:clash: the flights that cannot all be right.
const FIELD = /^(type|airline|route|city|from|to|check):(\S+)$/i;
export type Field = { name: "type" | "airline" | "route" | "city" | "from" | "to" | "check"; value: string };
export const fieldsOf = (query: string): Field[] => words(query).flatMap((word) => {
  const match = FIELD.exec(word);
  return match ? [{ name: match[1].toLowerCase() as Field["name"], value: match[2].toUpperCase() }] : [];
});
export const fieldWord = ({ name, value }: Field) => `${name}:${value}`;
// What the reader typed themselves, without the filters a link put there.
export const typedIn = (query: string) => query.split(/\s+/).filter((word) => !FIELD.test(word)).join(" ");
function fieldMatch(flight: Flight, { name, value }: Field) {
  if (name === "type") return (flight.aircraft?.icao ?? "").toUpperCase() === value;
  if (name === "airline") return flight.airline.toUpperCase() === value;
  if (name === "check") return !!flight.clash;
  const x = metroOf(flight.origin), y = metroOf(flight.destination);
  if (name === "from") return x === value;
  if (name === "to") return y === value;
  if (name === "city") return x === value || y === value;
  const [a, b] = value.split("/");
  return (x === a && y === b) || (x === b && y === a);
}

const plain = (query: string) => words(query).filter((word) => !FIELD.test(word) && normalize(word));
export const tokensOf = (query: string) => plain(query).map(normalize);

// A name over several cities, which none of them has for its own.
const REGIONS: [string[], string[]][] = [
  [["夏威夷", "Hawaii"], ["HNL", "OGG", "KOA", "LIH", "ITO"]], [["冲绳", "沖繩", "Okinawa"], ["OKA", "ISG", "MMY"]], [["北海道", "Hokkaido"], ["CTS", "HKD", "AKJ", "KUH", "OBO", "MMB", "OKD"]],
  [["海南"], ["HAK", "SYX", "BAR", "XYI"]], [["沙巴", "Sabah"], ["BKI", "TWU", "SDK"]], [["巴厘岛", "Bali"], ["DPS"]], [["长滩岛", "長灘島", "Boracay"], ["MPH", "KLO"]], [["西双版纳", "西雙版納"], ["JHG"]],
];
// "虹桥机场" is the airport the log calls 虹桥.
const bare = (token: string) => token.replace(/(?<=.)(?:国际|國際|international)?(?:机场|機場|airport)$/u, "");

function placeTerms(code: string) {
  const iso = countryOf(code);
  return [
    code,
    metroOf(code),
    ...LOCALES.flatMap((locale) => [cityName(code, locale), airportName(code, locale, ""), countryName(iso, locale)]),
    ...(EXONYMS[code] ?? []),
    ...REGIONS.flatMap(([names, codes]) => codes.includes(code) ? names : []),
  ];
}

const placeIndex = new Map<string, string>();
function placeHay(code: string) {
  let value = placeIndex.get(code);
  if (value === undefined) placeIndex.set(code, value = placeTerms(code).map(normalize).filter(Boolean).join("|"));
  return value;
}

// Which way the reader means, when they say so: "重庆→天津", "重庆到天津",
// "从重庆 2019", "到天津", "London to Paris", "from Tokyo". An end is taken as one
// only if it names a place in the list; the other words stay ordinary words.
const ARROW = /\s*(?:-+>|=+>|→|➔|＞|>)\s*|\s+[-–—~～]\s+/u;
const BETWEEN = /^(?:从|從)?(.+?)(?:飞往|飛往|飞到|飛到|到|飞|飛|[-–—~～])(.+)$/u;
const LEAVING = [/^(?:从|從)(.+?)(?:出发|出發|起飞|起飛|飞|飛)?$/u, /^(.+?)(?:出发|出發|起飞|起飛)$/u];
const REACHING = [/^(?:飞往|飛往|飞到|飛到|到|去|飞|飛)(.+)$/u, /^(.+?)(?:到达|到達|降落)$/u];
type Way = { from: string; to: string; rest: string };
function wayOf(query: string, names: (text: string) => boolean): Way | null {
  const list = (text: string) => text.trim().split(/[\s,，、]+/).filter(Boolean);
  // The longest run of words that names a place, from the start or up to the end.
  const lead = (all: string[]) => { for (let n = all.length; n > 0; n--) if (names(all.slice(0, n).join(" "))) return n; return 0; };
  const tail = (all: string[]) => { for (let n = all.length; n > 0; n--) if (names(all.slice(-n).join(" "))) return n; return 0; };
  const split = (left: string[], right: string[]): Way | null => {
    const a = tail(left), b = lead(right);
    if ((left.length && !a) || (right.length && !b) || (!a && !b)) return null;
    return { from: left.slice(left.length - a).join(" "), to: right.slice(0, b).join(" "), rest: [...left.slice(0, left.length - a), ...right.slice(b)].join(" ") };
  };
  const arrow = ARROW.exec(query);
  if (arrow) return split(list(query.slice(0, arrow.index)), list(query.slice(arrow.index + arrow[0].length)));
  const all = list(query), lower = all.map((word) => word.toLowerCase());
  const from = lower.indexOf("from"), to = lower.indexOf("to", from + 1);
  if (from >= 0) {
    const after = to > from ? all.slice(from + 1, to) : all.slice(from + 1), a = lead(after);
    const beyond = to > from ? all.slice(to + 1) : [], b = lead(beyond);
    if (a && (to < 0 || b)) return { from: after.slice(0, a).join(" "), to: beyond.slice(0, b).join(" "), rest: [...all.slice(0, from), ...after.slice(a), ...beyond.slice(b)].join(" ") };
  } else if (to >= 0) {
    const way = split(all.slice(0, to), all.slice(to + 1));
    if (way?.to) return way;
  }
  for (const [index, word] of all.entries()) {
    const rest = all.filter((_, other) => other !== index).join(" ");
    if (names(word)) continue;
    const both = BETWEEN.exec(word);
    if (both && names(both[1]) && names(both[2])) return { from: both[1], to: both[2], rest };
    for (const shape of LEAVING) { const end = shape.exec(word)?.[1]; if (end && names(end)) return { from: end, to: "", rest }; }
    for (const shape of REACHING) { const end = shape.exec(word)?.[1]; if (end && names(end)) return { from: "", to: end, rest }; }
  }
  return null;
}
const at = (code: string, end: string) => { const hay = placeHay(code); return hay.includes(end) || hay.includes(bare(end)); };

// The words of a query as they are looked for in these flights: "CA 1501" is one
// flight number, and what was typed without a space, "去年巴黎" or "深圳上海", comes
// apart where every piece finds something and the whole finds nothing.
function wordsIn(list: Flight[], query: string): string[] {
  const typed = plain(query), found: string[] = [];
  for (let index = 0; index < typed.length; index++) {
    const number = /^(?=.*[a-z])[a-z\d]{2}$/i.test(typed[index]) && /^\d{1,4}$/.test(typed[index + 1] ?? "") ? `${typed[index]}${typed[index + 1]}`.toUpperCase() : "";
    if (number && list.some((flight) => flight.flight === number)) { found.push(number); index++; } else found.push(typed[index]);
  }
  const finds = (word: string) => { const [test] = testsOf([word], written); return !!test && list.some(test); };
  const pieces = (word: string): string[] | null => {
    if (finds(word)) return [word];
    const letters = [...word];
    for (let at = letters.length - 2; at >= 2; at--) {
      const left = letters.slice(0, at).join("");
      const rest = finds(left) ? pieces(letters.slice(at).join("")) : null;
      if (rest) return [left, ...rest];
    }
    return null;
  };
  return found.flatMap((word) => word.length <= 24 && (/\p{Script=Han}/u.test(word) || /^(?:[a-z]{3,}(?:19|20)\d\d|(?:19|20)\d\d[a-z]{3,})$/i.test(word)) ? pieces(word) ?? [word] : [word]);
}

// The flights a query asks for, as a test on one flight; null asks for all.
function asked(list: Flight[], query: string): { flight: (flight: Flight) => boolean; words: string[]; exact: boolean } | null {
  const fields = fieldsOf(query), typed = typedIn(query);
  const codes = [...new Set(list.flatMap((flight) => [flight.origin, flight.destination]))];
  const way = typed.trim() ? wayOf(typed, (text) => { const end = normalize(text); return !!end && codes.some((code) => at(code, end)); }) : null;
  const from = way ? normalize(way.from) : "", to = way ? normalize(way.to) : "", words = wordsIn(list, way ? way.rest : typed), tests = testsOf(words, written);
  if (!fields.length && !way && !tests.length) return null;
  const flight = (one: Flight) => fields.every((field) => fieldMatch(one, field))
    && (!from || at(one.origin, from)) && (!to || at(one.destination, to))
    && tests.every((test) => test(one));
  return { flight, words, exact: !!fields.length || !!way };
}
// A word somewhere in what is written about a flight.
const written = (word: string): Test => {
  const token = normalize(word), short = bare(token), digits = /^\d{1,8}$/.test(token);
  // Of a day only its beginning, its month and day, or all of it with a short year: 1501 is not in 2015-01-12.
  return (flight) => { const hay = haystack(flight), day = flight.date.replace(/-/g, ""); return hay.includes(token) || hay.includes(short) || (digits && (day.startsWith(token) || (token.length === 4 && day.endsWith(token)) || (token.length === 6 && day.slice(2) === token))); };
};

const flightIndex = new WeakMap<Flight, string>();
function haystack(flight: Flight) {
  let value = flightIndex.get(flight);
  if (value === undefined) {
    const terms = [
      flight.flight,
      flight.airline,
      ...LOCALES.map((locale) => carrierName(flight.airline, locale)),
      flight.operation?.flight ?? "",
      ...placeTerms(flight.origin),
      ...placeTerms(flight.destination),
      flight.aircraft?.model ?? "",
      ...(flight.aircraft ? LOCALES.map((locale) => localModel(flight.aircraft!.model, locale)) : []),
      flight.aircraft?.icao ?? "",
      flight.aircraft?.registration ?? "",
      flight.note ?? "",
    ];
    // Fields are fenced so a token never matches across two of them.
    value = terms.map(normalize).filter(Boolean).join("|");
    flightIndex.set(flight, value);
  }
  return value;
}

export function searchFlights(list: Flight[], query: string) {
  const wanted = asked(list, query);
  return wanted ? list.filter(wanted.flight) : list;
}

// Cities whose names hold every token, so "札幌" offers the city itself above its flights.
export function searchCities(codes: Iterable<string>, query: string) {
  const tokens = tokensOf(query);
  if (!tokens.length) return [];
  const seen = new Set<string>();
  const matches: string[] = [];
  for (const code of codes) {
    const metro = metroOf(code);
    if (seen.has(metro)) continue;
    const hay = placeHay(code);
    if (tokens.every((token) => hay.includes(token) || hay.includes(bare(token)))) { seen.add(metro); matches.push(code); }
  }
  return matches;
}

// Trips whose places, flights or dates hold every word: "东京 2019", "CX 札幌".
export function searchTrips<T extends { id: string; flights: Flight[]; start: string; end: string }>(trips: T[], query: string) {
  const wanted = asked(trips.flatMap((trip) => trip.flights), query);
  if (!wanted) return trips;
  // One of its flights is what was asked for, or its flights hold every word between them.
  return trips.filter((trip) => {
    if (trip.flights.some(wanted.flight)) return true;
    if (wanted.exact) return false;
    return wanted.words.every((word) => trip.flights.some(testsOf([word], written)[0]) || [trip.start, trip.end].some((day) => day.includes(word)));
  });
}
