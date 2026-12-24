"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, Search } from "lucide-react";
import { STATES, type Held, type Owner, type Sheet, type State } from "../../lib/admin";
import { registerAtlas } from "../../lib/atlas";
import { formatNumber } from "../../lib/copy";
import { accountUi } from "../../lib/copy-account";
import { carrierName } from "../../lib/i18n";
import { cityOf } from "../../lib/places";
import { useAddressParam } from "../shell/address";
import { call } from "../account/api";
import FlightForm from "../flight/FlightForm";
import { useDesk, useWhen } from "./AdminFrame";
import { FlightTitle, SkyLanes, Sure, Who, useArrows, useNameOf, useOrigin } from "./parts";
import styles from "./Admin.module.css";

// Every stored flight on one sheet. Whose, which state and the words searched
// live in the address; the flight picked opens beside the sheet with all of
// its fields.

const PATH = "/admin/flights";
const idOf = (flight: Held) => `${flight.owner}/${flight.id}`;
type Query = { who: string; state: string; q: string; at: string };

export default function FlightsView({ first, counts, owners, asked, wrong }: { first: Sheet; counts: Record<State, number>; owners: Owner[]; asked: Query; wrong: { id: string; key: string }[] }) {
  const { text, locale, version, changed, say } = useDesk();
  const people = useNameOf(owners);
  const [who, setWho] = useAddressParam("who", PATH, asked.who);
  const [state, setState] = useAddressParam("state", PATH, asked.state);
  const [q, setQ] = useAddressParam("q", PATH, asked.q);
  const [at, setAt] = useAddressParam("at", PATH, asked.at);
  const [typed, setTyped] = useState(asked.q);
  const [sheet, setSheet] = useState(first);
  const [adding, setAdding] = useState(false);
  registerAtlas(sheet.atlas);

  useEffect(() => { const timer = setTimeout(() => setQ(typed.trim()), 180); return () => clearTimeout(timer); }, [typed, setQ]);
  const read = useCallback(async (offset: number, signal?: AbortSignal) => {
    const response = await fetch(`/api/admin?${new URLSearchParams({ view: "flights", owner: who, state, q, offset: String(offset) })}`, { signal }).catch(() => null);
    if (!response?.ok) return;
    const next = (await response.json()) as Sheet;
    registerAtlas(next.atlas);
    setSheet((current) => offset ? { ...next, flights: [...current.flights, ...next.flights.filter((flight) => !current.flights.some((item) => idOf(item) === idOf(flight)))], atlas: { places: { ...current.atlas.places, ...next.atlas.places }, carriers: { ...current.atlas.carriers, ...next.atlas.carriers }, countries: { ...current.atlas.countries, ...next.atlas.countries } } } : next);
  }, [who, state, q]);
  const asking = `${who}|${state}|${q}|${version}`;
  const answered = useRef(`${asked.who}|${asked.state}|${asked.q}|${version}`);
  useEffect(() => {
    if (answered.current === asking) return;
    answered.current = asking;
    const controller = new AbortController();
    read(0, controller.signal);
    return () => controller.abort();
  }, [asking, read]);

  const list = sheet.flights;
  // Beside the sheet there is always a flight: the one picked, else the first.
  const index = Math.max(0, list.findIndex((flight) => idOf(flight) === at));
  const flight = list[index] as Held | undefined, shown = flight ? idOf(flight) : "";
  const body = useRef<HTMLDivElement>(null);
  useArrows((step) => { const next = list[Math.max(0, Math.min(list.length - 1, index + step))]; if (next) { setAdding(false); setAt(idOf(next)); } }, () => setAt(""));
  useEffect(() => { body.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [at]);
  // More rows as the end comes near.
  const end = useRef<HTMLButtonElement>(null);
  const loading = useRef(false);
  const more = useCallback(async () => { if (loading.current) return; loading.current = true; await read(list.length); loading.current = false; }, [read, list.length]);
  useEffect(() => {
    if (!end.current) return;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) more(); }, { rootMargin: "600px" });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [more]);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.key === "/" && !(event.target as HTMLElement).closest("input, textarea, select")) || (event.key === "k" && (event.metaKey || event.ctrlKey))) { event.preventDefault(); search.current?.focus(); search.current?.select(); }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const remove = async (target: Held) => {
    const result = await call(`/api/flights/${encodeURIComponent(target.id)}`, { method: "DELETE", owner: target.owner });
    if (result.ok) { setAt(""); changed({ text: text.removed, log: result.log }); } else say({ text: text.failed, wrong: true });
  };

  return (
    <div className={styles.sheetPage} data-open={at || adding ? "true" : undefined}>
      <div className={styles.sheet}>
        <div className={styles.filters}>
          <label className={styles.search}><Search aria-hidden="true" /><input ref={search} type="search" value={typed} placeholder={text.searchFlights} aria-label={text.searchFlights} onChange={(event) => setTyped(event.target.value)} /></label>
          <OwnerSelect owners={owners} value={who} onChange={setWho} all={text.everyone} label={text.columns.owner} />
          <div className={styles.states} role="group">
            {STATES.map((key) => <button key={key} type="button" aria-pressed={(state || "all") === key} onClick={() => setState(key === "all" ? "" : key)}>{text.state[key]}<small>{formatNumber(counts[key], locale)}</small></button>)}
          </div>
          {q || who || state ? <span className={styles.count}>{text.shown(formatNumber(sheet.total, locale))}</span> : null}
          <button type="button" className={styles.add} onClick={() => { setAt(""); setAdding(true); }}><Plus aria-hidden="true" />{text.add}</button>
        </div>
        <div ref={body} className={styles.table} role="grid" aria-label={text.flights} aria-rowcount={sheet.total}>
          <div className={styles.tableHead} role="row">{(["owner", "date", "flight", "route", "time", "aircraft", "seat"] as const).map((key) => <span key={key} role="columnheader" data-column={key}>{text.columns[key]}</span>)}</div>
          {list.map((item) => {
            const off = wrong.find((entry) => entry.id === idOf(item));
            return (
              <button key={idOf(item)} type="button" role="row" className={styles.tableRow} aria-selected={!adding && idOf(item) === shown} data-wrong={off ? "true" : undefined} onClick={() => { setAdding(false); setAt(idOf(item)); }}>
                <span data-column="owner"><Who owner={people.owner(item.owner)} /></span>
                <span data-column="date">{item.date}</span>
                <span data-column="flight"><FlightTitle flight={item} bare /></span>
                <span data-column="route"><b>{item.origin}</b> {cityOf(item.origin, locale)} <i>→</i> <b>{item.destination}</b> {cityOf(item.destination, locale)}</span>
                <span data-column="time" data-faint={item.timeSource === "estimated" ? "true" : undefined}>{item.depart ? `${item.depart} – ${item.arrive}${item.arrivalDayOffset ? ` +${item.arrivalDayOffset}` : ""}` : "—"}</span>
                <span data-column="aircraft">{item.aircraft?.model ?? ""}</span>
                <span data-column="seat">{item.seat}</span>
              </button>
            );
          })}
          {list.length ? null : <p className={styles.note}>{text.noFlights}</p>}
          {list.length < sheet.total ? <button ref={end} type="button" className={styles.more} onClick={more}>{text.more}</button> : null}
        </div>
      </div>
      <aside className={styles.inspector}>
        {adding ? <AddFlight owners={owners} who={who} onClose={() => setAdding(false)} />
          : flight ? <FlightFile key={shown} flight={flight} owners={owners} atlas={sheet.atlas} wrong={wrong.find((entry) => entry.id === shown)} onClose={() => setAt("")} onRemove={() => remove(flight)} />
          : null}
      </aside>
    </div>
  );
}

