import type { Sheet } from "./table";

// The Excel format from before 2007 (.xls), which airlines, booking sites and
// WPS still hand out. A small file system (sectors chained through a table)
// holds one stream of records; only the records that carry cells are read.
// Everything is bounded and checked, for the file comes from anywhere.

const FREE = 0xfffffffa;

function workbookStream(data: Buffer): Buffer | null {
  if (data.length < 512) return null;
  const size = 1 << data.readUInt16LE(30), small = 1 << data.readUInt16LE(32);
  if ((size !== 512 && size !== 4096) || small !== 64) return null;
  const sector = (id: number) => data.subarray((id + 1) * size, (id + 2) * size);
  const most = Math.ceil(data.length / size);
  // Where the table of chains itself lies: the first 109 places in the header, the rest in a chain of its own.
  const tables: number[] = [];
  for (let index = 0; index < 109; index++) tables.push(data.readUInt32LE(76 + index * 4));
  for (let id = data.readUInt32LE(68), hops = 0; id < FREE && hops < most; hops++) {
    const more = sector(id);
    if (more.length < size) break;
    for (let at = 0; at < size - 4; at += 4) tables.push(more.readUInt32LE(at));
    id = more.readUInt32LE(size - 4);
  }
  const next: number[] = [];
  for (const id of tables) {
    if (id >= FREE || next.length > most) break;
    const table = sector(id);
    for (let at = 0; at + 4 <= table.length; at += 4) next.push(table.readUInt32LE(at));
  }
  const chain = (start: number, links: number[], piece: (id: number) => Buffer, length = Infinity) => {
    const parts: Buffer[] = [], been = new Set<number>();
    let read = 0;
    // A chain that comes back to itself ends there: no stream is longer than its file.
    for (let id = start; id < FREE && !been.has(id) && read < length; id = links[id] ?? FREE) { const part = piece(id); if (!part.length) break; been.add(id); parts.push(part); read += part.length; }
    const whole = Buffer.concat(parts);
    return length < whole.length ? whole.subarray(0, length) : whole;
  };
  const folder = chain(data.readUInt32LE(48), next, sector);
  let root: Buffer | null = null, book: Buffer | null = null;
  for (let at = 0; at + 128 <= folder.length; at += 128) {
    const entry = folder.subarray(at, at + 128), letters = entry.readUInt16LE(64), type = entry[66];
    if (type === 5) root ??= entry;
    if (type === 2 && letters >= 2 && letters <= 64 && entry.toString("utf16le", 0, letters - 2).toLowerCase() === "workbook") book ??= entry;
  }
  if (!book) return null;
  const start = book.readUInt32LE(116), length = book.readUInt32LE(120);
  if (length >= data.readUInt32LE(56)) return chain(start, next, sector, length);
  // A short stream lives in 64-byte pieces inside the root's own stream.
  if (!root) return null;
  const pool = chain(root.readUInt32LE(116), next, sector), table = chain(data.readUInt32LE(60), next, sector), links: number[] = [];
  for (let at = 0; at + 4 <= table.length; at += 4) links.push(table.readUInt32LE(at));
  return chain(start, links, (id) => pool.subarray(id * small, (id + 1) * small), length);
}

// Text that may run on into the records after it. A string cut in two says
// again, at the start of the next record, how wide its letters are.
class Runs {
  private part = 0;
  private at = 0;
  constructor(private parts: Buffer[]) {}
  get done() { this.settle(); return this.part >= this.parts.length; }
  private settle() { while (this.part < this.parts.length && this.at >= this.parts[this.part].length) { this.part++; this.at = 0; } }
  byte() { this.settle(); return this.part < this.parts.length ? this.parts[this.part][this.at++] : 0; }
  word() { return this.byte() | (this.byte() << 8); }
  long() { return this.word() + this.word() * 65536; }
  skip(count: number) { while (count > 0 && !this.done) { const step = Math.min(count, this.parts[this.part].length - this.at); this.at += step; count -= step; } }
  letters(count: number, wide: boolean) {
    let text = "";
    while (count > 0 && this.part < this.parts.length) {
      const here = this.parts[this.part], room = Math.floor((here.length - this.at) / (wide ? 2 : 1));
      if (room <= 0) {
        this.part++; this.at = 0;
        if (this.part >= this.parts.length) break;
        wide = !!(this.byte() & 1);
        continue;
      }
      const take = Math.min(count, room);
      text += here.toString(wide ? "utf16le" : "latin1", this.at, this.at + take * (wide ? 2 : 1));
      this.at += take * (wide ? 2 : 1);
      count -= take;
    }
    return text;
  }
  string(count: number) {
    const flags = this.byte(), rich = flags & 8 ? this.word() : 0, extra = flags & 4 ? this.long() : 0;
    const text = this.letters(count, !!(flags & 1));
    this.skip(rich * 4 + extra);
    return text;
  }
}

