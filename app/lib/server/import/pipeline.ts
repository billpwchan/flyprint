import { airport, airportCode, hasCarrierNames, hasPlaceNames, rememberNames, splitFlightNumber } from "../gazetteer";
import { existingOf, failImport, finishImport, setProgress } from "../imports";
import { dropOriginal, keepOriginal, renameOriginal } from "../originals";
import { modelAvailable, nameThings, QuotaError, readFlights, type Part } from "./claude";
import { holdsPapers, readBorder, readBorderRows, readBorderText, type Border } from "./border";
import { readBoardingPass, readCalendar, readJson, readTable, type TableRead } from "./formats";
import { readLines } from "./lines";
import { lookUp } from "./lookup";
import { mergeRows, normalize, ownRows, type Carriers } from "./normalize";
import { DESIGNATORS } from "./designators";
import { pdfWords } from "./pdf";
import { readSource, tabbedRows, type Source } from "./sources";
import type { Candidate, DraftRow, SourceReport } from "./types";

// position: which of the import's files it is. data: a function for one kept
// from before, so only the file being read is in memory.
export type Upload = { name: string; position: number; data: Buffer | (() => Promise<Buffer | null>) };

export const LIMITS = { files: 40, fileBytes: 15 * 1024 * 1024, totalBytes: 80 * 1024 * 1024, modelJobs: 30, pasteChars: 200_000 };
const IMAGES_PER_CALL = 4;
const ROWS_PER_CALL = 120;
const CHARS_PER_CALL = 60_000;
const PARALLEL = 3;

// A table read this well needs no model; the few rows left over are the
// reader's to complete.
const CLEAN = 0.8;

// fallback: what the fixed reader made of the same rows, used when the model
// cannot be reached. left: lines the reader is shown if nobody could read them.
type Job = { parts: Part[]; label: string; reports: SourceReport[]; fallback?: Candidate[]; left?: string[]; ground?: string[] };

const BOARDING_PASS = /M[1-4][A-Z/ .-]{20}[E ][A-Z0-9 ]{7}[A-Z]{6}[A-Z0-9 ]{3}[0-9 ]{4}[A-Z ]?\d{3}[A-Z][^\r\n]*/g;

