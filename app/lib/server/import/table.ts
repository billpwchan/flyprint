import { airport, airportCode, hasCarrierNames, splitFlightNumber, writtenNumber } from "../gazetteer";
import { readAirport } from "../airportSearch";
import { cabinOf } from "./cabins";
import { DESIGNATORS } from "./designators";
import { dayOf, daysOf, isDay, otherDay, otherYearless, parseClock, parseDay, parseMinutes, shiftDay, YEARLESS, yearlessDay } from "./dates";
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
  // Rows and lines that went by train or by road: read, and no flights.
  ground?: string[];
  // Rows and lines that look like a flight and could not be read as one.
  left?: string[];
};

type Kind = "date" | "clock" | "moment" | "span" | "place" | "route" | "flight" | "airline" | "seat" | "cabin" | "aircraft" | "registration" | "duration" | "passenger" | "status" | "note" | "id";
type Side = "from" | "to";
// later: stands behind another column of its kind. or: what the column is when its cells are not of that kind.
// flights: about a flight, and its number where no column is headed so.
type Hint = { kind?: Kind; side?: Side; skip?: boolean; later?: boolean; or?: Kind; flights?: boolean };

const LATIN: [RegExp, Hint][] = [
  [/\b(distance|miles?|km|kms|price|cost|fare|amount|pnr|booking|reference|confirmation|record locator|ticket|terminal|gate|baggage|belt|reason|purpose|trip|id|no|index|row|country|entfernung|preis|distancia|precio|prix)\b/, { skip: true }],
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
  [/序号|序號|编号|編號|里程|距离|距離|公里|价|價|票款|金额|金額|费|費|航站|登机口|登機口|行李|票号|票號|订单|訂單|国家|國家|目的|用途|航班(?:类型|類型|性质|性質)/, { skip: true }],
  [/时长|時長|飞行时间|飛行時間|历时|耗时|所要/, { kind: "duration" }],
  [/航线|航線|航程|行程|区间|區間|路线|路線|航段|노선/, { kind: "route" }],
  [/注册|註冊|(?<!班)机号|(?<!班)機號|机尾|機尾|機体/, { kind: "registration" }],
  [/机型|機型|機種|机种|기종/, { kind: "aircraft" }],
  [/舱|艙|クラス|좌석등급/, { kind: "cabin" }],
  [/座|좌석/, { kind: "seat" }],
  [/航空公司|航司|承运|承運|航空会社|항공사/, { kind: "airline" }],
  [/乘机人|乘機人|姓名|旅客|乘客|搭乗者/, { kind: "passenger" }],
  [/状态|狀態/, { kind: "status" }],
];
const FROM_HAN = /出发|出發|起飞|起飛|始发|始發|离港|離港|起点|起點|出発|출발/;
const TO_HAN = /到达|到達|抵达|抵達|降落|目的地|终点|終點|到着|落地|도착/;

const NOTED = /\b(notes?|remarks?|comments?|memo|bemerkung|notizen?|notas?)\b|备注|備註|備考|附注|附註|说明|說明|随笔|隨筆|感想|メモ|비고/;

