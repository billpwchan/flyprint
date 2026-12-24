"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ClipboardPaste, PenLine, Plus } from "lucide-react";
import { accountUi, errorText, type AccountCopy } from "../../lib/copy-account";
import { pairUi } from "../../lib/copy-pair";
import { formatDate, formatNumber } from "../../lib/copy";
import { citiesIn, countriesIn } from "../../lib/footprint";
import { registerAtlas } from "../../lib/atlas";
import { airportLabel, cityOf } from "../../lib/places";
import { pathPoints } from "../../lib/network";
import type { Archive, Flight } from "../../lib/data";
import { brandName, type Locale } from "../../lib/i18n";
import { OURS, type DraftRow, type Fields, type SourceReport } from "../../lib/server/import/types";
import type { ImportSummary } from "../../lib/server/imports";
import { useLocale } from "../LocaleProvider";
import { useArchive, useViewer } from "../ArchiveProvider";
import { useScene, useStage, type Scene } from "../stage/StageContext";
import { useTitle } from "../common/Lens";
import { call } from "./api";
import FlightForm, { type Saved } from "../flight/FlightForm";
import AirportInput from "../flight/AirportInput";
import { Consent } from "./AuthView";
import { publicUi } from "../../lib/copy-public";
import base from "./Account.module.css";
import styles from "./Import.module.css";

type Status = "reading" | "ready" | "failed" | "saved" | "undone" | "discarded";
type Progress = { stage: "reading" | "extracting" | "naming" | "checking"; done: number; total: number };
type Draft = { id: string; status: Status; sources: SourceReport[]; added: number; updated?: number; removed?: number; error: string | null; rows: DraftRow[]; progress: Progress | null; originals: { position: number; name: string; size: number }[]; asked: boolean; atlas?: Pick<Archive, "places" | "carriers" | "countries"> };
type Edit = { include?: boolean; fields: Partial<Fields> };

const BLOCKING = new Set(["date", "origin", "destination", "same_airport"]);
const ACCEPT = "image/*,.pdf,.ofd,.csv,.tsv,.txt,.json,.xlsx,.xls,.ics,.eml,.pkpass,.html,.htm,.xml";

// A phone's long screenshot is cut into overlapping pieces the model can read
// at full size; a large photo is scaled down. Anything else goes as it is.
async function prepare(file: File): Promise<File[]> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return [file];
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { return [file]; }
  const { width, height } = bitmap;
  const tall = height / width > 2.3;
  if (!tall && file.size < 3_500_000 && Math.max(width, height) <= 2600) { bitmap.close(); return [file]; }
  const sliceHeight = tall ? Math.round(width * 2) : height;
  const overlap = tall ? Math.round(sliceHeight * 0.08) : 0;
  const scale = Math.min(1, 2000 / Math.max(width, sliceHeight));
  const stem = file.name.replace(/\.[^.]+$/, "") || "screenshot";
  const pieces: File[] = [];
  for (let top = 0, index = 0; top < height && index < 12; top += sliceHeight - overlap, index++) {
    const h = Math.min(sliceHeight, height - top);
    if (index > 0 && h < overlap * 1.5) break;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(h * scale);
    const context = canvas.getContext("2d");
    if (!context) break;
    context.drawImage(bitmap, 0, top, width, h, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (blob) pieces.push(new File([blob], tall ? `${stem}-${index + 1}.jpg` : `${stem}.jpg`, { type: "image/jpeg" }));
    if (!tall) break;
  }
  bitmap.close();
  return pieces.length ? pieces : [file];
}

const size = (bytes: number) => bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;

const valueOf = (row: DraftRow, edit: Edit | undefined) => ({ ...row.fields, ...edit?.fields });
const isBlocked = (row: DraftRow) => row.problems.some((problem) => BLOCKING.has(problem));
// What a reader should look at before saving.
const needsLook = (row: DraftRow) => row.problems.length > 0 || !row.sure || !!row.filled || !!row.choices?.length || !!row.among || !!row.twin;
const includedOf = (row: DraftRow, edit: Edit | undefined) => !isBlocked(row) && (edit?.include ?? row.include);

// A row as a flight the globe can draw before it is saved.
const asFlight = (row: DraftRow): Flight => ({
  id: `draft:${row.key}`, date: row.fields.date, year: Number(row.fields.date.slice(0, 4)), airline: row.airline, flight: row.fields.flight,
  origin: row.fields.origin, destination: row.fields.destination, depart: row.fields.depart, arrive: row.fields.arrive,
  arrivalDayOffset: row.arrivalDayOffset, durationMinutes: row.durationMinutes, timeSource: row.timeSource, km: row.km,
  // A booking still ahead draws as a plan.
  ...(row.upcoming ? { arriveAt: Date.parse(`${row.fields.date}T00:00:00Z`) + 2 * 86_400_000 } : {}),
});