// The fixed readers first; whatever they cannot read becomes work for the
// model. Each file is planned as soon as it is read, so only one parsed file
// is held in memory at a time.
// logged: the day the log has for each flight, by its ID.
function planner(logged: Map<string, string>) {
  const candidates: Candidate[] = [];
  const jobs: Job[] = [];
  const images: { part: Part; report: SourceReport }[] = [];
  // Document numbers beside border crossings never go to the model. People
  // name such a file after whose it is, so that is not kept either; nor is the
  // file itself (personal), once it was read here.
  const personal = new Set<SourceReport>();
  const rename = (report: SourceReport) => { const extension = report.name.match(/\.[a-z0-9]{2,5}$/i)?.[0]; if (extension) report.name = `出入境记录${extension.toLowerCase()}`; };
  const unnamed = (report: SourceReport) => { personal.add(report); rename(report); };
  const kept = (text: string, report: SourceReport) => {
    if (!holdsPapers(text)) return false;
    unnamed(report);
    report.format = "border";
    return true;
  };
  const asText = (text: string, report: SourceReport) => {
    if (kept(text, report)) { report.error = "border_empty"; return; }
    const most = CHARS_PER_CALL * 4;
    if (text.length > most) report.cut = -1;
    for (let start = 0; start < text.length && start < most; start += CHARS_PER_CALL) {
      jobs.push({ parts: [{ kind: "text", text: `File: ${report.name}\n\n${text.slice(start, start + CHARS_PER_CALL)}` }], label: report.name, reports: [report] });
    }
  };
  const add = async (given: Source, report: SourceReport) => {
    const named = !/出入境/.test(report.name);
    if (!named) rename(report);
    const source = named ? given : { ...given, name: report.name };
    const found = (format: string, list: Candidate[]) => { report.format = format; report.flights += list.length; candidates.push(...list); };
    const border = (record: Border | null) => {
      if (!record) return false;
      unnamed(report);
      for (const candidate of record.candidates) candidate.source = report.name;
      found("border", record.candidates);
      if (record.skipped) report.skipped = record.skipped;
      if (record.unread) report.unread = record.unread;
      if (!record.candidates.length) report.error = record.skipped ? "border_ground" : "border_empty";
      return true;
    };
    // A table that gives both ends of its flights is a log, whatever else it
    // says; one with the holder's papers has to call them so in its headings.
    const isLog = (known: TableRead | null, papers: boolean) => !!known && known.candidates.filter((item) => item.origin && item.destination).length > known.candidates.length / 2 && (!papers || known.headed);
    const tabled = (known: TableRead, papers: boolean) => {
      if (papers) { unnamed(report); for (const candidate of known.candidates) { candidate.source = report.name; candidate.passenger = ""; } }
      found(known.format, known.candidates);
      if (known.open) report.open = known.open;
      if (known.left?.length) report.lines = known.left.slice(0, 500);
      if (known.ground?.length) report.ground = known.ground.slice(0, 500);
    };
    switch (source.kind) {
      case "unsupported": report.error = source.reason; return;
      case "pass": {
        const legs = readBoardingPass(source.message, source.name, source.date || undefined);
        if (legs) found("Wallet", legs); else report.error = "damaged";
        return;
      }
      case "table": {
        if (source.cut) report.cut = -1;
        const cells = source.sheets.flatMap((sheet) => sheet.rows);
        const known = readTable(source.sheets, source.name, source.format, logged), papers = holdsPapers(cells.map((row) => row.join("\t")).join("\n"));
        if (!isLog(known, papers) && border(readBorderRows(cells, source.name))) return;
        if (known && (known.clean >= CLEAN || papers)) { tabled(known, papers); return; }
        if (papers) { unnamed(report); report.format = "border"; report.error = "border_empty"; return; }
        report.format = "table";
        const before = jobs.length;
        let left = ROWS_PER_CALL * 12;
        for (const { title, rows: [header, ...rows] } of source.sheets) {
          const taken = rows.slice(0, left);
          left -= taken.length;
          if (taken.length < rows.length) report.cut = (report.cut && report.cut > 0 ? report.cut : 0) + rows.length - taken.length;
          for (let start = 0; start < Math.max(1, taken.length); start += ROWS_PER_CALL) {
            const text = [header, ...taken.slice(start, start + ROWS_PER_CALL)].map((row) => row.join("\t")).join("\n");
            jobs.push({ parts: [{ kind: "text", text: `Spreadsheet ${source.name}${title ? `, sheet ${title}` : ""}, rows ${start + 1}–${Math.min(taken.length, start + ROWS_PER_CALL)} (tab-separated, first line is the header):\n\n${text}` }], label: source.name, reports: [report] });
          }
        }
        if (known && jobs[before]) Object.assign(jobs[before], { fallback: known.candidates, left: known.left?.slice(0, 500), ground: known.ground?.slice(0, 500) });
        return;
      }
      case "json": {
        const known = readJson(source.value, source.name), text = JSON.stringify(source.value, null, 1);
        if (known) { tabled({ ...known, clean: 1, open: "", headed: true }, holdsPapers(text)); return; }
        report.format = "json";
        asText(text, report);
        return;
      }
      case "text": {
        const calendar = readCalendar(source.text, source.name);
        if (calendar) { found("iCalendar", calendar); return; }
        const passes = [...source.text.matchAll(BOARDING_PASS)].flatMap((match) => readBoardingPass(match[0], source.name) ?? []);
        if (passes.length) { found("BCBP", passes); return; }
        // A table copied out of a spreadsheet or a web page.
        const rows = tabbedRows(source.text), papers = holdsPapers(source.text);
        const read = rows.length > 1 ? readTable([{ title: "", rows }], source.name, undefined, logged) : null;
        const table = read && read.clean >= CLEAN && read.candidates.length + (read.ground?.length ?? 0) >= (rows.length - (read.headed ? 1 : 0)) * 0.6 ? read : null;
        if (!isLog(table, papers) && border(readBorderText(source.text, source.name))) return;
        if (table) { tabled(table, papers); return; }
        report.format = "text";
        if (!source.text.trim()) { report.error = "empty"; return; }
        // One flight to a line, as people keep them in their notes.
        const lines = papers ? null : readLines(source.text, source.name);
        const first = jobs.length;
        if (lines && lines.clean >= CLEAN) {
          tabled({ ...lines, format: "text" }, false);
          // The odd line out goes to the model by itself.
          if (lines.left.length) { asText(lines.left.join("\n"), report); if (jobs[first]) { jobs[first].left = lines.left.slice(0, 500); delete report.lines; } }
          return;
        }
        asText(source.text, report);
        // Short of that it is only what stands in when the model cannot be reached, and never for a letter.
        if (lines && lines.known > 0.5 && jobs[first]) Object.assign(jobs[first], { fallback: lines.candidates, left: lines.left.slice(0, 500), ground: lines.ground?.slice(0, 500) });
        return;
      }
      case "image": report.format = "image"; images.push({ part: { kind: "image", media: source.media, data: source.data }, report }); return;
      case "pdf": {
        const pages = await pdfWords(source.data);
        report.format = "pdf";
        // Unread, it could be anyone's border record, so it goes no further.
        if (!pages) { report.error = "pdf_closed"; return; }
        if (border(readBorder(pages, source.name))) return;
        if (kept(pages.map((page) => page.map((word) => word.text).join(" ")).join("\n"), report)) { report.error = "border_empty"; return; }
        jobs.push({ parts: [{ kind: "pdf", data: source.data }], label: source.name, reports: [report] });
        return;
      }
    }
  };
  const finish = () => {
    // Screenshots go a few at a time, so overlapping slices of one long page are read together.
    for (let start = 0; start < images.length; start += IMAGES_PER_CALL) {
      const group = images.slice(start, start + IMAGES_PER_CALL);
      jobs.push({ parts: group.map((item) => item.part), label: group[0].report.name, reports: group.map((item) => item.report) });
    }
    return { candidates, jobs };
  };
  return { add, finish, personal };
}

