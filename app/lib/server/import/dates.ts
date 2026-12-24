// Dates and clock times as exports write them, to "YYYY-MM-DD" and "HH:MM".

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (value: number) => String(value).padStart(2, "0");

export function isDay(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1950 && year <= 2100 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const day = (year: number, month: number, date: number) => {
  const value = `${year}-${pad(month)}-${pad(date)}`;
  return isDay(value) ? value : "";
};

// Which way the short dates of one file are written, judged from all of them
// together: 18/7/3 with the year first, as Chinese notes have it, 3/7/2018 with
// the day first, 7/3/2018 with the month first. What cannot be a date one way
// settles it, and so does a log that only runs in order one way, or that says
// which logged flight a row is. "other" is the second reading where nothing
// settles it: the reader is asked. The same for 7/3 with its year elsewhere.
export type DayOrder = "dmy" | "mdy" | "ymd";
type Loose = "dmy" | "mdy";
export type Days = { order: DayOrder; other: DayOrder | ""; loose: Loose; looseOther: Loose | "" };
const SHORT = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{1,2})(?!\d)/;
export const YEARLESS = /^(?:(\d{1,2})\s*月\s*(\d{1,2})\s*[日号號]?|(\d{1,2})[/.-](\d{1,2})|(\d{1,2})\s*([a-z]{3})[a-z]*|([a-z]{3})[a-z]*\.?\s*(\d{1,2}))(?:$|[\s,(（])/i;
const HAN = /\p{Script=Han}/u, TRADITIONAL = /[東國飛機場廣灣倫紐約門聯龍羅蘭號時間與來經長濟馬達爾費舊華連島臺]/;

const parts = (value: string) => { const match = value.match(SHORT) ?? value.match(YEARLESS); return match ? match.slice(1) : []; };
const between = (list: number[]) => list.reduce((most, value) => Math.max(most, value), -Infinity) - list.reduce((least, value) => Math.min(least, value), Infinity);

// The orders that read the most of the list, best first; one alone is settled.
function readings<Order extends string>(orders: Order[], count: number, read: (at: number, order: Order) => string, told: (at: number) => string): Order[] {
  const latest = shiftDay(today(), 400);
  const all = new Map(orders.map((order) => [order, Array.from({ length: count }, (_, at) => { const day = read(at, order); return day > latest ? "" : day; })]));
  const best = (score: (days: string[]) => number, among: Order[]) => { const scores = among.map((order) => score(all.get(order)!)), most = Math.max(...scores); return { most, among: among.filter((_, at) => scores[at] === most) }; };
  const known = best((days) => days.filter((day, at) => day && day === told(at)).length, orders);
  if (known.most > 0) return known.among.slice(0, 1);
  const fitting = best((days) => days.filter(Boolean).length, orders).among;
  const apart = fitting.filter((order, at) => !fitting.slice(0, at).some((earlier) => all.get(earlier)!.every((day, row) => day === all.get(order)![row])));
  if (count < 4 || apart.length < 2) return apart;
  const steady = apart.filter((order) => { const days = all.get(order)!.filter(Boolean); let up = 0, down = 0; for (let at = 1; at < days.length; at++) { if (days[at] > days[at - 1]) up++; if (days[at] < days[at - 1]) down++; } return !up || !down; });
  if (steady.length !== 1) return apart;
  return apart.includes("ymd" as Order) ? [...steady, ...apart.filter((order) => order !== steady[0])] : steady;
}

// words: what else the file says, for the language it is written in. told: the
// day the log has for the flight a row names, where it names one.
export function daysOf(values: string[], words = "", told: string[] = []): Days {
  const rows = values.map((value, at) => ({ value: value.trim(), told: told[at] ?? "" }));
  const short = rows.filter((row) => SHORT.test(row.value)), loose = rows.filter((row) => !SHORT.test(row.value) && parts(row.value)[2]);
  const han = HAN.test(words);
  let among: DayOrder[] = han ? ["ymd", "dmy", "mdy"] : ["dmy", "mdy", "ymd"];
  if (short.length) {
    // Outside Chinese hardly anybody writes 19/05/13 for 2019: only where the other ways cannot read it.
    const reads = (order: DayOrder) => short.filter((row) => written(row.value, order)).length;
    if (!han && reads("ymd") <= Math.max(reads("dmy"), reads("mdy"))) among = ["dmy", "mdy"];
    // Where dates are written with dots, the day comes before the month.
    if (short.every((row) => /^\d{1,2}\./.test(row.value)) && short.some((row) => parseDay(row.value, "dmy"))) among = among.filter((order) => order !== "mdy");
    // The years of a log lie closer together than its days of the month; four dates are enough to tell.
    const enough = short.length >= 4, first = between(short.map((row) => Number(parts(row.value)[0]))), last = between(short.map((row) => Number(parts(row.value)[2]) % 100));
    const lead = first * 3 <= last && last > 0, trail = last * 3 <= first && first > 0;
    if (enough && lead && short.every((row) => written(row.value, "ymd"))) among = ["ymd"];
    if (enough && trail && short.some((row) => written(row.value, "dmy") || written(row.value, "mdy"))) among = among.filter((order) => order !== "ymd");
    among = readings(among, short.length, (at, order) => written(short[at].value, order), (at) => short[at].told);
  }
  let pairs: Loose[] = han ? ["mdy", "dmy"] : ["dmy", "mdy"];
  if (loose.length) {
    const ways = readings(pairs, loose.length, (at, order) => pairDay(loose[at].value, order, loose[at].told.slice(0, 4) || "2024"), (at) => loose[at].told);
    // Lines that can only be read opposite ways settle nothing between them.
    const only = (["dmy", "mdy"] as const).filter((order) => loose.some((row) => pairDay(row.value, order, "2024") && !pairDay(row.value, order === "dmy" ? "mdy" : "dmy", "2024")));
    pairs = only.length > 1 && ways.length === 1 ? [ways[0], ways[0] === "dmy" ? "mdy" : "dmy"] : ways;
    if (pairs.length > 1) {
      const full = short.length ? among.filter((order): order is Loose => order !== "ymd") : [];
      // Whoever writes the year first writes the month next; in the mainland 7/3 is the third of July.
      if (full.length) pairs = full;
      else if (short.length || rows.some((row) => /^\d{4}\D/.test(row.value)) || (han && !TRADITIONAL.test(words))) pairs = ["mdy"];
    } else if (among.length > 1 && !among.includes("ymd")) among = pairs;
  }
  return { order: among[0], other: short.length ? among[1] ?? "" : "", loose: pairs[0], looseOther: loose.length ? pairs[1] ?? "" : "" };
}
export const PLAIN: Days = { order: "dmy", other: "", loose: "dmy", looseOther: "" };

// Two digits of a year: 98 is 1998, 27 the year after this one.
const yearOf = (text: string) => { const year = Number(text); return year >= 100 ? year : year + (year <= new Date().getUTCFullYear() - 1999 ? 2000 : 1900); };
// A short date read one way, or "" where nobody would write it so: a year has two digits or four.
function written(value: string, order: DayOrder) {
  const [first, second, last] = parts(value);
  if (order === "ymd") return first.length === 2 && last.length <= 2 ? day(yearOf(first), Number(second), Number(last)) : "";
  if (last.length === 1) return "";
  return order === "mdy" ? day(yearOf(last), Number(first), Number(second)) : day(yearOf(last), Number(second), Number(first));
}
function pairDay(value: string, order: Loose, year: string) {
  const [, , first, second] = value.match(YEARLESS)!.slice(1);
  return order === "mdy" ? day(Number(year), Number(first), Number(second)) : day(Number(year), Number(second), Number(first));
}

// A day as one cell gives it, with the year from the heading over it when the
// cell leaves it out.
export function dayOf(text: string, days: Days, year: string) {
  const full = parseDay(text, days.order);
  if (full || !year) return full;
  const value = text.trim(), match = value.match(YEARLESS);
  if (!match) return "";
  if (match[1]) return parseDay(`${year}-${match[1]}-${match[2]}`);
  if (match[3]) return pairDay(value, days.loose, year) || pairDay(value, days.loose === "dmy" ? "mdy" : "dmy", year);
  return parseDay(match[5] ? `${match[5]} ${match[6]} ${year}` : `${match[7]} ${match[8]} ${year}`);
}
// The same cell read the other way, where nothing settled which is right.
export function otherDay(text: string, days: Days, year: string) {
  const value = text.trim();
  const other = SHORT.test(value) ? days.other && written(value, days.other) : days.looseOther && year && !parseDay(value, days.order) && value.match(YEARLESS)?.[3] ? pairDay(value, days.looseOther, year) : "";
  return other && other !== dayOf(text, days, year) ? other : "";
}
// "07-03" of a day whose year nobody wrote; the reader is asked for it.
export const yearlessDay = (text: string, days: Days) => parseDay(text, days.order) ? "" : dayOf(text, days, "2024").slice(5);
export const otherYearless = (text: string, days: Days) => parseDay(text, days.order) ? "" : otherDay(text, days, "2024").slice(5);

export function parseDay(raw: string, order: DayOrder = "dmy"): string {
  const value = raw.trim();
  if (!value) return "";
  let match = value.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/);
  if (match) return day(Number(match[1]), Number(match[2]), Number(match[3]));
  match = value.match(/^(\d{4})(\d{2})(\d{2})(?:T|$)/);
  if (match) return day(Number(match[1]), Number(match[2]), Number(match[3]));
  match = value.match(SHORT);
  if (match) return written(value, match[3].length === 1 ? "ymd" : order);
  match = value.match(/^(?:[a-z]{3,9},?\s+)?(\d{1,2})[\s-]*([a-z]{3})[a-z]*\.?,?[\s-]*(\d{4}|\d{2}\b)/i);
  if (match && MONTHS[match[2].toLowerCase()]) return day(yearOf(match[3]), MONTHS[match[2].toLowerCase()], Number(match[1]));
  match = value.match(/^(?:[a-z]{3,9},\s+)?([a-z]{3})[a-z]*\.?\s*(\d{1,2}),?\s*(\d{4})/i);
  if (match && MONTHS[match[1].toLowerCase()]) return day(Number(match[3]), MONTHS[match[1].toLowerCase()], Number(match[2]));
  // A spreadsheet serial: days since 1899-12-30.
  if (/^\d{5}(\.\d+)?$/.test(value)) {
    const serial = Number(value);
    if (serial > 18000 && serial < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10);
  }
  return "";
}