export function OwnerSelect({ owners, value, onChange, all, label }: { owners: Owner[]; value: string; onChange: (id: string) => void; all?: string; label: string }) {
  const { text } = useDesk();
  const owner = owners.find((item) => item.id === value);
  return (
    <label className={styles.ownerSelect}>
      {owner ? <Who owner={owner} /> : <span>{all ?? label}</span>}
      <select value={value} aria-label={label} onChange={(event) => onChange(event.target.value)}>
        {all ? <option value="">{all}</option> : null}
        {owners.map((item) => <option key={item.id} value={item.id}>{item.guest ? text.trial : item.name}</option>)}
      </select>
    </label>
  );
}

function AddFlight({ owners, who, onClose }: { owners: Owner[]; who: string; onClose: () => void }) {
  const { text, changed } = useDesk();
  const [owner, setOwner] = useState(who || owners[0]?.id || "");
  return (
    <div className={styles.file}>
      <h2 className={styles.fileTitle}>{text.add}</h2>
      <div className={styles.addTo}><span>{text.addTo}</span><OwnerSelect owners={owners} value={owner} onChange={setOwner} label={text.addTo} /></div>
      <FlightForm owner={owner} onCancel={onClose} onDone={(_, log) => { onClose(); changed({ text: text.added, log }); }} />
    </div>
  );
}