// join: the invitation these flights are for, and the page to go back to with them.
// waiting: earlier imports with something left to do.
export default function ImportView({ initialId, byHand = false, join = null, waiting: unfinished = [] }: { initialId: string | null; byHand?: boolean; waiting?: ImportSummary[]; join?: { token: string; name: string } | null }) {
  const { locale } = useLocale();
  const text = accountUi[locale];
  const router = useRouter();
  const { flights, all, links } = useArchive();
  const viewer = useViewer();
  const words = pairUi[locale];
  const forTwo = join ? `join=${encodeURIComponent(join.token)}` : "";
  const waiting = join ? `/join/${encodeURIComponent(join.token)}` : null;
  // A visitor's first upload starts a trial; the map it draws is theirs to keep by signing up.
  const trial = !viewer || viewer.trial !== null;
  const { setPreview } = useStage();
  const [id, setId] = useState(initialId);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [pasting, setPasting] = useState(false);
  const [adding, setAdding] = useState(byHand);
  // The flight just added by hand, and what the next form starts from.
  const [added, setAdded] = useState<{ saved: Saved; next: "return" | "another" | null } | null>(null);
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState<"upload" | "save" | "undo" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [only, setOnly] = useState(false);
  // Goes up when the same import is read again, to follow it once more.
  const [round, setRound] = useState(0);
  const [undone, setUndone] = useState<{ removed: number; restored: number } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const pasteBox = useRef<HTMLTextAreaElement>(null);
  useTitle(text.import.title);

  if (draft?.atlas) registerAtlas(draft.atlas);
  const status = draft?.status ?? null;
  const phase = !id ? "pick" : !draft ? "loading" : status === "reading" ? "reading" : status === "ready" ? "review" : status === "saved" ? "saved" : status === "failed" ? "failed" : "pick";

  // Ask after the import while it is being read; it carries on if the reader leaves.
  useEffect(() => {
    if (!id) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = () => call<Draft>(`/api/imports/${id}`).then((result) => {
      if (!live) return;
      if (!result.ok) { setError(result.error); return; }
      setDraft(result.data);
      if (result.data.status === "reading") timer = setTimeout(poll, 1200);
    });
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [id, round]);

  // The first upload began a trial. The account menu follows it once the new
  // address has loaded: a refresh asked for with the address is lost to it.
  const begun = !viewer && !!draft;
  useEffect(() => { if (begun) router.refresh(); }, [begun, router]);

  // Once saved, a phone's sheet comes down so the new routes show on the globe.
  useEffect(() => {
    if (phase === "saved") window.dispatchEvent(new CustomEvent("flyprint:sheet", { detail: 1 }));
  }, [phase]);

  // Files dropped anywhere on the window join the list.
  useEffect(() => {
    if (phase !== "pick") return;
    let depth = 0;
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
    const enter = (event: DragEvent) => { if (!hasFiles(event)) return; depth++; setDragging(true); };
    const leave = (event: DragEvent) => { if (!hasFiles(event)) return; depth = Math.max(0, depth - 1); if (!depth) setDragging(false); };
    const over = (event: DragEvent) => { if (hasFiles(event)) event.preventDefault(); };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      const dropped = Array.from(event.dataTransfer?.files ?? []);
      setFiles((current) => [...current, ...dropped]);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragenter", enter); window.removeEventListener("dragleave", leave); window.removeEventListener("dragover", over); window.removeEventListener("drop", drop); };
  }, [phase]);

  const rows = useMemo(() => draft?.rows ?? [], [draft]);
  const chosen = useMemo(() => rows.filter((row) => includedOf(row, edits[row.key])), [rows, edits]);
  const lit = useMemo(() => (phase === "review" || phase === "saved" ? chosen : []).filter((row) => !isBlocked(row)).map(asFlight), [phase, chosen]);
  // A visitor's Earth starts empty, so the first routes drawn on it are their own.
  useScene(useMemo<Scene>(() => ({
    flights: viewer ? flights : [],
    focus: lit.length ? lit : null,
    camera: lit.length ? { kind: "fit", points: pathPoints(lit), maxZoom: 5 } : { kind: "world" },
    cameraKey: `import:${id ?? "new"}:${phase}:${lit.length ? "lit" : "world"}`,
  }), [flights, viewer, lit, id, phase]));

  const start = async () => {
    if (busy) return;
    setBusy("upload");
    setError(null);
    const form = new FormData();
    for (const file of files) for (const piece of await prepare(file)) form.append("files", piece, piece.name);
    if (pasted.trim()) form.append("text", pasted);
    const result = await call<{ id: string }>("/api/imports", { form });
    setBusy(null);
    if (!result.ok) { setError(result.error); if (id) back(); return; }
    // The files stay at hand until the import is saved, in case it has to run again.
    setPasting(false);
    setOnly(false);
    setEdits({});
    setDraft(null);
    setId(result.data.id);
    router.replace(`/import?id=${result.data.id}${forTwo && `&${forTwo}`}`, { scroll: false });
  };

  // What could not be read, once more from the files the site kept.
  const again = async () => {
    if (busy || !id) return;
    setBusy("upload");
    setError(null);
    const result = await call<{ id: string }>(`/api/imports/${id}`, { body: { action: "again", ...(phase === "review" && rows.length ? { edits: editsFor() } : {}) } });
    setBusy(null);
    if (!result.ok) { setError(result.error); return; }
    follow(result.data.id);
  };
  // A saved import's failed files come back as an import of their own.
  const follow = (next: string) => {
    setOnly(false);
    setEdits({});
    setDraft(null);
    setId(next);
    setRound((value) => value + 1);
    if (next !== id) router.replace(`/import?id=${next}${forTwo && `&${forTwo}`}`, { scroll: false });
  };

  // Each edit carries the state the reader was shown, so the server acts only on that.
  const editsFor = (overrides: Record<string, Edit> = edits) => rows.map((row) => ({ key: row.key, include: includedOf(row, overrides[row.key]), fields: overrides[row.key]?.fields ?? {}, seen: row.state }));

  // Rows the server sees differently now take its tick, which the reader can change again.
  const adopt = (next: DraftRow[], atlas: Draft["atlas"]) => {
    const was = new Map(rows.map((row) => [row.key, row.state]));
    const moved = new Set(next.filter((row) => was.get(row.key) !== row.state).map((row) => row.key));
    if (moved.size) setEdits((current) => Object.fromEntries(Object.entries(current).map(([key, edit]) => [key, moved.has(key) ? { fields: edit.fields } : edit])));
    setDraft((current) => current ? { ...current, rows: next, atlas } : current);
  };

  // A finished edit is checked on the server, which knows airports and times.
  const finishEdit = (key: string) => {
    setOpen(null);
    // A row that could not be saved joins once fixed; any other keeps its choice.
    const row = rows.find((item) => item.key === key);
    const repaired = row && isBlocked(row) ? { include: true } : {};
    return check({ ...edits, [key]: { ...edits[key], ...repaired, fields: edits[key]?.fields ?? {} } });
  };

  // One of the answers offered under a row: the row takes it and joins.
  const choose = (key: string, fields: Partial<Fields>) => check({ ...edits, [key]: { include: true, fields: { ...edits[key]?.fields, ...fields } } });

  // A date that reads two ways is settled for the whole file at once.
  const readDates = (source: string, other: boolean) => check({ ...edits, ...Object.fromEntries(rows.filter((row) => row.candidate.other && row.sources.includes(source)).map((row) => [row.key, { ...edits[row.key], fields: { ...edits[row.key]?.fields, date: other ? row.candidate.other! : row.candidate.date } }])) });

  const check = async (next: Record<string, Edit>) => {
    setEdits(next);
    const result = await call<{ rows: DraftRow[]; atlas: Draft["atlas"] }>(`/api/imports/${id}`, { body: { action: "check", edits: editsFor(next) } });
    if (result.ok) adopt(result.data.rows, result.data.atlas); else setError(result.error);
  };

  const save = async () => {
    if (busy || !id) return;
    setBusy("save");
    setError(null);
    const result = await call<{ added: number; updated: number; removed: number; changed?: undefined } | { changed: true; rows: DraftRow[]; atlas: Draft["atlas"] }>(`/api/imports/${id}`, { body: { action: "save", edits: editsFor() } });
    setBusy(null);
    if (!result.ok) { setError(result.error); return; }
    const saved = result.data;
    if (saved.changed) { adopt(saved.rows, saved.atlas); setError("changed"); return; }
    setFiles([]);
    setPasted("");
    setDraft((current) => current ? { ...current, status: "saved", added: saved.added, updated: saved.updated, removed: saved.removed } : current);
    router.refresh();
  };

  const withdraw = async () => {
    if (busy || !id) return;
    setBusy("undo");
    const result = await call<{ status: string; removed: number; restored?: number; reverted?: number }>(`/api/imports/${id}`, { method: "DELETE" });
    setBusy(null);
    if (!result.ok) { setError(result.error); return; }
    if (result.data.status === "undone") { setUndone({ removed: result.data.removed, restored: (result.data.restored ?? 0) + (result.data.reverted ?? 0) }); router.refresh(); }
    reset();
  };

  const reset = () => { setFiles([]); setPasted(""); back(); };

  // Back to the start with the files still chosen.
  const back = () => {
    setId(null);
    setDraft(null);
    setEdits({});
    setOpen(null);
    setError(null);
    router.replace(`/import${forTwo && `?${forTwo}`}`, { scroll: false });
  };

  const setInclude = (key: string, include: boolean) => setEdits((current) => ({ ...current, [key]: { ...current[key], include, fields: current[key]?.fields ?? {} } }));
  const setField = (key: string, field: keyof Fields, value: string) => setEdits((current) => ({ ...current, [key]: { ...current[key], fields: { ...current[key]?.fields, [field]: value } } }));

  return (
    <div className={base.page}>
      {dragging ? <div className={styles.dropping}>{text.import.drop}</div> : null}

      {phase === "pick" ? (
        <>
          <h1 className={base.title}>{text.import.title}</h1>
          <p className={base.lead}>{join ? words.join.importLead(join.name) : viewer ? text.import.lead : text.trial.importLead}</p>
          {waiting && viewer && all.length ? <p style={{ marginTop: 14 }}><Link href={waiting} className={base.primary}>{words.join.back(join!.name)}</Link></p> : null}
          {undone !== null ? <p className={base.ok} style={{ marginTop: 14 }}>{undone.removed || !undone.restored ? text.import.undone(formatNumber(undone.removed, locale)) : text.import.restored(formatNumber(undone.restored, locale))}</p> : null}
          <div className={styles.start}>
            <button type="button" className={base.primary} onClick={() => picker.current?.click()}><Plus aria-hidden="true" />{text.import.choose}</button>
            <button type="button" className={base.quiet} onClick={() => { setPasting(!pasting); setAdding(false); if (!pasting) requestAnimationFrame(() => pasteBox.current?.focus()); }} aria-expanded={pasting}><ClipboardPaste aria-hidden="true" />{text.import.paste}</button>
            <button type="button" className={base.quiet} onClick={() => { setAdding(!adding); setPasting(false); }} aria-expanded={adding}><PenLine aria-hidden="true" />{text.flight.add}</button>
            <input ref={picker} type="file" multiple accept={ACCEPT} hidden onChange={(event) => { const picked = Array.from(event.target.files ?? []); event.target.value = ""; setFiles((current) => [...current, ...picked]); }} />
          </div>
          {adding ? (
            <section className={styles.manual} aria-label={text.flight.addTitle}>
              <p className={base.note}>{text.flight.addLead}</p>
              {added && !added.next ? (
                <div className={styles.added} role="status">
                  <p>{text.flight.added(routeName(added.saved, locale))}</p>
                  <div className={styles.start}>
                    <button type="button" className={base.primary} onClick={() => setAdded({ ...added, next: "return" })}>{text.flight.addReturn}</button>
                    <button type="button" className={base.quiet} onClick={() => setAdded({ ...added, next: "another" })}>{text.flight.addAnother}</button>
                    <Link href={`/flights/${encodeURIComponent(added.saved.id)}`} className={base.quiet}>{text.flight.see}</Link>
                  </div>
                </div>
              ) : (
                <FlightForm
                  key={added ? `${added.saved.id}:${added.next}` : "first"}
                  prefill={added ? { date: added.saved.date, ...(added.next === "return" ? { origin: added.saved.destination, destination: added.saved.origin } : {}) } : undefined}
                  onCancel={() => { setAdding(false); setAdded(null); }}
                  onDone={(_id, _log, saved) => { setAdded({ saved, next: null }); router.refresh(); }}
                />
              )}
            </section>
          ) : null}
          {pasting ? <textarea className={base.textarea} style={{ marginTop: 18 }} value={pasted} onChange={(event) => setPasted(event.target.value)} placeholder={text.import.pastePlaceholder} ref={pasteBox} /> : null}
          {files.length ? (
            <div className={styles.picked}>
              {files.map((file, index) => (
                <div key={`${file.name}-${index}`} className={styles.file}>
                  <strong>{file.name}</strong>
                  <span>{size(file.size)}</span>
                  <button type="button" onClick={() => setFiles((current) => current.filter((_, position) => position !== index))}>{text.import.remove}</button>
                </div>
              ))}
            </div>
          ) : null}
          {files.length || pasted.trim() ? (
            <div className={styles.start} style={{ marginTop: 20 }}>
              <button type="button" className={base.primary} onClick={start} disabled={!!busy}>{busy === "upload" ? text.auth.working : text.import.start}</button>
              {files.length ? <span className={base.note}>{text.import.files(formatNumber(files.length, locale))}</span> : null}
            </div>
          ) : null}
          {!viewer && (files.length || pasted.trim() || adding) ? <div style={{ marginTop: 12 }}><Consent parts={publicUi[locale].legal.agreeImport} /></div> : null}
          {error ? <p className={base.error} style={{ marginTop: 14 }}>{errorText(text, error)}</p> : null}

          {unfinished.length && !files.length && !pasted.trim() && !adding ? (
            <section className={base.section}>
              <h2 className={base.sectionTitle}>{text.import.waiting}</h2>
              <div className={styles.picked} style={{ marginTop: 0 }}>
                {unfinished.map((item) => (
                  <Link key={item.id} href={`/import?id=${item.id}${forTwo && `&${forTwo}`}`} className={styles.file} onClick={() => follow(item.id)}>
                    <strong>{item.sources.map((source) => source.name).join(locale === "en" ? ", " : "、")}</strong>
                    <span>{dayOf(item.createdAt, locale)} · {item.status === "reading" ? text.import.waitingState.reading : item.found ? text.import.waitingState.found(formatNumber(item.found, locale)) : item.asked ? text.import.waitingState.asked : text.import.waitingState.failed}</span>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          <section className={base.section}>
            <h2 className={base.sectionTitle}>{text.import.canRead}</h2>
            <div className={styles.formats}>
              {text.import.formats.map(([name, detail]) => <p key={name} className={styles.format}><b>{name}</b><span>{detail}</span></p>)}
            </div>
            <p className={base.note} style={{ marginTop: 18 }}>{text.import.umetrip}</p>
            <p className={base.note} style={{ marginTop: 10 }}>{text.import.border}</p>
            <p className={base.fine} style={{ marginTop: 10 }}>{text.import.privacy}</p>
          </section>
        </>
      ) : null}

      {phase === "loading" ? <p className={base.note}>{error ? errorText(text, error) : text.auth.working}</p> : null}

      {phase === "reading" && draft ? (
        <>
          <h1 className={base.title}>{text.import.title}</h1>
          <div className={styles.reading} aria-live="polite">
            <p className={styles.stage}>{stageText(text, draft.progress, locale)}</p>
            <div className={styles.track}><i style={{ width: `${progressShare(draft.progress) * 100}%` }} /></div>
            <p className={base.note} style={{ marginTop: 16 }}>{text.import.slow}</p>
          </div>
          <Sources text={text} locale={locale} sources={draft.sources} pending />
        </>
      ) : null}

      {(phase === "failed" || (phase === "review" && !rows.length)) && draft ? (
        <Trouble key={round} draft={draft} text={text} locale={locale} email={viewer && viewer.trial === null ? viewer.email : ""} busy={busy === "upload"} error={error} onAgain={again} onUpload={files.length || pasted.trim() ? start : null} onOther={reset} onHand={() => { reset(); setAdding(true); }} onChanged={setDraft} />
      ) : null}

      {phase === "review" && draft && rows.length ? (
        <>
          <h1 className={base.title}>{(chosen.some((row) => row.state === "update" || row.state === "remove") ? text.import.foundChanges : text.import.found)(formatNumber(rows.length, locale), formatNumber(chosen.length, locale))}</h1>
          {draft.sources.filter((source) => source.open).map((source) => {
            // The row the question quotes, so the two readings are of the date it shows.
            const open = rows.filter((item) => item.candidate.other && item.sources.includes(source.name));
            const digits = (source.open!.match(/\d+/g) ?? []).map(Number);
            const row = open.find((item) => [5, 8].every((at) => digits.includes(Number(item.candidate.date.slice(at, at + 2))))) ?? open[0];
            if (!row) return null;
            const other = row.fields.date === row.candidate.other;
            return (
              <div key={source.name} className={styles.ask} role="group" aria-label={source.open}>
                <p>{text.import.open(source.open!)}</p>
                <div className={styles.answers}>
                  <button type="button" aria-pressed={!other} onClick={() => readDates(source.name, false)}>{formatDate(row.candidate.date, locale)}</button>
                  <button type="button" aria-pressed={other} onClick={() => readDates(source.name, true)}>{formatDate(row.candidate.other!, locale)}</button>
                </div>
              </div>
            );
          })}
            <div className={styles.toolbar}>
              <span>{(["new", "update", "remove", "duplicate", "cancelled", "problem"] as const).map((state) => [state, rows.filter((row) => row.state === state).length] as const).filter(([, count]) => count).map(([state, count]) => `${text.import.state[state]} ${formatNumber(count, locale)}`).join(" · ")}</span>
              {rows.some(needsLook) && rows.some((row) => !needsLook(row)) ? <button type="button" aria-pressed={only} onClick={() => setOnly(!only)}>{only ? text.import.showAll : text.import.attention(formatNumber(rows.filter(needsLook).length, locale))}</button> : null}
              <button type="button" onClick={() => {
                const all = chosen.length < rows.filter((row) => !isBlocked(row)).length;
                setEdits((current) => Object.fromEntries(rows.map((row) => [row.key, { ...current[row.key], include: all, fields: current[row.key]?.fields ?? {} }])));
              }}>{chosen.length < rows.filter((row) => !isBlocked(row)).length ? text.import.all : text.import.none}</button>
            </div>
          <ol className={styles.rows}>
            {(only ? rows.filter((row) => needsLook(row) || open === row.key) : rows).map((row) => (
              <Row
                key={row.key}
                row={row}
                edit={edits[row.key]}
                open={open === row.key}
                text={text}
                locale={locale}
                onToggle={(include) => setInclude(row.key, include)}
                onOpen={() => setOpen(open === row.key ? null : row.key)}
                onField={(field, value) => setField(row.key, field, value)}
                onDone={() => finishEdit(row.key)}
                onChoose={(fields) => choose(row.key, fields)}
                onPreview={(on) => setPreview(on && !isBlocked(row) ? [asFlight(row)] : null)}
              />
            ))}
          </ol>
          <div className={styles.bar}>
            <button type="button" className={base.primary} onClick={save} disabled={!!busy || !chosen.length}>{busy === "save" ? text.import.saving : text.import.save(formatNumber(chosen.length, locale))}</button>
            <button type="button" className={base.quiet} onClick={withdraw} disabled={!!busy}>{text.import.discard}</button>
            {error ? <span className={base.error}>{errorText(text, error)}</span> : null}
          </div>
          <Sources text={text} locale={locale} sources={draft.sources} id={draft.id} originals={draft.originals} />
          <Rest draft={draft} text={text} locale={locale} busy={!!busy} onAgain={again} />
          <Keeping draft={draft} text={text} onChanged={setDraft} />
        </>
      ) : null}

      {phase === "saved" && draft ? (
        <div className={styles.done}>
          <h1 className={base.title}>{draft.updated || draft.removed ? text.import.savedAll(formatNumber(draft.added, locale), formatNumber(draft.updated ?? 0, locale), formatNumber(draft.removed ?? 0, locale)) : text.import.saved(formatNumber(draft.added, locale))}</h1>
          {draft.added ? <Tally key={draft.id} flights={lit} text={text} locale={locale} onPlay={setPreview} /> : null}
          <p className={base.lead}>{trial ? text.trial.savedLead : text.import.savedLead}</p>
          {waiting ? (
            <div className={styles.start}>
              <Link href={waiting} className={base.primary}>{words.join.back(join!.name)}</Link>
              <button type="button" className={base.quiet} onClick={reset}>{text.import.again}</button>
            </div>
          ) : trial ? (
            <div className={styles.start}>
              <Link href="/signup" className={base.primary}>{text.trial.keep}</Link>
              <Link href="/" className={base.quiet}>{text.trial.view}</Link>
              <button type="button" className={base.quiet} onClick={reset}>{text.import.again}</button>
            </div>
          ) : (
            <div className={styles.start}>
              <Link href="/log" className={base.primary}>{text.import.view}</Link>
              {links.length ? null : <Link href="/with" className={base.quiet}>{words.index.menu}</Link>}
              <button type="button" className={base.quiet} onClick={reset}>{text.import.again}</button>
              <button type="button" className={base.quiet} onClick={withdraw} disabled={!!busy}>{text.import.undo}</button>
            </div>
          )}
          {error ? <p className={base.error} style={{ marginTop: 12 }}>{errorText(text, error)}</p> : null}
          {failedOf(draft).length ? <><Sources text={text} locale={locale} sources={draft.sources.filter((source) => source.error)} /><Rest draft={draft} text={text} locale={locale} busy={!!busy} onAgain={again} /></> : null}
        </div>
      ) : null}
    </div>
  );
}

const dayOf = (at: number, locale: Locale) => formatDate(new Date(at).toISOString().slice(0, 10), locale);
// The files that went wrong and are still here to be read again.
const failedOf = (draft: Draft) => draft.originals.filter(({ position }) => draft.sources[position]?.error);

function Rest({ draft, text, locale, busy, onAgain }: { draft: Draft; text: AccountCopy; locale: Locale; busy: boolean; onAgain: () => void }) {
  const failed = failedOf(draft).length;
  return failed ? <div className={styles.start} style={{ marginTop: 16 }}><button type="button" className={base.quiet} onClick={onAgain} disabled={busy}>{text.import.readRest(formatNumber(failed, locale))}</button></div> : null;
}

// The files are kept, and the way to have them gone.
function Keeping({ draft, text, onChanged }: { draft: Draft; text: AccountCopy; onChanged: (draft: Draft) => void }) {
  const [sure, setSure] = useState(false);
  if (!draft.originals.length) return null;
  const forget = async () => {
    if (!sure) { setSure(true); return; }
    if ((await call(`/api/imports/${draft.id}`, { body: { action: "forget" } })).ok) onChanged({ ...draft, originals: [] });
  };
  return <p className={`${base.fine} ${styles.keeping}`}>{text.import.keeping} <button type="button" onClick={forget} onBlur={() => setSure(false)}>{sure ? text.import.forgetSure : text.import.forget}</button></p>;
}

// Nothing came of it. Says whose fault that is, and what happens next without
// anyone having to upload the same files again.
function Trouble({ draft, text, locale, email, busy, error, onAgain, onUpload, onOther, onHand, onChanged }: {
  draft: Draft; text: AccountCopy; locale: Locale; email: string; busy: boolean; error: string | null;
  onAgain: () => void; onUpload: (() => void) | null; onOther: () => void; onHand: () => void; onChanged: (draft: Draft) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const noteBox = useRef<HTMLTextAreaElement>(null);
  const words = text.import.trouble, kept = draft.originals.length > 0;
  const codes = [draft.error, ...draft.sources.map((source) => source.error)].filter((code): code is string => !!code);
  const quota = codes.includes("quota") || codes.includes("trial_quota"), ours = quota || codes.some((code) => OURS.has(code));
  const lead = ours ? !kept ? words.gone : quota ? words.quotaLead(email) : words.oursLead(email) : words.nothingLead;
  const canAsk = kept && !ours && !!email && !draft.asked;
  const ask = async () => {
    setState({ busy: true, error: null });
    const result = await call(`/api/imports/${draft.id}`, { body: { action: "ask", note } });
    setState({ busy: false, error: result.ok ? null : result.error });
    if (result.ok) { setAsking(false); onChanged({ ...draft, asked: true }); }
  };
  return (
    <>
      <h1 className={base.title}>{quota ? words.quota : ours ? words.ours : words.nothing}</h1>
      <p className={base.lead}>{lead}{canAsk ? `${locale === "en" ? " " : ""}${words.askLead}` : ""}</p>
      {draft.asked && email ? <p className={base.ok} style={{ marginTop: 12 }}>{text.import.asked(email)}</p> : null}
      {asking ? (
        <div className={styles.asking}>
          <textarea className={base.textarea} value={note} maxLength={600} onChange={(event) => setNote(event.target.value)} placeholder={text.import.askNote} aria-label={text.import.askNote} ref={noteBox} />
          <div className={styles.start}>
            <button type="button" className={base.primary} onClick={ask} disabled={state.busy}>{state.busy ? text.auth.working : text.import.askSend}</button>
            <button type="button" className={base.quiet} onClick={() => setAsking(false)}>{text.settings.keep}</button>
          </div>
        </div>
      ) : (
        <div className={styles.start}>
          {ours && (kept || onUpload) ? <button type="button" className={base.primary} onClick={kept ? onAgain : onUpload!} disabled={busy}>{busy ? text.auth.working : text.import.readAgain}</button> : null}
          <button type="button" className={ours && (kept || onUpload) ? base.quiet : base.primary} onClick={onOther}>{text.import.retry}</button>
          {canAsk ? <button type="button" className={base.quiet} onClick={() => { setAsking(true); requestAnimationFrame(() => noteBox.current?.focus()); }}>{text.import.ask}</button> : null}
          <button type="button" className={base.quiet} onClick={onHand}>{text.flight.add}</button>
        </div>
      )}
      {error || state.error ? <p className={base.error} style={{ marginTop: 14 }}>{errorText(text, error ?? state.error)}</p> : null}
      <Sources text={text} locale={locale} sources={draft.sources} id={draft.id} originals={draft.originals} />
      <Keeping draft={draft} text={text} onChanged={onChanged} />
    </>
  );
}

function progressShare(progress: Progress | null) {
  if (!progress) return 0.04;
  if (progress.stage === "reading") return 0.06;
  if (progress.stage === "extracting") return 0.08 + 0.72 * (progress.total ? progress.done / progress.total : 1);
  return progress.stage === "naming" ? 0.86 : 0.95;
}

function stageText(text: AccountCopy, progress: Progress | null, locale: Locale) {
  if (!progress || progress.stage === "reading") return text.import.stage.reading;
  if (progress.stage === "extracting") return text.import.stage.extracting(formatNumber(progress.done, locale), formatNumber(progress.total, locale));
  return text.import.stage[progress.stage];
}

// A file still kept opens from its name.
function Sources({ text, locale, sources, pending = false, id = "", originals = [] }: { text: AccountCopy; locale: Locale; sources: SourceReport[]; pending?: boolean; id?: string; originals?: Draft["originals"] }) {
  const kept = new Set(originals.map(({ position }) => position));
  return (
    <section className={styles.sources}>
      <h2 className={base.sectionTitle}>{text.import.sources}</h2>
      {sources.map((source, index) => (
        <div key={`${source.name}-${index}`} className={styles.file} data-error={source.error ? "true" : undefined}>
          <strong>{kept.has(index) ? <a href={`/api/imports/${id}/files/${index}`} target="_blank" rel="noreferrer">{source.name}</a> : source.name}</strong>
          <span>{source.error ? errorText(text, source.error) : pending ? size(source.size) : [source.format === "Flyprint" ? brandName[locale] : text.import.kinds[source.format] ?? source.format, source.flights ? text.import.flightsIn(formatNumber(source.flights, locale)) : text.import.read].filter(Boolean).join(" · ")}</span>
          {source.cut || source.skipped || source.unread ? <p>{[source.cut ? text.import.cut(source.cut > 0 ? formatNumber(source.cut, locale) : "") : "", source.skipped ? text.import.skipped(formatNumber(source.skipped, locale)) : "", source.unread ? text.import.unread(formatNumber(source.unread, locale)) : ""].filter(Boolean).join(locale === "en" ? ". " : "。")}</p> : null}
        </div>
      ))}
    </section>
  );
}

const routeName = (saved: { flight: string; origin: string; destination: string }, locale: Locale) => [saved.flight, `${cityOf(saved.origin, locale)} → ${cityOf(saved.destination, locale)}`].filter(Boolean).join(" ");

// What the import came to: its routes drawn on the globe in the order they
// were flown, and a line or two about them.
function Tally({ flights, text, locale, onPlay }: { flights: Flight[]; text: AccountCopy; locale: Locale; onPlay: (flights: Flight[] | null) => void }) {
  const [run, setRun] = useState(0);
  const flown = useMemo(() => flights.filter((flight) => !flight.arriveAt).sort((a, b) => a.date.localeCompare(b.date) || a.depart.localeCompare(b.depart)), [flights]);
  const still = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  useEffect(() => {
    if (flown.length < 2 || still) return;
    // About four seconds however many there are, a few at a time when there are many.
    const steps = Math.min(flown.length, 40), pause = Math.min(420, 4000 / steps);
    let step = 0;
    const timer = setInterval(() => {
      step++;
      if (step > steps) { clearInterval(timer); onPlay(null); return; }
      onPlay(flown.slice(0, Math.ceil((flown.length * step) / steps)));
    }, pause);
    return () => { clearInterval(timer); onPlay(null); };
  }, [flown, still, onPlay, run]);
  if (!flown.length) return null;
  const n = (value: number) => formatNumber(value, locale);
  const far = flown.reduce((best, flight) => flight.km > best.km ? flight : best, flown[0]);
  const first = flown[0];
  return (
    <div className={styles.tally}>
      <p>{text.import.tally(n(flown.reduce((sum, flight) => sum + flight.km, 0)), n(countriesIn(flown).length), n(citiesIn(flown).size))}</p>
      {flown.length > 1 ? <p>{[text.import.longest(cityOf(far.origin, locale), cityOf(far.destination, locale), n(far.km)), text.import.first(formatDate(first.date, locale), cityOf(first.origin, locale), cityOf(first.destination, locale))].join(locale === "en" ? " " : "")}</p> : null}
      {flown.length > 1 && !still ? <button type="button" onClick={() => setRun(run + 1)}>{text.import.replay}</button> : null}
    </div>
  );
}

function Row({ row, edit, open, text, locale, onToggle, onOpen, onField, onDone, onChoose, onPreview }: {
  row: DraftRow; edit: Edit | undefined; open: boolean; text: AccountCopy; locale: Locale;
  onToggle: (include: boolean) => void; onOpen: () => void; onField: (field: keyof Fields, value: string) => void; onDone: () => void; onChoose: (fields: Partial<Fields>) => void; onPreview: (on: boolean) => void;
}) {
  const fields = valueOf(row, edit);
  const blocked = isBlocked(row);
  const included = includedOf(row, edit);
  const known = (code: string, problem: string) => !row.problems.includes(problem as DraftRow["problems"][number]);
  const place = (code: string, problem: string) => known(code, problem)
    ? <>{cityOf(code, locale)}<small>{code}</small></>
    : <em>{code || "?"}</em>;
  const times = fields.depart || fields.arrive ? `${fields.depart || "--:--"}–${fields.arrive || "--:--"}${row.arrivalDayOffset > 0 ? `+${row.arrivalDayOffset}` : ""}` : "";
  const tags: { label: string; tone?: "warn" | "muted" }[] = [];
  if (row.twin) tags.push({ label: text.import.twin(row.twin) });
  else if (row.state === "duplicate") tags.push({ label: row.likely ? text.import.likely : text.import.state.duplicate, tone: row.likely ? undefined : "muted" });
  if (row.state === "cancelled") tags.push({ label: text.import.state.cancelled, tone: "muted" });
  if (row.state === "update") tags.push({ label: text.import.state.update });
  if (row.state === "remove") tags.push({ label: text.import.state.remove, tone: "warn" });
  if (row.upcoming) tags.push({ label: text.import.upcoming });
  if (row.filled) tags.push({ label: row.filled === "old" ? text.import.filledOld : text.import.filled, tone: "warn" });
  // The routes or airports it could be, each one press away.
  const asked: { label: string; answers: { key: string; label: string; fields: Partial<Fields>; chosen: boolean }[] }[] = [];
  if (row.choices && row.choices.length > 1) asked.push({ label: text.import.which, answers: row.choices.map((leg) => ({
    key: leg.origin + leg.destination, label: `${cityOf(leg.origin, locale)} ${leg.origin} → ${cityOf(leg.destination, locale)} ${leg.destination}`, fields: { origin: leg.origin, destination: leg.destination },
    chosen: leg.origin === fields.origin && leg.destination === fields.destination,
  })) });
  else for (const end of ["origin", "destination"] as const) if (row.among?.[end]?.length) asked.push({ label: text.import.among[end], answers: row.among[end].map((code) => ({ key: code, label: `${airportLabel(code, locale)} ${code}`, fields: { [end]: code }, chosen: fields[end] === code })) });
  // A question under the row already says what to look at.
  if (!row.sure && !row.filled && !asked.length && !row.twin) tags.push({ label: text.import.unsure, tone: "warn" });
  const cabin = fields.cabin ? text.flight.cabins[fields.cabin] : "";
  return (
    <li className={styles.row} data-included={included || blocked || asked.length ? "true" : "false"} data-open={open ? "true" : undefined} onMouseEnter={() => onPreview(true)} onMouseLeave={() => onPreview(false)}>
      <button type="button" role="checkbox" aria-checked={included} className={styles.check} disabled={blocked} onClick={() => onToggle(!included)} aria-label={`${fields.flight} ${fields.date}`} />
      <div className={styles.main} onClick={onOpen} role="button" tabIndex={0} aria-expanded={open} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(); } }}>
        <div className={styles.line}>
          <span className={styles.code}>{fields.flight || "—"}</span>
          <span className={styles.route}>{place(fields.origin, "origin")} → {place(fields.destination, "destination")}</span>
        </div>
        <div className={styles.meta}>
          <span>{fields.date ? formatDate(fields.date, locale) : "—"}</span>
          {times ? <span>{times}</span> : null}
          {fields.seat || cabin ? <span>{[cabin, fields.seat].filter(Boolean).join(" ")}</span> : null}
          {row.candidate.passenger ? <span>{text.import.passenger} {row.candidate.passenger}</span> : null}
          {tags.map((tag) => <span key={tag.label} className={styles.tag} data-tone={tag.tone}>{tag.label}</span>)}
        </div>
        {row.state === "update" && row.changes?.length ? (
          <p className={styles.changes}>{row.changes.map((change) => {
            const shown = (value: string) => change.field === "cabin" ? text.flight.cabins[value] ?? value : value;
            return text.import.change(text.import.field[change.field], shown(change.from), shown(change.to));
          }).join(" · ")}</p>
        ) : null}
        {row.problems.length && !asked.length ? <p className={styles.problems}>{row.problems.map((problem) => text.import.problem[problem]).join("；")}</p> : null}
      </div>
      {asked.length && !open ? (
        <div className={styles.asked}>
          {asked.map((question) => (
            <div key={question.label} className={styles.ask} role="group" aria-label={question.label}>
              <p>{question.label}</p>
              <div className={styles.answers}>{question.answers.map((answer) => <button key={answer.key} type="button" aria-pressed={answer.chosen} onClick={() => onChoose(answer.fields)}>{answer.label}</button>)}</div>
            </div>
          ))}
        </div>
      ) : null}
      {open ? (
        <div className={styles.editor}>
          <label><span>{text.import.field.date}</span><input type="date" value={fields.date} onChange={(event) => onField("date", event.target.value)} aria-invalid={row.problems.includes("date") || undefined} /></label>
          <label><span>{text.import.field.flight}</span><input data-code value={fields.flight} onChange={(event) => onField("flight", event.target.value)} maxLength={8} /></label>
          <AirportInput label={text.import.field.origin} value={fields.origin} onChange={(value) => onField("origin", value)} invalid={row.problems.includes("origin")} locale={locale} />
          <AirportInput label={text.import.field.destination} value={fields.destination} onChange={(value) => onField("destination", value)} invalid={row.problems.includes("destination")} locale={locale} side="end" />
          <label><span>{text.import.field.depart}</span><input type="time" value={fields.depart} onChange={(event) => onField("depart", event.target.value)} /></label>
          <label><span>{text.import.field.arrive}</span><input type="time" value={fields.arrive} onChange={(event) => onField("arrive", event.target.value)} /></label>
          <label><span>{text.import.field.seat}</span><input data-code value={fields.seat} onChange={(event) => onField("seat", event.target.value)} maxLength={5} /></label>
          <label><span>{text.import.field.cabin}</span>
            <select value={fields.cabin} onChange={(event) => onField("cabin", event.target.value)}>
              <option value="">—</option>
              {Object.entries(text.flight.cabins).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <div className={styles.editorActions}>
            <button type="button" className={base.primary} onClick={onDone}>{text.import.done}</button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
