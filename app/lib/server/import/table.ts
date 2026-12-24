import { airportCode, splitFlightNumber } from "../gazetteer";
import { readAirport } from "../airportSearch";
import { cabinOf } from "./cabins";
import { dayOrderOf, isDay, parseClock, parseDay, parseMinutes, shiftDay, swappedDay, type DayOrder } from "./dates";
import { blank, type Candidate } from "./types";

// Any table a person keeps their flights in. What a column holds is judged
// from its cells first and its heading second, so the headings may be in any
// wording or language, or missing: a column of dates is the date, a column of
// airports beside another is where the flight left from. Headings settle what
// cells cannot: which of two times is the departure, and what to leave alone.

export type Sheet = { title: string; rows: string[][] };
export type Read = {
  candidates: Candidate[];
  // Share of the rows that came out with a day and both ends.
  clean: number;
  // A date as written, when nothing says whether the day or the month is first.
  open: string;
  // Its headings give a place of departure and one of arrival.
  headed: boolean;
};

type Kind = "date" | "clock" | "moment" | "span" | "place" | "route" | "flight" | "airline" | "seat" | "cabin" | "aircraft" | "registration" | "duration" | "passenger" | "status";
type Side = "from" | "to";
type Hint = { kind?: Kind; side?: Side; skip?: boolean; later?: boolean };

const LATIN: [RegExp, Hint][] = [
  [/\b(distance|miles?|km|kms|price|cost|fare|amount|pnr|booking|reference|confirmation|record locator|ticket|terminal|gate|baggage|belt|notes?|comments?|remarks?|reason|purpose|trip|id|no|index|row|country|entfernung|preis|bemerkung|distancia|precio|prix)\b/, { skip: true }],
  [/\b(flight ?time|block ?time|air ?time|duration|flugzeit|flugdauer|dauer|duracion|duree|hours)\b/, { kind: "duration" }],
  [/\b(std|etd|atd)\b/, { kind: "clock", side: "from" }],
  [/\b(sta|eta|ata)\b/, { kind: "clock", side: "to" }],
  [/\b(route|routing|sector|segment|itinerary|leg|strecke|ruta|trajet|city ?pair)\b/, { kind: "route" }],
  [/\b(registration|reg|tail|tail ?(number|no)|kennzeichen|matricula|immatriculation)\b/, { kind: "registration" }],
  [/\b(aircraft|plane|equipment|equip|type|flugzeug|flugzeugtyp|avion|aeronave)\b/, { kind: "aircraft" }],
  [/\b(seat|sitz|sitzplatz|asiento|siege)\b/, { kind: "seat" }],
  [/\b(class|cabin|klasse|clase|classe)\b/, { kind: "cabin" }],
  [/\b(airline|carrier|operator|operated|fluggesellschaft|airline ?name|aerolinea|compagnie)\b/, { kind: "airline" }],
  [/\b(passenger|traveller|traveler|name|passagier|pasajero|passager)\b/, { kind: "passenger" }],
  [/\b(status|state|cancell?ed)\b/, { kind: "status" }],
];
const FROM = /\b(from|origin|orig|departure|departing|departs?|dep|von|abflug|abflugort|start|desde|origen|salida|provenance|partenza|takeoff|take off)\b/;
const TO = /\b(to|destination|dest|arrival|arriving|arrives?|arr|nach|ankunft|ankunftsort|ziel|destino|llegada|arrivee|arrivo|landing)\b/;
const DATE = /\b(date|day|datum|tag|fecha|dia|jour)\b/;
const CLOCK = /\b(time|zeit|uhrzeit|hora|heure|local)\b/;
const PLACE = /\b(airport|city|code|iata|icao|place|flughafen|ort|aeropuerto|ciudad|aeroport|ville)\b/;
const NUMBER = /\b(flight|flights|flight ?(number|no|num|nr)|flt|flug|flugnummer|vuelo|vol|number)\b/;