export function parseClock(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  // A time inside a date-time: "2019-07-01T10:30", "2019-07-01 10:30:00".
  const inside = value.match(/^\d{4}\D\d{1,2}\D\d{1,2}\D*?[T\s]\s*(\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?)/i);
  if (inside) return parseClock(inside[1]);
  // A spreadsheet fraction of a day, or a serial date with one.
  if (/^\d*\.\d+$/.test(value)) {
    const minutes = Math.round((Number(value) % 1) * 1440);
    return minutes >= 1440 ? "" : `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  }
  const match = value.match(/^(上午|下午|晚上|凌晨|中午)?\s*(\d{1,2})[:：.h](\d{2})(?::\d{2})?\s*([ap])?\.?m?\.?/i)
    ?? value.match(/^(上午|下午|晚上|凌晨|中午)?\s*(\d{2})(\d{2})()$/);
  if (!match) return "";
  let hour = Number(match[2]);
  const minute = Number(match[3]);
  const meridiem = match[4]?.toLowerCase();
  if ((meridiem === "p" || match[1] === "下午" || match[1] === "晚上") && hour < 12) hour += 12;
  if ((meridiem === "a" || match[1] === "凌晨") && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return "";
  return `${pad(hour)}:${pad(minute)}`;
}

// Hours and minutes in the air: "02:15:00", "2h 15m", "2小时15分", "135 min".
export function parseMinutes(raw: string): number {
  const value = raw.trim();
  const clock = value.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  const words = value.match(/^(?:(\d{1,2})\s*(?:h|hrs?|hours?|小时|小時|时))?\s*(?:(\d{1,3})\s*(?:m|mins?|minutes?|分钟?|分鐘?)?)?$/i);
  const minutes = clock ? Number(clock[1]) * 60 + Number(clock[2]) : words && words[1] ? Number(words[1]) * 60 + Number(words[2] ?? 0) : words && /[m分]/i.test(value) ? Number(words[2]) : 0;
  return minutes >= 10 && minutes < 24 * 60 ? minutes : 0;
}

// "2019-07-02T01:10" beside a departure on the first: the day of arrival.
export function dayOfDateTime(raw: string) {
  return /^\d{4}\D\d{1,2}\D\d{1,2}/.test(raw.trim()) ? parseDay(raw) : "";
}

export const shiftDay = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export const today = () => new Date().toISOString().slice(0, 10);

export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