export function hintOf(heading: string): Hint {
  const text = heading.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/([a-z])([\s_./#-]+)/g, "$1 ").replace(/[()（）:：]/g, " ").trim();
  if (!text || text.length > 40) return {};
  if (/^(航迹编号|航跡編號|flyprint id)$/.test(text)) return { kind: "id" };
  // 目的地说明 is a destination first.
  const ends = TO_HAN.test(text) ? "to" as const : FROM_HAN.test(text) ? "from" as const : undefined;
  if (NOTED.test(text)) return ends ? { kind: "place", side: ends, or: "note" } : { kind: "note" };
  const later = /\bactual\b|实际|實際|実際/.test(text) || undefined;
  if (/[㐀-鿿぀-ヿ가-힯]/u.test(text)) {
    const side = ends;
    if (/日期|日付|日子|날짜|[乘搭]\S*日$|[发發飞飛达達]日/.test(text)) return { kind: "date", side, later };
    if (side && /时间|時間|时刻|時刻|시간/.test(text)) return { kind: "clock", side, later };
    if (/(?:飞机|飛機|机身|機身)\s*(?:编号|編號|号|號)/.test(text)) return { kind: "registration" };
    if (/[客人]\s*(?:编号|編號)/.test(text)) return { skip: true };
    // 編號 is the number of what it stands beside (航班編號, 座位編號); on its own it only counts the rows.
    const named = text.replace(/编号|編號|号码|號碼/g, "").trim() || text, numbered = named !== text;
    for (const [pattern, hint] of HAN) if (pattern.test(named) && !(side && /目的/.test(text))) return { ...hint, later: later || numbered || undefined };
    if (side) return { side, later, ...(/机场|機場|城市|空港|地$|地点|三字码/.test(text) ? { kind: "place" as const } : {}) };
    if (/航班|班机|班機|便名|班次|편명/.test(text) && !/时间|時間|时刻|時刻/.test(text)) return { kind: "flight" };
    // Trains by their heading, among which a flight may stand.
    if (/车次|車次/.test(text)) return { kind: "flight", later: true };
    if (/起降|时间|時間|时刻|時刻/.test(text)) return { kind: "clock" };
    if (/机场|機場|城市/.test(text)) return { kind: "place" };
    // The number of something this knows nothing of.
    return numbered ? { skip: true } : {};
  }
  const side = FROM.test(text) ? "from" : TO.test(text) ? "to" : undefined;
  if (side && PLACE.test(text)) return { kind: "place", side, later };
  if (DATE.test(text)) return { kind: "date", side, later };
  if (side && CLOCK.test(text)) return { kind: "clock", side, later };
  // So is "number": of a flight unless it says of what (Seat Number, Ticket No). "Flight" beside another word is about the flight (Flight Status).
  const flights = /\b(flights?|flt|flug|vuelo|vol)\b|\b(airline|carrier) ?(number|no|num|code)\b/.test(text) || undefined;
  if (/\b(flight|flt|flug|vuelo|vol) ?(number|no|num|nr|id|code)\b/.test(text)) return { kind: "flight" };
  // "Flight From", "Flight Departure": an end of the flight, not the flight.
  if (side && flights) return { ...hintOf(text.replace(/\b(flights?|flt|flug|vuelo|vol)\b/g, " ")), later };
  if (/\bflight (type|purpose|reason|name|title|label|ref|reference|booking)\b/.test(text)) return { skip: true, flights };
  if (/\b(aircraft|plane|airframe) ?(number|no|num|nr|id)\b/.test(text)) return { kind: "registration" };
  const named = text.replace(/\b(number|num|nr|no)\b/g, " ").trim() || text, numbered = named !== text;
  if (NUMBER.test(text) && !LATIN.some(([pattern]) => pattern.test(named) || pattern.test(named.replace(/\b(flights?|flt|flug|vuelo|vol)\b/g, " ")))) return { kind: "flight" };
  for (const [pattern, hint] of LATIN) if (pattern.test(named)) return { ...hint, later: later || numbered || undefined, flights };
  if (side) return { side, later };
  if (CLOCK.test(text)) return { kind: "clock" };
  if (PLACE.test(text)) return { kind: "place" };
  return {};
}

export const CLOCK_AT = /(?:上午|下午|晚上|凌晨|中午|早上)?\s*\d{1,2}[:：]\d{2}(?::\d{2})?\s*(?:[ap]\.?m\b\.?)?/i;
export const SPAN = new RegExp(`^(${CLOCK_AT.source})\\s*(?:-|–|—|~|～|→|至|到)+\\s*(${CLOCK_AT.source}.*)$`, "i");
export const NEXT_DAY = /\+\s*([12])|次日|翌日|第二天|隔天|next day/i;
const YEAR = /(?<!\d)(19[5-9]\d|20\d{2})(?!\d)/;

// The one year a title or a line of its own gives; "2016-2025" gives none.
export function yearIn(text: string) {
  const years = new Set([...text.matchAll(new RegExp(YEAR, "g"))].map((match) => match[1]));
  return years.size === 1 ? [...years][0] : "";
}

const dated = (text: string) => (["dmy", "mdy", "ymd"] as const).some((order) => parseDay(text, order)) || (YEARLESS.test(text) && !CLOCK_AT.test(text) && /月|[a-z]/i.test(text));
// The time in a cell that may hold a date as well.
function clockIn(text: string) {
  const at = text.match(CLOCK_AT);
  return at ? parseClock(at[0]) : /^\d*\.\d+$/.test(text.trim()) ? parseClock(text) : "";
}

// There and back on one line: two flights.
export const ROUND = /往返|来回|來回|双程|雙程|\bround[ -]?trip\b/i, BOTH = /⇄|↔|⇋|⇌/;
const JOINTS = /\s*(?:→|⇒|➔|➡️?|⟶|✈️?|->|=>|—+|–|~|～|至|⇄|↔|⇋|⇌)\s*|\s+(?:-|to|nach)\s+|\s*[-/>]\s*/i;
// "PVG-NRT", "上海浦东 → 东京成田", "PVG-HKG-LHR": the airports in order.
export function stopsOf(text: string): string[] | null {
  const parts = text.trim().split(JOINTS).map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 5) {
    const run = text.trim().match(/^([A-Z]{3})([A-Z]{3})$/);
    return run && airportCode(run[1]) && airportCode(run[2]) ? [run[1], run[2]] : null;
  }
  return parts.every(isPlace) ? parts : null;
}
// How many airports a name could be: 大兴 says more than the 北京 beside it.
const airportsOf = (text: string) => { const found = readAirport(text); return "code" in found ? 0 : found.among.length; };
export const isPlace = (text: string) => { const found = readAirport(text); return "code" in found || found.among.length > 0; };

export const NUMBER_IN = /(?<![A-Z0-9])([A-Z]\d|\d[A-Z]|[A-Z]{2,3})\s?-?\s?0*(\d{1,4}[A-Z]?)(?![A-Z0-9])/gi;
// A type is written like a number: B738, A320, E190, C919, MD82.
const TYPE = /^(?:A3[0-8]\d|A2[012]N|A22\d|B7[0-8][0-9A-Z]|E1[3-9]\d|E2[79]\d|C9[01]9|MD[189]\d|DC\d{1,2}|CRJ\d*|ARJ\d*|ATR\d*)$/;
// So are "No 12" and "at 10"; an airline's code is not written like a word.
const WORD = /^(?:am|an|as|at|be|by|do|go|he|if|in|is|it|me|my|no|of|on|or|pm|so|to|up|us|we)[\s-]/i;
// Codes of three letters, or with a digit in them, count only for an airline there is: not CNY 680, TEL 138.
const flies = (code: string) => /^[A-Z]{2}$/.test(code) || DESIGNATORS.has(code) || hasCarrierNames(code);
// "CA1501/UA7589" is one flight under two numbers; "CX365 / CX251" beside
// three airports is two flights. Which one it is, the caller knows.
export function numbersIn(text: string) {
  const coded = [...text.matchAll(NUMBER_IN)].filter(([written]) => !WORD.test(written) || written === written.toUpperCase())
    .map((match) => [match[1].toUpperCase(), match[2].toUpperCase()]).filter(([code, number]) => !TYPE.test(`${code}${number}`) && flies(code) && !!splitFlightNumber(`${code}${number}`)).map((pair) => pair.join(""));
  // "国航1590": the airline by name.
  return coded.length || (WORD.test(text) && text !== text.toUpperCase()) ? coded : [writtenNumber(text)?.join("") ?? ""].filter((number) => number && !TYPE.test(number) && flies(number.match(/^(?:[A-Z]{3}|..)/)![0]));
}
// G7001 and K1234 between two mainland cities are trains, not Gojet's flight 1.
export function isTrain(text: string, ends: string[]) {
  const inland = (end: string) => { const found = readAirport(end), code = "code" in found ? found.code : found.among[0]; return !code || ["CN", "HK"].includes(airport(code)?.country ?? "CN"); };
  const one = new RegExp(`^(?:${GROUND.source})?\\s*[GDCKTZ]\\d{1,4}\\s*次?$`, "i"), all = text.split(/[/、,，]/).map((part) => part.trim()).filter(Boolean);
  return !!all.length && all.every((part) => one.test(part)) && ends.every(inland);
}
// Ways of going that are no flight, whatever else the line or row says.
export const GROUND = /高铁|高鐵|动车|動車|火车|火車|列车|列車|城际|城際|绿皮车?|大巴(?!黎)|巴士(?!拉)|自驾|自駕|开车|開車|轮渡|輪渡|渡轮|渡輪|邮轮|郵輪|\b(?:trains?|eurostar|shinkansen|bus|by coach|ferry|by car|drove)\b/i;
// "高铁", "坐火车", "by train", "动车二等座": the way they went and nothing more; not "坐大巴去机场".
const OVERLAND = new RegExp(`^(?:坐|乘坐|乘|搭乘|搭|改坐|改|转|by|took|on|the|a|\\s)*(?:${GROUND.source})(?:票|回来|回來|回去|回程|过去|過去|回|去|往返|单程|單程|游|遊|[一二]等座|商务座|商務座|软卧|軟臥|硬卧|硬臥|硬座|卧铺|臥鋪|\\s*[GDCKTZ]\\d{1,4}次?|\\s)*$`, "iu");
export const overland = (text: string) => OVERLAND.test(text.trim());
// A remark or a cabin that names the train says it of the whole row; 自驾 or 大巴 there may be what came after.
const RAIL = /高铁|高鐵|动车|動車|火车|火車|列车|列車|城际|城際|\b(?:by train|eurostar|shinkansen)\b/i;
const WAY = /^(?!.*(?:机场|機場|接|送|airport|舱|艙|class|机型|機型|aircraft)).*(?:方式|交通|工具|类型|類型|类别|類別|种类|種類|票种|票種|mode|transport|travel|vehicle|category|(?:^|trip |ticket |journey )type$|^by$|^how$)/i;

const SEAT = /^\d{1,2}\s?[A-L]$/i;
// CA-1501 is a flight; two letters before a dash are a country's only with a letter after it.
const TAIL = /^(?:[A-Z]-[A-Z0-9]{3,5}|[A-Z]{2}-(?=\d*[A-Z])[A-Z0-9]{3,5}|RA-\d{5}|(?:\d[A-Z]|[A-Z]\d)-[A-Z]{3}|N\d{1,5}[A-Z]{0,2}|JA\d{2,4}[A-Z]{0,2}|HL\d{4})$/;
// What an aircraft's type looks like, for a heading that only says "type".
const MODEL = /\d{3}|boeing|airbus|embraer|bombardier|canadair|comac|cessna|\b(?:atr|crj|erj|arj|md|dc|dash|fokker|saab)\b|波音|空客|空中客车|商飞|商飛/i;

function kindOf(text: string): Kind | "serial" | "number" | "" {
  if (!text) return "";
  if (/^\d{5}(\.\d+)?$/.test(text)) return "serial";
  if (SPAN.test(text)) return "span";
  if (dated(text)) return CLOCK_AT.test(text) ? "moment" : "date";
  if (new RegExp(`^${CLOCK_AT.source}`, "i").test(text) || /^0?\.\d{3,}$/.test(text)) return "clock";
  if (/^[\d.,]+$/.test(text)) return "number";
  if (TAIL.test(text)) return "registration";
  if (SEAT.test(text)) return "seat";
  if (TYPE.test(text.toUpperCase())) return "aircraft";
  if (/^\d+\s*(?:h|小时|小時)/i.test(text) && parseMinutes(text)) return "duration";
  if (numbersIn(text).length && text.length <= 40) return "flight";
  if (/舱|艙|economy|business|first class/i.test(text) && cabinOf(text)) return "cabin";
  if (isPlace(text)) return "place";
  if (stopsOf(text)) return "route";
  return "";
}

// Our own export marks a text that starts like a formula with an apostrophe.
const cellAt = (row: string[], position: number | undefined) => (position === undefined ? "" : row[position] ?? "").trim().replace(/^'(?='?[=+\-@])/, "");
// Booked, and not flown.
const CANCELLED = /取消|退票|已退|未乘|没坐|沒坐|没飞|沒飛|误机|誤機|(?:机票|機票)退|没赶上|沒趕上|\bcancel\w*|refunded|no[- ]show|never flew|didn['’]t (?:fly|go|take it)|\bmissed(?!\s+(?!(?:(?:the|my|our|this|that)\s+)?(?:flight|plane|connection|it\b)))/i;
// "差点误机", "没取消" and "原航班取消，改签这班" are said of a flight that was flown.
const FLOWN = /(?:没有?|沒有?|未|不可?|可|免费|免費|差点儿?|差點兒?|险些|險些|几乎|幾乎|\b(?:almost|nearly|not|never)|n['’]t)\s*(?:被|get |been )?(?:取消|退票|误机|誤機|cancel\w*|miss\w*)|原(?:定|来|來|先|本)?的?(?:航班|班次|班机|班機|那班)?(?:被|因.{0,6})?取消/gi;
const calledOff = (text: string) => CANCELLED.test(text.replace(FLOWN, " "));
// Something else that was called off, and a flight that may have been flown all the same: "演唱会取消，改去看展", "取消了酒店".
const OTHER = "演唱会|演唱會|音乐会|音樂會|演出|会议|會議|开会|開會|酒店|民宿|住宿|旅馆|旅館|活动|活動|婚礼|婚禮|比赛|比賽|考试|考試|面试|面試|课程|课|課|展览|展覽|展会|展會|展|聚会|聚會|饭局|飯局|晚饭|晚飯|约会|約會|签证|簽證|门票|門票|车票|車票|火车|火車|高铁|高鐵|租车|租車|接机|接機|接送|预约|預約|预订|預訂|hotel|room|meeting|conference|concert|wedding|event|show|party|dinner|lunch|tour|class|exam|interview|train|car|visa|match|game";
const ELSE_OFF = new RegExp(`(?<![a-z])(?:${OTHER})\\s*(?:又|也|都|被|已经|已經|已|临时|臨時|突然|最后|最後|后来|後來|has been|have been|got|is|was|were|being|been|\\s)*(?:${CANCELLED.source})|(?:${CANCELLED.source})\\s*(?:了|掉|the|a|my|our|\\s)*(?:${OTHER})(?![a-z])`, "giu");
// All of a remark says that the flight did not happen, and perhaps why.
const FLIGHT_OFF = new RegExp(`^(?:航班|班机|班機|飞机|飛機|机票|機票|这班|這班|该班|該班|因[^,，。]{1,8}|由于[^,，。]{1,8}|由於[^,，。]{1,8}|台风|颱風|暴雨|大雨|大雪|大雾|大霧|天气|天氣|疫情|故障|机械故障|機械故障|罢工|罷工|延误|延誤|又|也|都|被|已经|已經|已|临时|臨時|突然|最后|最後|后来|後來|flight|ticket|booking|has been|was|were|is|been|got|\\s)*(?:${CANCELLED.source})(?:了|的|掉|\\s)*(?:(?:the|my|our|this)\\s+)?(?:flight|plane|connection|it|by the airline|(?:due to|because of)\\s.{1,40}|航班|机票|機票)?[\\s。.!！]*$`, "iu");
// What a reader's own words say of the flight: that it was called off, that it perhaps was, or neither.
// Words are never enough to take a flight out of the log; that is offered, and only a status does it by itself.
export function offIn(text: string): "off" | "perhaps" | "" {
  const said = text.replace(FLOWN, " ").replace(ELSE_OFF, " ");
  return !CANCELLED.test(said) ? "" : FLIGHT_OFF.test(said.trim()) ? "off" : "perhaps";
}

export const withoutCancelled = (text: string) => text.replace(CANCELLED, "");
// The line under a table that adds it up.
const SUM = /^(?:合计|合計|总计|總計|小计|小計|共计|共計|平均|(?:sub|grand )?totals?|sum|average)(?![a-z])/i;

type Layout = { header: number; hints: Hint[]; kinds: Map<number, Kind> };

const isHeading = (row: string[] = []) => {
  const cells = row.map((text) => text.trim()).filter(Boolean);
  return cells.filter((text) => { const hint = hintOf(text); return hint.kind || hint.side; }).length > 1 && !cells.some((text) => { const kind = kindOf(text); return kind && kind !== "number" && kind !== "place" && kind !== "cabin"; });
};
// A heading in two rows, 出发 merged over 城市 and 时间, read as one: each
// lower cell under the words that stand over it.
function headingOf(rows: string[][], header: number, width: number) {
  const over = isHeading(rows[header - 1]) ? header - 1 : header, last = isHeading(rows[header + 1]) ? header + 1 : header;
  let above = "";
  const names = Array.from({ length: width }, (_, column) => {
    const upper = over === last ? "" : (rows[over][column] ?? "").trim(), lower = (rows[last][column] ?? "").trim();
    if (upper) above = upper;
    if (over === last) return lower;
    return lower ? `${upper || above} ${lower}` : upper;
  });
  return { names, last };
}

// The heading row, if there is one: words that say what a column is, and
// nothing that reads as data. Titles and notes may stand above it.
function layoutOf(rows: string[][]): Layout {
  let header = -1, most = 1, names: string[] = [];
  for (let at = 0; at < Math.min(12, rows.length); at++) {
    const cells = rows[at].filter((text) => text.trim());
    if (cells.some((text) => { const kind = kindOf(text.trim()); return kind && kind !== "number" && kind !== "place" && kind !== "cabin"; })) { if (header >= 0) break; continue; }
    const named = cells.filter((text) => { const hint = hintOf(text); return hint.kind || hint.side; }).length;
    if (named > most) { most = named; header = at; }
  }
  const width = Math.max(0, ...rows.map((row) => row.length));
  if (header >= 0) {
    const heading = headingOf(rows, header, width);
    header = heading.last;
    names = heading.names;
  }
  const hints = Array.from({ length: width }, (_, column) => hintOf(names[column] ?? ""));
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
    if (hint.kind === "place") { if (share("place", "flight") > 0.2) kinds.set(column, "place"); else if (hint.or) kinds.set(column, hint.or); continue; }
    // A tail number and a type each go where they belong, whichever the heading says.
    if (hint.kind === "aircraft" && share("registration") > 0.5) { kinds.set(column, "registration"); continue; }
    if (hint.kind === "registration" && share("aircraft") > 0.5) { kinds.set(column, "aircraft"); continue; }
    if (hint.kind === "aircraft" && /^type$/i.test((names[column] ?? "").trim()) && !sample.some((row) => MODEL.test(cellAt(row, column)))) { hint.skip = true; continue; }
    // Travellers by number are no names.
    if (hint.kind === "passenger" && share("number") > 0.5) { hint.skip = true; continue; }
    if (hint.kind === "route") { if (share("route") > 0.3) kinds.set(column, "route"); continue; }
    if (hint.kind) { kinds.set(column, hint.kind); continue; }
    const [top] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [""];
    if (!top || share(top) < 0.5) continue;
    if (top === "serial") { if (hint.side || share("serial") === 1) kinds.set(column, "date"); continue; }
    if (top === "number") continue;
    kinds.set(column, top as Kind);
  }
  // Headed "Flight Name" or "Flight Leg", and its cells are flight numbers no other column has.
  if (!hints.some((hint, column) => hint.kind === "flight" && kinds.has(column))) for (let column = 0; column < width; column++) {
    if (!hints[column].flights) continue;
    const cells = sample.map((row) => cellAt(row, column)).filter(Boolean);
    if (cells.length && cells.filter((text) => kindOf(text) === "flight").length > cells.length / 2) { hints[column] = { kind: "flight" }; kinds.set(column, "flight"); break; }
  }
  return { header, hints, kinds };
}

// logged: the day the log has for each flight, by its ID.
export function readRows(sheets: Sheet[], source: string, logged?: Map<string, string>): Read | null {
  // A run of spaces says no more than one, and takes long to look through.
  const plain = (rows: string[][]) => rows.map((row) => row.map((text) => text.replace(/[^\S\n]{4,}/g, " ")));
  const read = sheets.map((sheet) => readSheet({ ...sheet, rows: plain(sheet.rows) }, source, logged)).filter((sheet) => sheet !== null);
  if (!read.length) return null;
  const candidates = read.flatMap((sheet) => sheet.candidates), ground = read.flatMap((sheet) => sheet.ground ?? []);
  if (!candidates.length && !ground.length) return null;
  return { candidates, ground, clean: candidates.length ? read.reduce((sum, sheet) => sum + sheet.clean * sheet.candidates.length, 0) / candidates.length : 1, open: read.find((sheet) => sheet.open)?.open ?? "", headed: read.some((sheet) => sheet.headed), left: read.flatMap((sheet) => sheet.left ?? []) };
}

function readSheet({ title, rows }: Sheet, source: string, logged?: Map<string, string>): Read | null {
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
  // The numbers stand under a heading that says so, before any column that only looks like it.
  const numbered = columns("flight"), headed = numbered.filter((column) => hints[column].kind === "flight");
  const route = pick("route"), number = (headed[0] ?? numbered[0]) as number | undefined, span = pick("span");
  if (day === undefined || (number === undefined && route === undefined && !(placesFrom.length && placesTo.length))) return null;

  const body = rows.slice(header + 1);
  const ids = pick("id"), days = daysOf(body.map((row) => cellAt(row, day)), rows.slice(0, 40).flat().join(""), body.map((row) => logged?.get(cellAt(row, ids)) ?? ""));
  let year = [title, ...rows.slice(0, Math.max(0, header)).flat()].map(yearIn).find(Boolean) ?? "";
  let last = "";
  let example = "";
  // Every column is accounted for, so a row with no places never had any: its number stands for them.
  const complete = !Array.from({ length: Math.max(0, ...body.map((row) => row.length)) }, (_, column) => column).some((column) => !kinds.has(column) && !hints[column]?.skip && body.filter((row) => cellAt(row, column)).length > body.length / 2);
  const candidates: Candidate[] = [], left: string[] = [], ground: string[] = [];
  // How one went is said beside the number, or in a column about that; under any other heading 大巴 is how they got to the airport.
  const width = Math.max(0, ...rows.map((row) => row.length)), names = header < 0 ? [] : headingOf(rows, header, width).names;
  const ways = new Set(Array.from({ length: width }, (_, column) => column).filter((column) => column === number || hints[column]?.kind === "airline" || (names[column] ? WAY.test(names[column]) : !["cabin", "note", "place"].includes(kinds.get(column) ?? ""))));
  let whole = 0;
  for (const row of body) {
    const filled = row.filter((text) => text.trim()), said = () => filled.join("  ").slice(0, 160);
    // A year on a line of its own heads the rows under it.
    if (filled.length === 1 && YEAR.test(filled[0]) && filled[0].trim().length <= 12 && !parseDay(filled[0])) { year = yearIn(filled[0]); continue; }
    const written = cellAt(row, day);
    const way = route === undefined ? "" : cellAt(row, route), round = ROUND.test(way) || BOTH.test(way);
    let stops = route === undefined ? null : stopsOf(way.replace(ROUND, " "));
    if (round && stops?.length === 2) stops = [...stops, stops[0]];
    const best = (among: number[]) => { const texts = among.map((column) => cellAt(row, column)).filter(Boolean); return texts.filter(isPlace).sort((a, b) => airportsOf(a) - airportsOf(b))[0] ?? texts[0] ?? ""; };
    if (!stops) {
      const from = best(placesFrom), to = best(placesTo);
      // One column that holds "PVG-NRT" though its neighbours do not.
      stops = [from, to];
    }
    const numberText = cellAt(row, headed.find((column) => numbersIn(cellAt(row, column)).length) ?? headed.find((column) => cellAt(row, column)) ?? number);
    const numbers = numbersIn(numberText);
    const flight = numbers[0] ?? (/^\d{1,4}[A-Z]?$/i.test(numberText) ? numberText : hints[number ?? -1]?.kind === "flight" ? splitFlightNumber(numberText)?.join("") ?? "" : "");
    const given = dayOf(written, days, year);
    // Totals, notes and headings repeated down the page say neither a day nor a flight.
    const yearless = given || !written ? "" : yearlessDay(written, days);
    if (!given && !yearless && SUM.test(filled[0] ?? "") && !stops.every(isPlace)) continue;
    // Both ends and nothing else is a flight whose day has to be asked for.
    if (!given && !flight && !yearless && !(stops.length > 1 && stops.every(isPlace))) { if (stops.some((stop) => stop && isPlace(stop))) left.push(said()); continue; }
    if (!given && written && hintOf(written).kind === "date") continue;
    if ((given || yearless) && !flight && !stops[0] && !stops[1]) continue;
    if (isTrain(numberText, stops) || (!numbers.length && row.some((text, column) => overland(text) && (ways.has(column) || (["cabin", "note"].includes(kinds.get(column) ?? "") && RAIL.test(text)))))) { ground.push(said()); continue; }
    const date = given;
    if (given || yearless) last = given;

    const candidate = blank(source);
    candidate.date = date;
    if (yearless) candidate.yearless = yearless;
    if (!written && last) candidate.above = last;
    const other = given ? otherDay(written, days, year) : yearless ? otherYearless(written, days) : "";
    if (other) { candidate[given ? "other" : "yearlessOther"] = other; example ||= written; }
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
    candidate.arrivalDate = (arrivalDates.length ? dayOf(cellAt(row, arrivalDates[0]), days, year) : "") || (landing ? dayOf(landing, days, year) : "") || (next && isDay(date) ? shiftDay(date, Number(next[1] ?? 1)) : "");
    candidate.minutes = parseMinutes(cellAt(row, pick("duration")));
    candidate.seat = cellAt(row, pick("seat"));
    candidate.cabin = cabinOf(cellAt(row, pick("cabin")));
    candidate.aircraft = cellAt(row, pick("aircraft"));
    candidate.registration = cellAt(row, pick("registration"));
    candidate.passenger = cellAt(row, pick("passenger"));
    candidate.note = cellAt(row, pick("note")).trim();
    candidate.id = cellAt(row, ids).trim();
    const status = pick("status");
    // Our own spreadsheet lists flights, and a note in it is only a note.
    const off = logged?.has(candidate.id) || candidate.note.length > 40 ? "" : offIn(candidate.note);
    if (off === "off" || (off && candidate.note.length <= 20)) candidate.doubted = off;
    if (status !== undefined && (calledOff(cellAt(row, status)) || (/cancel/i.test(rows[header]?.[status] ?? "") && /^(true|yes|y|1|是)$/i.test(cellAt(row, status))))) candidate.status = "cancelled";

    // A ticket with a change on the way is one flight per leg.
    const legs = stops.length - 1;
    for (let leg = 0; leg < legs; leg++) {
      // The day back is not written, and is asked for.
      const home = round && leg > 0;
      const part = legs === 1 ? candidate : { ...candidate, sure: false, minutes: 0, seat: "", note: leg ? "" : candidate.note, arrivalDate: "", depart: leg === 0 ? candidate.depart : "", arrive: leg === legs - 1 && !home ? candidate.arrive : "", ...(home ? { date: "", other: undefined, yearless: undefined, yearlessOther: undefined, above: date || undefined } : {}) };
      part.origin = stops[leg];
      part.destination = stops[leg + 1];
      if (legs > 1) part.flight = numbers.length === legs ? numbers[leg] : home ? "" : flight;
      else if (numbers.length > 1) part.also = numbers.slice(1);
      candidates.push(part);
      if ((part.date || part.yearless || part.above) && ((isPlace(part.origin) && isPlace(part.destination)) || (complete && flight && !part.origin && !part.destination))) whole++;
    }
  }
  if (!candidates.length && !ground.length) return null;
  return { candidates, clean: candidates.length ? whole / candidates.length : 1, open: example, headed: columns("place", "from").length > 0 && columns("place", "to").length > 0, left, ground };
}
