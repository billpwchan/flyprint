import { readAirport } from "../airportSearch";
import { airport } from "../gazetteer";
import { isDay, parseDay } from "./dates";
import type { Word } from "./pdf";
import { numbersIn, stopsOf } from "./table";
import { blank, type Candidate } from "./types";

// 出入境记录查询结果: the ten years of border crossings anyone can download
// from 国家移民管理局, with the airport and the flight number of each one. It
// also carries the holder's name and document numbers, so it is read here and
// never sent to the model, and nothing but the crossings is kept.
//
// Two separate questions. Whether a file is such a record is asked of its
// rows, strictly: something in it has to speak of documents, and a row may name
// one mainland port, so a flight log with 出境 in a column stays a log. Whether
// it may go to the model is asked of its text, broadly: document numbers beside
// crossings stop it, whatever the file is and whether or not it could be read.

// skipped: crossings by land or sea. unread: crossings whose day says nothing.
export type Border = { candidates: Candidate[]; skipped: number; unread: number };

const compact = (text: string) => text.replace(/\s+/g, "");

// 出境 or 入境 as a cell of its own, not a word in a sentence or a heading.
const ALONE = String.raw`(?<!\p{Script=Han})(?:出境|入境)(?!\p{Script=Han})`;
const HEADING = /出入境(?:[记記纪紀][录錄]|日期|口岸|时间|時間)|出境\s*[/／]\s*入境|[出入]境(?:日期|时间|時間|口岸)/;
const OFFICIAL = /出入境[记記纪紀][录錄]查[询詢][结結]果/;
const DOCUMENT = /通行[证證]|[护護]照|旅行[证證]|身份[证證]|回[乡鄉][证證]|台胞[证證]|海[员員][证證]|[证證]件/;
// The name of a document as a cell gives it, not 请带护照 in a remark.
const NAMES = new RegExp(`^(?!.*[请請带帶需须須凭憑持忘]).{0,14}(?:${DOCUMENT.source})(?:[号號][码碼]?|名[称稱]|[类類]型|[种種][类類])?$`);
// A passport or permit, a Home Return Permit, an identity number of either side.
const PAPER = String.raw`(?<![A-Z0-9])(?:[A-Z]{1,2}\d{7,8}|[HM]\d{8,10}|\d{17}[\dX]|[A-Z]{1,2}\d{6}[(（][\dA][)）]|[A-Z]{1,2}\d{1,4}\*{2,}\d{1,4}|\d{3,6}\*{4,}\d{2,4}X?)(?![A-Z0-9])`;
// One that is digits alone, or written with spaces, counts beside the word for it. A day or a telephone does not.
const NAMED = String.raw`(?:${DOCUMENT.source}[号號]?)[\s\S]{0,40}?(?<![A-Z0-9])(?! ?(?:(?:19|20)\d{2}[-/.年\d]|[48]00[ -]?\d|1[3-9]\d{9}))[A-Z]{0,2} ?(?:\d{7,11}|\d{3,4}(?: (?!(?:19|20)\d{2}[-/.年])\d{3,4}){1,2})(?![A-Z0-9-])`;
const PAPERS = new RegExp(`${PAPER}|${NAMED}`, "iu");
const BESIDE = new RegExp(`${ALONE}[\\s\\S]{0,200}?(?:${PAPER}|${NAMED})|(?:${PAPER}|${NAMED})[\\s\\S]{0,200}?${ALONE}`, "iu");
export const holdsPapers = (written: string) => { const text = written.normalize("NFKC"); return OFFICIAL.test(text) || (PAPERS.test(text) && (HEADING.test(text) || (text.match(new RegExp(ALONE, "gu"))?.length ?? 0) > 1 || BESIDE.test(text))); };

// Columns run together where a PDF or a scan sets them close: the day and the
// document are cut out of whatever they stand in, and a time of day dropped.
const apart = (cell: string) => compact(cell.normalize("NFKC").replace(/(?<=\d)[T\s]+\d{1,2}:\d{2}(?::\d{2})?/g, ""))
  .replace(/^(\d{0,4}(?:出境|入境))(?=[A-Z]{0,2}\d)/i, "$1 ")
  .replace(/(?:19|20)\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g, " $& ")
  .replace(new RegExp(PAPER, "gi"), " $& ").split(" ").filter(Boolean);

// 出境, 1出境, 出境/Exit.
const WAY = /^\d{0,4}(出境|入境)(?:[/／(（]?[a-z]+[)）]?)?$/i;
const NUMBER = new RegExp(`^${PAPER}$`, "i");
const PORT = /(?:机场|機場|口岸|边检站?|邊檢站?|边防检查站)(?:T\d[A-Z]?)?$/i;
// 西九龙's trains: G5607 is no flight of G5's.
const TRAIN = /^[GDCZTK]\d{1,4}$/;