// Whether a flight the model read stands in this line: by its number, or by its day.
function isIn(line: string, { flight, date }: Candidate) {
  const plain = line.toUpperCase().replace(/[\s-]+/g, ""), digits = flight.match(/\d{1,4}[A-Z]?$/i)?.[0].toUpperCase().replace(/^0+/, "");
  const numbers = new Set((line.match(/\d+/g) ?? []).map(Number));
  return digits ? plain.includes(digits) : !!date && [5, 8].every((at) => numbers.has(Number(date.slice(at, at + 2))));
}

async function inParallel<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++]);
  }));
}


// Names in the three languages for airports and airlines the site has not
// met before, and the IATA code behind each ICAO airline designator.
async function learnNames(userId: string, candidates: Candidate[], carriers: Carriers) {
  const places = new Set<string>(), airlines = new Set<string>();
  for (const candidate of candidates) {
    for (const text of [candidate.origin, candidate.destination]) {
      const code = airportCode(text);
      if (code && !hasPlaceNames(code)) places.add(code);
    }
    const raw = splitFlightNumber(candidate.flight)?.[0] ?? (/^[A-Z0-9]{2,3}$/.test(candidate.airline.trim()) ? candidate.airline.trim() : "");
    const designator = carriers.get(raw) ?? raw;
    if (designator && (designator.length === 3 || !hasCarrierNames(designator))) airlines.add(designator);
  }
  if (!places.size && !airlines.size) return;
  const named = await nameThings(userId, [...places].slice(0, 150).map((code) => { const info = airport(code)!; return { code, city: info.city, name: info.name, country: info.country }; }), [...airlines].slice(0, 80));
  rememberNames("place", Object.fromEntries(named.airports.filter((item) => places.has(item.code)).map((item) => [item.code, { city: item.city, name: item.name }])));
  const carrierNames: Record<string, [string, string, string]> = {};
  for (const item of named.airlines) {
    if (!airlines.has(item.code)) continue;
    const iata = /^[A-Z0-9]{2}$/.test(item.iata) ? item.iata : "";
    if (item.code.length === 3 && iata) carriers.set(item.code, iata);
    const code = iata || item.code;
    if (!hasCarrierNames(code)) carrierNames[code] = item.names;
  }
  rememberNames("carrier", carrierNames);
}