function FlightFile({ flight, owners, atlas, wrong, onClose, onRemove }: { flight: Held; owners: Owner[]; atlas: Sheet["atlas"]; wrong?: { key: string }; onClose: () => void; onRemove: () => void }) {
  const { text, locale, changed, busy } = useDesk();
  const when = useWhen();
  const people = useNameOf(owners);
  const origin = useOrigin();
  const [editing, setEditing] = useState(false);
  const [others, setOthers] = useState<Held[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin?${new URLSearchParams({ view: "same", owner: flight.owner, id: flight.id })}`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() as Promise<{ flights: Held[] }> : { flights: [] }).then(({ flights }) => setOthers(flights)).catch(() => {});
    return () => controller.abort();
  }, [flight.owner, flight.id]);
  const cabins = accountUi[locale].flight.cabins as Record<string, string>;
  const fields: [string, React.ReactNode][] = [
    [text.fields.aircraft, flight.aircraft?.model],
    [text.fields.registration, flight.aircraft?.registration],
    [text.fields.seat, flight.seat],
    [text.fields.cabin, flight.cabin ? cabins[flight.cabin] ?? flight.cabin : ""],
    [text.fields.time, flight.depart ? text.timeSource[flight.timeSource] : ""],
    [text.fields.km, `${formatNumber(flight.km, locale)} km`],
    [text.fields.operation, flight.operation ? `${flight.operation.flight} ${carrierName(flight.operation.airline, locale)}` : ""],
    [text.fields.from, flight.importId ? <Link key="from" href={`/admin/imports?at=${flight.importId}`}>{origin(flight)}</Link> : origin(flight)],
    [text.fields.createdAt, when.moment(flight.createdAt)],
    [text.fields.updatedAt, flight.updatedAt > flight.createdAt ? when.moment(flight.updatedAt) : ""],
    [text.fields.id, <code key="id">{flight.id}</code>],
  ];
  const timed = flight.departAt !== undefined && flight.lands > flight.departAt;
  return (
    <div className={styles.file}>
      <header>
        <Who owner={people.owner(flight.owner)} />
        <button type="button" className={`${styles.quiet} ${styles.phoneClose}`} onClick={onClose}>{text.close}</button>
      </header>
      <h2 className={styles.fileTitle}><FlightTitle flight={flight} /><small>{when.day(flight.date)}</small></h2>
      {editing ? <FlightForm flight={flight} owner={flight.owner} onCancel={() => setEditing(false)} onDone={(_, log) => { setEditing(false); changed({ text: text.done, log }); }} /> : (
        <>
          {wrong ? <Link className={styles.wrongLine} href={`/admin?at=${encodeURIComponent(wrong.key)}`}>{text.inQuestion}</Link> : null}
          {timed ? <div className={styles.fileLane}><SkyLanes flights={[flight]} atlas={atlas} /></div> : null}
          <dl className={styles.fields}>{fields.filter(([, value]) => value).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} onClick={() => setEditing(true)}>{text.edit}</button>
            <Sure sure={text.removeSure} disabled={busy} onSure={onRemove}>{text.remove}</Sure>
          </div>
          {others.length ? (
            <section>
              <h3 className={styles.sectionTitle}>{text.alsoLogged}</h3>
              <ul className={styles.plain}>{others.map((other) => <li key={idOf(other)}><Who owner={people.owner(other.owner)} /><span>{other.origin}–{other.destination} {other.depart} – {other.arrive}{other.depart === flight.depart && other.arrive === flight.arrive ? ` · ${text.same}` : ""}</span></li>)}</ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