// A number kept in four bytes: a whole one, or the top of a longer one, either perhaps a hundredfold.
function shortNumber(value: number) {
  let number: number;
  if (value & 2) number = value >> 2;
  else { const bytes = Buffer.alloc(8); bytes.writeInt32LE(value & ~3, 4); number = bytes.readDoubleLE(0); }
  return value & 1 ? number / 100 : number;
}

// All cells together: one long string may stand in any number of them.
const MOST_TEXT = 20_000_000;
const BOF = 0x809, EOF = 0x0a, LOCKED = 0x2f, SHEET = 0x85, STRINGS = 0xfc, MORE = 0x3c;

// The visible sheets with their cells as text, numbers and dates as Excel
// stores them, as the .xlsx reader gives them. Null when it is locked, older
// than Excel 97, or not a workbook.
export function xlsSheets(data: Buffer, most: { rows: number; columns: number; cells: number }): { sheets: Sheet[]; cut: boolean } | null {
  const stream = workbookStream(data);
  if (!stream || stream.length < 8 || stream.readUInt16LE(0) !== BOF || stream.readUInt16LE(4) !== 0x600) return null;
  const listed: { title: string; at: number }[] = [], shared: string[] = [];
  // A sound workbook is walked once from end to end; tabs that share or overlap
  // their records would have it walked once for each.
  let walked = 0, chars = 0;
  function* records(from: number) {
    for (let at = from; at + 4 <= stream!.length && walked <= stream!.length * 2;) {
      const type = stream!.readUInt16LE(at), length = stream!.readUInt16LE(at + 2), body = stream!.subarray(at + 4, at + 4 + length);
      at += 4 + length;
      walked += 4 + length;
      yield { type, body, at };
    }
  }
  let strings: Buffer[] | null = null, last = 0;
  for (const { type, body } of records(0)) {
    if (type === LOCKED) return null;
    if (type === SHEET && body.length > 8 && !(body[4] & 3) && body[5] === 0 && !listed.some((tab) => tab.at === body.readUInt32LE(0))) listed.push({ title: new Runs([body.subarray(7)]).string(body[6]), at: body.readUInt32LE(0) });
    if (type === STRINGS) strings = [body];
    else if (type === MORE && strings && last === STRINGS) strings.push(body);
    if (type !== MORE) last = type;
    if (type === EOF) break;
  }
  if (strings) {
    const runs = new Runs(strings);
    runs.skip(4);
    for (let left = Math.min(runs.long(), most.cells); left > 0 && !runs.done; left--) shared.push(runs.string(runs.word()));
  }
  const sheets: Sheet[] = [];
  let cells = 0, total = 0, cut = false;
  for (const { title, at } of listed.slice(0, 60)) {
    const rows = new Map<number, string[]>();
    let depth = 0, waiting: { row: number; column: number } | null = null;
    const put = (row: number, column: number, value: string) => {
      const text = value.trim();
      if (!text || column >= most.columns) return;
      if (!rows.has(row)) { if (total >= most.rows || cells >= most.cells) { cut = true; return; } rows.set(row, []); total++; }
      if ((chars += text.length) > MOST_TEXT) { cut = true; return; }
      rows.get(row)![column] = text;
      cells++;
    };
    for (const { type, body } of records(at)) {
      if (type === BOF) { depth++; continue; }
      if (type === EOF) { if (--depth <= 0) break; continue; }
      // A chart drawn on the sheet has records of its own inside it.
      if (depth !== 1) { if (!depth) break; continue; }
      if (cut) break;
      if (type === 0x207 && waiting && body.length > 3) { put(waiting.row, waiting.column, new Runs([body.subarray(2)]).string(body.readUInt16LE(0))); waiting = null; continue; }
      if (body.length < 7) continue;
      const row = body.readUInt16LE(0), column = body.readUInt16LE(2);
      if (type === 0xfd && body.length >= 10) put(row, column, shared[body.readUInt32LE(6)] ?? "");
      else if (type === 0x203 && body.length >= 14) put(row, column, String(body.readDoubleLE(6)));
      else if (type === 0x27e && body.length >= 10) put(row, column, String(shortNumber(body.readInt32LE(6))));
      else if (type === 0xbd) for (let index = 0; 4 + index * 6 + 6 <= body.length - 2; index++) put(row, column + index, String(shortNumber(body.readInt32LE(6 + index * 6))));
      else if ((type === 0x204 || type === 0xd6) && body.length > 9) put(row, column, new Runs([body.subarray(8)]).string(body.readUInt16LE(6)));
      else if (type === 0x06 && body.length >= 14) {
        // What a formula came to: a number, or a text in the record after it.
        if (body.readUInt16LE(12) !== 0xffff) put(row, column, String(body.readDoubleLE(6)));
        else if (body[6] === 0) waiting = { row, column };
      }
    }
    const filled = [...rows].sort((a, b) => a[0] - b[0]).map(([, row]) => Array.from(row, (value) => value ?? ""));
    if (filled.length) sheets.push({ title, rows: filled });
  }
  return { sheets, cut };
}