const HAN: [RegExp, Hint][] = [
  [/序号|序號|编号|編號|里程|距离|距離|公里|价|價|票款|金额|金額|费|費|备注|備註|備考|说明|航站|登机口|登機口|行李|票号|票號|订单|訂單|国家|國家|目的|用途/, { skip: true }],
  [/时长|時長|飞行时间|飛行時間|历时|耗时|所要/, { kind: "duration" }],
  [/航线|航線|航程|行程|区间|區間|路线|路線|航段|노선/, { kind: "route" }],
  [/注册|註冊|机号|機號|机尾|機尾|機体/, { kind: "registration" }],
  [/机型|機型|機種|机种|기종/, { kind: "aircraft" }],
  [/舱|艙|クラス|좌석등급/, { kind: "cabin" }],
  [/座|좌석/, { kind: "seat" }],
  [/航空公司|航司|承运|承運|航空会社|항공사/, { kind: "airline" }],
  [/乘机人|乘機人|姓名|旅客|乘客|搭乗者/, { kind: "passenger" }],
  [/状态|狀態/, { kind: "status" }],
];
const FROM_HAN = /出发|出發|起飞|起飛|始发|始發|离港|離港|起点|起點|出発|출발/;
const TO_HAN = /到达|到達|抵达|抵達|降落|目的地|终点|終點|到着|落地|도착/;