// `parsed` is called once every file has been read and planned, whatever
// happens: a site-wide slot is held until then. carry: the rows of an earlier
// read of this import, when only its other files are read again.
export async function runImport(id: string, userId: string, uploads: Upload[], reports: SourceReport[], { parsed, carry = [] }: { parsed?: () => void; carry?: DraftRow[] } = {}) {
  try {
    const plan = planner(new Map(existingOf(userId).map((flight) => [flight.id, flight.date])));
    try {
      // Kept first, all of them: whatever happens to the read, it can be run again.
      for (const { name, position, data } of uploads) if (typeof data !== "function") await keepOriginal(id, position, name, data);
      for (const { name, position, data: given } of uploads) {
        // Let other requests in between files.
        await new Promise((resolve) => setImmediate(resolve));
        const report = reports[position], data = typeof given === "function" ? await given() : given;
        if (!data) { report.error = "gone_file"; continue; }
        // One file that breaks its reader does not take the others with it.
        try { await plan.add(readSource(name, data), report); }
        catch (error) { console.error("file not read:", error instanceof Error ? error.message : error); report.error = "damaged"; }
        // A border record holds passport numbers and is of no use once read.
        if (plan.personal.has(report) && (!report.error || report.error === "border_ground")) dropOriginal(id, position);
        else if (report.name !== name) renameOriginal(id, position, report.name);
      }
    } finally {
      // Images keep their own buffers; every other upload can go now.
      uploads.length = 0;
      parsed?.();
    }
    const { candidates, jobs } = plan.finish();
    // Without the model, a table still gives what its own cells say.
    const give = (job: Job, code: string) => {
      if (job.left?.length) job.reports[0].lines = job.left;
      if (job.ground?.length) job.reports[0].ground = job.ground;
      if (job.fallback?.length) { candidates.push(...job.fallback); for (const report of job.reports) report.flights += job.fallback.length; }
      else for (const report of job.reports) if (!report.flights) report.error ??= code;
    };
    if (jobs.length && !modelAvailable()) for (const job of jobs) give(job, "model_unavailable");
    else if (jobs.length > LIMITS.modelJobs) for (const job of jobs.slice(LIMITS.modelJobs)) for (const report of job.reports) report.error = "too_many";
    const work = modelAvailable() ? jobs.slice(0, LIMITS.modelJobs) : [];
    let done = 0;
    setProgress(id, { stage: "extracting", done, total: work.length });
    await inParallel(work, PARALLEL, async (job) => {
      try {
        const found = await readFlights(userId, job.parts, job.label);
        // Screenshots read together cannot say which one held which flight.
        if (job.reports.length === 1) job.reports[0].flights += found.length;
        // The reader's own words on a line are not something the model is asked for.
        for (const flight of found) flight.note ||= job.fallback?.find((line) => line.note && line.flight === flight.flight && (line.date || line.yearless) === (line.date ? flight.date : flight.date.slice(5)))?.note ?? "";
        candidates.push(...found);
        const missed = (lines?: string[]) => lines?.filter((line) => !found.some((flight) => isIn(line, flight))) ?? [];
        const unread = missed(job.left), ground = missed(job.ground);
        if (unread.length) job.reports[0].lines = unread;
        if (ground.length) job.reports[0].ground = ground;
      } catch (error) {
        const code = error instanceof QuotaError ? error.message : error instanceof Error && ["refused", "too_long", "model_unavailable"].includes(error.message) ? error.message : "model_failed";
        if (!(error instanceof QuotaError)) console.error("import read failed:", error instanceof Error ? error.message : error);
        give(job, code);
      }
      setProgress(id, { stage: "extracting", done: ++done, total: work.length });
    });

    const carriers: Carriers = new Map(DESIGNATORS);
    if (modelAvailable() && candidates.length) {
      setProgress(id, { stage: "naming", done: 0, total: 1 });
      try { await learnNames(userId, candidates, carriers); }
      catch (error) { console.error("import naming failed:", error instanceof Error ? error.message : error); }
    }

    setProgress(id, { stage: "checking", done: 0, total: candidates.length });
    try { await lookUp(userId, candidates, carriers); }
    catch (error) { console.error("import lookup failed:", error instanceof Error ? error.message : error); }
    const existing = existingOf(userId);
    ownRows(candidates, existing);
    const rows = mergeRows(candidates.map((candidate) => normalize(candidate, existing, carriers)), existing, carriers, carry);
    finishImport(id, reports, rows);
  } catch (error) {
    console.error("import failed:", error);
    failImport(id, reports, "server");
  }
}