// day: "" when it could not be read. port: the mainland port, as written.
// abroad: the airport at the other end, which few records give. log: it names
// both ends as a flight log does.
type Row = { way: string; day: string; port: string; code: string; abroad: string; flight: string; train: boolean; papers: boolean; log: boolean };

function reader() {
  const known = new Map<string, { mainland: string; abroad: string; route: boolean }>();
  // The airport a cell means, on the mainland or beyond it.
  const placeOf = (cell: string) => {
    let place = known.get(cell);
    if (!place) {
      const found = readAirport(cell.replace(/(?:出入境)?(?:边防检查站|边检站?|邊檢站?)$|口岸$/, "")), codes = "code" in found ? [found.code] : found.among;
      const mainland = codes.find((code) => airport(code)?.country === "CN") ?? "";
      known.set(cell, place = { mainland, abroad: mainland ? "" : codes[0] ?? "", route: !codes.length && !!stopsOf(cell) });
    }
    return place;
  };
  const dayOf = (cell: string) => {
    const day = parseDay(cell.replace(/^((?:19|20)\d{2})(\d{2})(\d{2})$/, "$1-$2-$3"));
    return isDay(day) && /^(?:19|20)\d{2}|^\d{1,2}[A-Z]{3}(?:19|20)\d{2}$/i.test(cell) ? day : "";
  };
  // The cells of one crossing, in whatever order they stand.
  const row = (cells: string[]): Row | null => {
    const way = cells.map((cell) => cell.match(WAY)?.[1]).find(Boolean);
    if (!way) return null;
    let day = "", papers = false;
    const rest: string[] = [];
    for (const cell of cells) {
      if (WAY.test(cell) || /^T\d[A-Z]?$/i.test(cell)) continue;
      if (NAMES.test(cell) || NUMBER.test(cell)) { papers = true; continue; }
      const read = day ? "" : dayOf(cell);
      if (read) day = read; else rest.push(cell);
    }
    // A spreadsheet may give the day as Excel's number for it.
    if (!day) { const serial = rest.find((cell) => /^[345]\d{4}(?:\.\d+)?$/.test(cell)); if (serial) day = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(serial)) * 86_400_000).toISOString().slice(0, 10); }
    const places = rest.filter((cell) => PORT.test(cell) || /^\p{Script=Han}{2,10}(?:T\d[A-Z]?)?$/u.test(cell) || /^[A-Z]{3}$/.test(cell) || /^[a-z][a-z.'()-]{3,}$/i.test(cell) || /[-–—→>~]/.test(cell));
    const ports = places.filter((cell) => PORT.test(cell) && !placeOf(cell).abroad), towns = places.filter((cell) => !PORT.test(cell) && placeOf(cell).mainland);
    const port = ports[0] ?? towns[0] ?? "", beyond = places.map((cell) => placeOf(cell).abroad).filter(Boolean), abroad = beyond[0] ?? "";
    const written = rest.filter((cell) => !places.includes(cell) || !(PORT.test(cell) || placeOf(cell).mainland || placeOf(cell).abroad)).join(" ");
    return {
      way, day, port, code: port ? placeOf(port).mainland : "", abroad, papers, flight: numbersIn(written)[0] ?? "", train: written.split(" ").some((cell) => TRAIN.test(cell)),
      // The holder may be called 安康, so a second mainland town in a row with their papers is a name.
      log: places.some((cell) => placeOf(cell).route) || ports.length > 1 || beyond.length > 1 || (!papers && (!!abroad || towns.length + ports.length > 1)),
    };
  };
  return { dayOf, row };
}
type Reader = ReturnType<typeof reader>;

function crossing({ way, day, port, code, abroad, flight, train }: Row, source: string): Candidate | null {
  // A land, rail or sea port: 罗湖, 西九龙 with its train number, 蛇口.
  if (train || !(/机场|機場/.test(port) || (flight && (code || !port)))) return null;
  const candidate = blank(source);
  candidate.flight = flight;
  candidate.date = day;
  if (way === "出境") { candidate.origin = code || port; candidate.destination = abroad; }
  // The day of entry is the day the flight landed.
  else { candidate.landed = day; candidate.destination = code || port; candidate.origin = abroad; }
  return candidate;
}

// The rows as a border record, or null when they are something else: a log
// with both ends of each flight, or one where only some flights cross a border.
export function readBorderRows(rows: string[][], source: string, titled = false): Border | null {
  const cut = rows.map((row) => row.flatMap(apart));
  if (!cut.some((row) => row.some((cell) => WAY.test(cell)))) return null;
  if (!titled && !rows.some((row) => row.some((cell) => HEADING.test(cell) || NAMES.test(compact(cell)) || NUMBER.test(compact(cell))))) return null;
  const read: Reader = reader(), found: Row[] = [];
  let unread = 0;
  for (const cells of cut) {
    const row = read.row(cells);
    if (row) { if (row.log) return null; if (row.day) found.push(row); else unread++; }
    else if (cells.some((cell) => read.dayOf(cell)) && cells.some((cell) => numbersIn(cell).length)) return null;
  }
  if (!found.length) return null;
  const candidates = found.map((row) => crossing(row, source));
  return { candidates: candidates.filter((item) => item !== null), skipped: candidates.filter((item) => item === null).length, unread };
}