export function hintOf(heading: string): Hint {
  const text = heading.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/([a-z])([\s_./#-]+)/g, "$1 ").replace(/[()（）:：]/g, " ").trim();
  if (!text || text.length > 40) return {};
  const later = /\bactual\b|实际|實際|実際/.test(text) || undefined;
  if (/[㐀-鿿぀-ヿ가-힯]/u.test(text)) {
    const side = TO_HAN.test(text) ? "to" : FROM_HAN.test(text) ? "from" : undefined;
    if (/日期|日付|日子|날짜|[乘搭]\S*日$|[发發飞飛达達]日/.test(text)) return { kind: "date", side, later };
    if (side && /时间|時間|时刻|時刻|시간/.test(text)) return { kind: "clock", side, later };
    for (const [pattern, hint] of HAN) if (pattern.test(text) && !(side && /目的/.test(text))) return { ...hint, later };
    if (side) return { side, later, ...(/机场|機場|城市|空港|地$|地点|三字码/.test(text) ? { kind: "place" as const } : {}) };
    if (/航班|便名|班次|편명/.test(text)) return { kind: "flight" };
    if (/起降|时间|時間|时刻|時刻/.test(text)) return { kind: "clock" };
    if (/机场|機場|城市/.test(text)) return { kind: "place" };
    return {};
  }
  const side = FROM.test(text) ? "from" : TO.test(text) ? "to" : undefined;
  if (side && PLACE.test(text)) return { kind: "place", side, later };
  if (DATE.test(text)) return { kind: "date", side, later };
  if (side && CLOCK.test(text)) return { kind: "clock", side, later };
  if (NUMBER.test(text) && !/time/.test(text)) return { kind: "flight" };
  for (const [pattern, hint] of LATIN) if (pattern.test(text)) return { ...hint, later };
  if (side) return { side, later };
  if (CLOCK.test(text)) return { kind: "clock" };
  if (PLACE.test(text)) return { kind: "place" };
  return {};
}

const CLOCK_AT = /(?:上午|下午|晚上|凌晨|中午|早上)?\s*\d{1,2}[:：]\d{2}(?::\d{2})?\s*(?:[ap]\.?m\b\.?)?/i;
const SPAN = new RegExp(`^(${CLOCK_AT.source})\\s*(?:-|–|—|~|～|→|至|到)+\\s*(${CLOCK_AT.source}.*)$`, "i");
const NEXT_DAY = /\+\s*([12])|次日|翌日|第二天|隔天|next day/i;
const YEARLESS = /^(?:(\d{1,2})\s*月\s*(\d{1,2})\s*[日号號]?|(\d{1,2})[/.-](\d{1,2})|(\d{1,2})\s*([a-z]{3})[a-z]*|([a-z]{3})[a-z]*\.?\s*(\d{1,2}))(?:$|[\s,(（])/i;
const YEAR = /(?<!\d)(19[5-9]\d|20\d{2})(?!\d)/;

// A day as one cell gives it, with the year from the heading over it when the
// cell leaves it out.
function dayOf(text: string, order: DayOrder, year: string) {
  const full = parseDay(text, order);
  if (full || !year) return full;
  const match = text.trim().match(YEARLESS);
  if (!match) return "";
  if (match[1]) return parseDay(`${year}-${match[1]}-${match[2]}`);
  if (match[3]) return parseDay(`${match[3]}/${match[4]}/${year}`, order);
  return parseDay(match[5] ? `${match[5]} ${match[6]} ${year}` : `${match[7]} ${match[8]} ${year}`);
}

const dated = (text: string) => !!parseDay(text) || !!parseDay(text, "mdy") || (YEARLESS.test(text) && !CLOCK_AT.test(text) && /月|[a-z]/i.test(text));
// The time in a cell that may hold a date as well.
function clockIn(text: string) {
  const at = text.match(CLOCK_AT);
  return at ? parseClock(at[0]) : /^\d*\.\d+$/.test(text.trim()) ? parseClock(text) : "";
}

const JOINTS = /\s*(?:→|⇒|➔|✈️?|->|=>|—+|–|~|～|至|⇄|↔)\s*|\s+(?:-|to|nach)\s+|\s*[-/>]\s*/i;
// "PVG-NRT", "上海浦东 → 东京成田", "PVG-HKG-LHR": the airports in order.
export function stopsOf(text: string): string[] | null {
  const parts = text.trim().split(JOINTS).map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 5) {
    const run = text.trim().match(/^([A-Z]{3})([A-Z]{3})$/);
    return run && airportCode(run[1]) && airportCode(run[2]) ? [run[1], run[2]] : null;
  }
  return parts.every(isPlace) ? parts : null;
}
const isPlace = (text: string) => { const found = readAirport(text); return "code" in found || found.among.length > 0; };

const NUMBER_IN = /(?<![A-Z0-9])([A-Z]\d|\d[A-Z]|[A-Z]{2,3})\s?-?\s?0*(\d{1,4}[A-Z]?)(?![A-Z0-9])/g;
// "CA1501/UA7589" is one flight under two numbers; "CX365 / CX251" beside
// three airports is two flights. Which one it is, the caller knows.
export const numbersIn = (text: string) => [...text.toUpperCase().matchAll(NUMBER_IN)].map((match) => `${match[1]}${match[2]}`).filter((number) => !!splitFlightNumber(number));

const SEAT = /^\d{1,2}\s?[A-L]$/i;
const TAIL = /^(?:[A-Z]{1,2}-[A-Z0-9]{3,5}|N\d{1,5}[A-Z]{0,2}|JA\d{2,4}[A-Z]{0,2}|HL\d{4})$/;

function kindOf(text: string): Kind | "serial" | "number" | "" {
  if (!text) return "";
  if (/^\d{5}(\.\d+)?$/.test(text)) return "serial";
  if (SPAN.test(text)) return "span";
  if (dated(text)) return CLOCK_AT.test(text) ? "moment" : "date";
  if (new RegExp(`^${CLOCK_AT.source}`, "i").test(text) || /^0?\.\d{3,}$/.test(text)) return "clock";
  if (/^[\d.,]+$/.test(text)) return "number";
  if (TAIL.test(text)) return "registration";
  if (SEAT.test(text)) return "seat";
  if (/^\d+\s*(?:h|小时|小時)/i.test(text) && parseMinutes(text)) return "duration";
  if (numbersIn(text).length && text.length <= 40) return "flight";
  if (/舱|艙|economy|business|first class/i.test(text) && cabinOf(text)) return "cabin";
  if (isPlace(text)) return "place";
  if (stopsOf(text)) return "route";
  return "";
}

const cellAt = (row: string[], position: number | undefined) => (position === undefined ? "" : row[position] ?? "").trim();
const CANCELLED = /取消|退票|已退|cancel/i;

type Layout = { header: number; hints: Hint[]; kinds: Map<number, Kind> };

// The heading row, if there is one: words that say what a column is, and
// nothing that reads as data. Titles and notes may stand above it.
function layoutOf(rows: string[][]): Layout {
  let header = -1, most = 1;
  for (let at = 0; at < Math.min(12, rows.length); at++) {
    const cells = rows[at].filter((text) => text.trim());
    if (cells.some((text) => { const kind = kindOf(text.trim()); return kind && kind !== "number" && kind !== "place" && kind !== "cabin"; })) { if (header >= 0) break; continue; }
    const named = cells.filter((text) => { const hint = hintOf(text); return hint.kind || hint.side; }).length;
    if (named > most) { most = named; header = at; }
  }
  const width = Math.max(0, ...rows.map((row) => row.length));
  const hints = Array.from({ length: width }, (_, column) => header < 0 ? {} : hintOf(rows[header][column] ?? ""));
  const kinds = new Map<number, Kind>();
  const body = rows.slice(header + 1);
  const step = Math.max(1, Math.floor(body.length / 120));
  const sample = body.filter((_, at) => at % step === 0);
  for (let column = 0; column < width; column++) {
    const hint = hints[column];
    if (hint.skip) continue;
    const counts = new Map<string, number>();
    let filled = 0;
    for (const row of sample) {
      const text = cellAt(row, column);
      if (!text) continue;
      filled++;
      const kind = kindOf(text);
      if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
    if (!filled) continue;
    const share = (...of: string[]) => of.reduce((sum, kind) => sum + (counts.get(kind) ?? 0), 0) / filled;
    // A heading that names the thing outright is believed for what cells
    // cannot show, and for the rest only when the cells agree with it.
    if (hint.kind === "date") { if (share("moment") > 0.5) kinds.set(column, "moment"); else if (share("date", "serial", "moment", "number") > 0.4) kinds.set(column, "date"); continue; }
    if (hint.kind === "clock") {
      if (share("span") > 0.5) kinds.set(column, "span");
      else if (share("moment") > 0.5) kinds.set(column, "moment");
      else if (share("clock", "number", "serial") > 0.4) kinds.set(column, "clock");
      continue;
    }
    if (hint.kind === "place") { if (share("place", "flight") > 0.2) kinds.set(column, "place"); continue; }
    if (hint.kind === "route") { if (share("route") > 0.3) kinds.set(column, "route"); continue; }
    if (hint.kind) { kinds.set(column, hint.kind); continue; }
    const [top] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [""];
    if (!top || share(top) < 0.5) continue;
    if (top === "serial") { if (hint.side || share("serial") === 1) kinds.set(column, "date"); continue; }
    if (top === "number") continue;
    kinds.set(column, top as Kind);
  }
  return { header, hints, kinds };
}

export function readRows(sheets: Sheet[], source: string): Read | null {
  const read = sheets.map((sheet) => readSheet(sheet, source)).filter((sheet) => sheet !== null);
  if (!read.length) return null;
  const candidates = read.flatMap((sheet) => sheet.candidates);
  if (!candidates.length) return null;
  return { candidates, clean: read.reduce((sum, sheet) => sum + sheet.clean * sheet.candidates.length, 0) / candidates.length, open: read.find((sheet) => sheet.open)?.open ?? "", headed: read.some((sheet) => sheet.headed) };
}

function readSheet({ title, rows }: Sheet, source: string): Read | null {
  if (!rows.length) return null;
  const { header, hints, kinds } = layoutOf(rows);
  const columns = (kind: Kind, side?: Side) => [...kinds].filter(([column, found]) => found === kind && (side === undefined || hints[column].side === side)).map(([column]) => column).sort((a, b) => Number(!!hints[a].later) - Number(!!hints[b].later) || a - b);
  const pick = (kind: Kind) => columns(kind)[0] as number | undefined;

  // Two columns of one kind, told apart by their headings, else by order.
  const pair = (kind: Kind): [number[], number[]] => {
    const from = columns(kind, "from"), to = columns(kind, "to");
    const loose = columns(kind).filter((column) => !hints[column].side);
    if (!from.length && loose.length) from.push(loose.shift()!);
    if (!to.length && loose.length) to.push(loose.shift()!);
    return [from, to];
  };
  const [placesFrom, placesTo] = pair("place");
  const [clocksFrom, clocksTo] = pair("clock");
  const [momentsFrom, momentsTo] = pair("moment");
  const dates = columns("date").filter((column) => hints[column].side !== "to");
  const arrivalDates = columns("date", "to");
  if (!dates.length && !momentsFrom.length && arrivalDates.length) dates.push(arrivalDates.shift()!);
  const day = dates.find((column) => hints[column].kind === "date") ?? dates[0] ?? momentsFrom[0];
  const route = pick("route"), number = pick("flight"), span = pick("span");
  if (day === undefined || (number === undefined && route === undefined && !(placesFrom.length && placesTo.length))) return null;

  const body = rows.slice(header + 1);
  const { order, open } = dayOrderOf(body.map((row) => cellAt(row, day)));
  let year = [title, ...rows.slice(0, Math.max(0, header)).flat()].map((text) => text.match(YEAR)?.[1]).find(Boolean) ?? "";
  let last = "";
  let example = "";
  const candidates: Candidate[] = [];
  let whole = 0;
  for (const row of body) {
    const filled = row.filter((text) => text.trim());
    // A year on a line of its own heads the rows under it.
    if (filled.length === 1 && YEAR.test(filled[0]) && filled[0].trim().length <= 12 && !parseDay(filled[0])) { year = filled[0].match(YEAR)![1]; continue; }
    const written = cellAt(row, day);
    let stops = route === undefined ? null : stopsOf(cellAt(row, route));
    const best = (among: number[]) => { const texts = among.map((column) => cellAt(row, column)).filter(Boolean); return texts.find((text) => "code" in readAirport(text)) ?? texts.find(isPlace) ?? texts[0] ?? ""; };
    if (!stops) {
      const from = best(placesFrom), to = best(placesTo);
      // One column that holds "PVG-NRT" though its neighbours do not.
      stops = [from, to];
    }
    const numberText = cellAt(row, number);
    const numbers = numbersIn(numberText);
    const flight = numbers[0] ?? (/^\d{1,4}[A-Z]?$/i.test(numberText) ? numberText : "");
    const given = dayOf(written, order, year);
    // Totals, notes and headings repeated down the page say neither a day nor a flight.
    if (!given && !flight) continue;
    if (!given && written && hintOf(written).kind === "date") continue;
    if (given && !flight && !stops[0] && !stops[1]) continue;
    const date = given || (written ? "" : last);
    if (given) last = given;

    const candidate = blank(source);
    candidate.date = date;
    if (!given && date) candidate.sure = false;
    const other = open && /^\d{1,2}[/.-]\d{1,2}[/.-]/.test(written) ? swappedDay(date) : "";
    if (other) { candidate.other = other; example ||= written; }
    candidate.flight = flight;
    candidate.airline = cellAt(row, pick("airline"));
    const spanned = span === undefined ? null : cellAt(row, span).match(SPAN);
    const leaving = momentsFrom.length ? cellAt(row, momentsFrom[0]) : "";
    const landing = momentsTo.length ? cellAt(row, momentsTo[0]) : "";
    const clockOf = (among: number[]) => { const text = among.map((column) => cellAt(row, column)).find(Boolean) ?? ""; return { text, clock: clockIn(text) || parseClock(text) }; };
    const up = clockOf(clocksFrom), down = clockOf(clocksTo);
    candidate.depart = spanned ? parseClock(spanned[1]) : up.clock || clockIn(leaving) || (dated(written) ? clockIn(written) : "");
    candidate.arrive = spanned ? parseClock(spanned[2]) : down.clock || clockIn(landing);
    const next = (spanned?.[2] ?? (down.text || landing)).match(NEXT_DAY);
    candidate.arrivalDate = (arrivalDates.length ? dayOf(cellAt(row, arrivalDates[0]), order, year) : "") || (landing ? dayOf(landing, order, year) : "") || (next && isDay(date) ? shiftDay(date, Number(next[1] ?? 1)) : "");
    candidate.minutes = parseMinutes(cellAt(row, pick("duration")));
    candidate.seat = cellAt(row, pick("seat"));
    candidate.cabin = cabinOf(cellAt(row, pick("cabin")));
    candidate.aircraft = cellAt(row, pick("aircraft"));
    candidate.registration = cellAt(row, pick("registration"));
    candidate.passenger = cellAt(row, pick("passenger"));
    const status = pick("status");
    if (status !== undefined && (CANCELLED.test(cellAt(row, status)) || (/cancel/i.test(rows[header]?.[status] ?? "") && /^(true|yes|y|1|是)$/i.test(cellAt(row, status))))) candidate.status = "cancelled";

    // A ticket with a change on the way is one flight per leg.
    const legs = stops.length - 1;
    for (let leg = 0; leg < legs; leg++) {
      const part = legs === 1 ? candidate : { ...candidate, sure: false, minutes: 0, seat: "", arrivalDate: "", depart: leg === 0 ? candidate.depart : "", arrive: leg === legs - 1 ? candidate.arrive : "" };
      part.origin = stops[leg];
      part.destination = stops[leg + 1];
      if (legs > 1) part.flight = numbers.length === legs ? numbers[leg] : flight;
      else if (numbers.length > 1) part.also = numbers.slice(1);
      candidates.push(part);
      if (part.date && isPlace(part.origin) && isPlace(part.destination)) whole++;
    }
  }
  if (!candidates.length) return null;
  return { candidates, clean: whole / candidates.length, open: example, headed: columns("place", "from").length > 0 && columns("place", "to").length > 0 };
}