// The same record as text, pasted from a reader or saved as OFD: a crossing on
// each line, else a cell on each line or all of it on one: cut into rows of
// equal length, or where some lack a flight number, at each direction or day.
export function readBorderText(written: string, source: string): Border | null {
  const text = written.normalize("NFKC");
  if (!new RegExp(ALONE, "u").test(text)) return null;
  const titled = HEADING.test(text);
  const cellsOf = (line: string) => line.replace(/(\d{4})\s*([-/.年])\s*(\d{1,2})\s*([-/.月])\s*(\d{1,2})(\s*日)?/g, "$1$2$3$4$5$6").replace(/\b([A-Z][A-Z0-9])\s(?=\d{2,4}\b)/g, "$1").split(/[\s,，;；|"、]+/).filter(Boolean);
  const lines = text.replace(/\r/g, "").split("\n").map(cellsOf).filter((cells) => cells.length);
  const read = reader(), ways = (cells: string[]) => cells.filter((cell) => WAY.test(cell)).length;
  const single = lines.filter((cells) => ways(cells) === 1), dated = single.filter((cells) => read.row(cells.flatMap(apart))?.day);
  if (lines.every((cells) => ways(cells) < 2) && dated.length * 2 > single.length) return readBorderRows(lines, source, titled);
  // Rows of one length, with or without headings of the same length above them.
  const cells = lines.flat(), crossings = ways(cells), size = [0, 1].map((heads) => cells.length / (crossings + heads)).find((size) => {
    if (!crossings || !Number.isInteger(size) || size < 3) return false;
    for (let at = cells.length - size * crossings; at < cells.length; at += size) { const row = cells.slice(at, at + size); if (ways(row) !== 1 || !read.row(row)?.day) return false; }
    return true;
  });
  const rows: string[][] = [];
  if (size) for (let at = cells.length - size * crossings; at < cells.length; at += size) rows.push(cells.slice(at, at + size));
  else {
    const first = cells.findIndex((cell) => WAY.test(cell) || read.dayOf(cell));
    if (first < 0) return null;
    const begins = WAY.test(cells[first]) ? (cell: string) => WAY.test(cell) : (cell: string) => !!read.dayOf(cell);
    // A port or a flight before the first of them belongs to that row, so where the others begin is anyone's guess.
    if (cells.slice(0, first).some((cell) => (PORT.test(cell) && !/^出[入境/]*口岸$/.test(cell)) || NUMBER.test(cell) || numbersIn(cell).length)) return null;
    for (const cell of cells.slice(first)) { if (begins(cell)) rows.push([cell]); else rows.at(-1)!.push(cell); }
  }
  return readBorderRows(rows, source, titled);
}

// In the PDF each crossing is a row numbered in the first column. A long name
// wraps inside its cell, so words belong to the numbered row they are nearest to.
function rowsOf(page: Word[]): string[][] {
  const anchors = page.filter((word) => WAY.test(compact(word.text))).sort((a, b) => b.y - a.y);
  if (!anchors.length) return [];
  const gaps = anchors.slice(1).map((word, index) => anchors[index].y - word.y).sort((a, b) => a - b);
  const reach = (gaps[Math.floor(gaps.length / 2)] ?? 30) / 2 + 1;
  const lines: Word[][] = anchors.map(() => []);
  for (const word of page) {
    let nearest = 0;
    for (let index = 1; index < anchors.length; index++) if (Math.abs(anchors[index].y - word.y) < Math.abs(anchors[nearest].y - word.y)) nearest = index;
    if (Math.abs(anchors[nearest].y - word.y) <= reach) lines[nearest].push(word);
  }
  return lines.map((line) => {
    const cells: { right: number; words: Word[] }[] = [];
    for (const word of [...line].sort((a, b) => a.x - b.x)) {
      const cell = cells.at(-1);
      if (cell && word.x < cell.right + 2) { cell.words.push(word); cell.right = Math.max(cell.right, word.x + word.width); }
      else cells.push({ right: word.x + word.width, words: [word] });
    }
    return cells.map((cell) => compact(cell.words.sort((a, b) => b.y - a.y || a.x - b.x).map((word) => word.text).join("")));
  });
}

export const readBorder = (pages: Word[][], source: string): Border | null => readBorderRows(pages.flatMap(rowsOf), source, pages.some((page) => HEADING.test(page.map((word) => word.text).join(" "))));
