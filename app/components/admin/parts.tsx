"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Held, Join, Outcome, Owner, Source } from "../../lib/admin";
import type { AdminCopy } from "../../lib/copy-admin";
import type { Atlas } from "../../lib/data";
import { formatDuration, formatLegDate, formatNumber } from "../../lib/copy";
import { skyAlong, skyGradient } from "../../lib/daylight";
import { toneColor } from "../../lib/palette";
import { daysBetween } from "../../lib/plan";
import { cityOf } from "../../lib/places";
import CarrierMark from "../CarrierMark";
import { useDesk, useWhen } from "./AdminFrame";
import styles from "./Admin.module.css";

export const toneStyle = (tone: number) => ({ "--tone": toneColor(tone) }) as React.CSSProperties;

export function useNameOf(owners: Owner[]) {
  const { text } = useDesk();
  const byId = new Map(owners.map((owner) => [owner.id, owner]));
  return { owner: (id: string) => byId.get(id), name: (id: string) => { const owner = byId.get(id); return owner ? (owner.guest ? text.trial : owner.name) : id; }, tone: (id: string) => byId.get(id)?.tone ?? 0 };
}

export function Who({ owner, small }: { owner: Pick<Owner, "name" | "tone"> & { guest?: boolean } | undefined; small?: boolean }) {
  const { text } = useDesk();
  if (!owner) return null;
  return <span className={styles.who} data-small={small ? "true" : undefined} style={toneStyle(owner.tone)}><i aria-hidden="true" />{owner.guest ? text.trial : owner.name}</span>;
}

// A press that cannot be taken lightly asks for a second one.
export function Sure({ children, sure, onSure, disabled, className }: { children: React.ReactNode; sure: string; onSure: () => void; disabled?: boolean; className?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 5000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button type="button" className={`${className ?? styles.quiet} ${styles.danger}`} data-armed={armed ? "true" : undefined} disabled={disabled} onBlur={() => setArmed(false)}
      onClick={() => { if (armed) { setArmed(false); onSure(); } else setArmed(true); }}>{armed ? sure : children}</button>
  );
}

// Pasted text is read as a file of this name.
export const nameOfSource = (source: Source, text: AdminCopy) => source.name && source.name !== "pasted.txt" ? source.name : text.pasted;

// How a read ended, by shape as well as colour.
export function OutcomeMark({ kind }: { kind: Outcome }) {
  return (
    <svg className={styles.outcome} data-kind={kind} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      {kind === "failed" ? <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" /> : kind === "saved" ? <circle cx="6" cy="6" r="4" /> : kind === "undone" || kind === "dropped" ? <path d="M2 6h8" /> : <circle cx="6" cy="6" r="3.5" />}
    </svg>
  );
}

// A flight by its number; one without goes by its route where that is not
// written beside it already.
export function FlightTitle({ flight, bare }: { flight: Held; bare?: boolean }) {
  if (!flight.flight && !flight.airline) return <span className={styles.flightTitle}>{bare ? <span className={styles.faint}>—</span> : <b>{flight.origin}–{flight.destination}</b>}</span>;
  return <span className={styles.flightTitle}><CarrierMark airline={flight.airline} size={18} /><b>{flight.flight || "—"}</b></span>;
}

// Where a stored flight came from, the first thing that tells an old booking
// from the one that was flown.
export function useOrigin() {
  const { text } = useDesk();
  const when = useWhen();
  return (flight: Held) => flight.importId ? `${text.fromImport} ${when.day(flight.createdAt)}` : text.fromHand;
}

// Flights as bars on one line of time, each in the light it flew through.
// What cannot be right is marked where it happens: the stretch two flights
// share, or the gap too short to cross.
export function SkyLanes({ flights, joins = [], atlas, owners, actions }: { flights: Held[]; joins?: Join[]; atlas: Atlas; owners?: Owner[]; actions?: (flight: Held) => React.ReactNode }) {
  const { text, locale } = useDesk();
  const origin = useOrigin();
  const start = Math.min(...flights.map((flight) => flight.departAt ?? 0)), end = Math.max(...flights.map((flight) => flight.lands));
  const pad = (end - start) * 0.02, from = start - pad, span = end - start + pad * 2 || 1;
  const at = (instant: number) => ((instant - from) / span) * 100;
  const places = atlas.places;
  return (
    <ol className={styles.lanes} data-actions={actions ? "true" : undefined}>
      {flights.map((flight, index) => {
        const left = at(flight.departAt ?? from), width = at(flight.lands) - left;
        const a = places[flight.origin]?.coordinates, b = places[flight.destination]?.coordinates;
        const minutes = (flight.lands - (flight.departAt ?? flight.lands)) / 60_000;
        const sky = a && b && flight.departAt !== undefined && minutes > 0 ? skyGradient(skyAlong(a, b, flight.departAt, minutes, 24)) : undefined;
        const join = joins.find((item) => item.a === flights[index - 1]?.id && item.b === flight.id);
        const before = join ? flights[index - 1] : null;
        const edges = before ? (flight.departAt! < before.lands ? [flight.departAt!, Math.min(before.lands, flight.lands)] : [before.lands, flight.departAt!]) : null;
        const owner = owners?.find((item) => item.id === flight.owner);
        return (
          <li key={`${flight.owner}/${flight.id}`}>
            {join && edges ? (
              <div className={styles.join} data-kind={join.kind}>
                <div><i style={{ left: `${at(edges[0])}%`, width: `${Math.max(0.6, at(edges[1]) - at(edges[0]))}%` }} aria-hidden="true" />
                  <span style={at(edges[0]) > 55 ? { right: `${100 - at(edges[1])}%` } : { left: `${at(edges[0])}%` }}>{join.kind === "overlap" || flight.departAt! < before!.lands ? text.overlapBy(formatDuration(Math.round((edges[1] - edges[0]) / 60_000), locale)) : text.gapOf(formatDuration(join.minutes, locale), join.km ? formatNumber(join.km, locale) : "")}</span></div>
              </div>
            ) : null}
            <div className={styles.lane}>
              <div className={styles.laneText}>
                {owner ? <Who owner={owner} small /> : null}
                <p><FlightTitle flight={flight} /><span>{formatLegDate(flight.date, locale)}</span></p>
                <p className={styles.faint}>{[cityOf(flight.origin, locale), cityOf(flight.destination, locale)].join(" → ")}</p>
                <p className={styles.faint}>{[flight.aircraft?.registration || flight.aircraft?.model, flight.seat, origin(flight)].filter(Boolean).join(" · ")}</p>
              </div>
              <div className={styles.laneTime}>
                <i style={{ left: `${left}%`, width: `${width}%`, background: sky }} aria-hidden="true" />
                <p data-narrow={width < 24 ? "true" : undefined} style={width < 24 ? (left > 60 ? { right: `${100 - left - width}%` } : { left: `${left}%` }) : { left: `${left}%`, width: `${width}%` }}>
                  <span><b>{flight.origin}</b> {flight.depart}</span>
                  <span>{flight.arrive}{flight.arrivalDayOffset ? <sup>{flight.arrivalDayOffset > 0 ? "+" : ""}{flight.arrivalDayOffset}</sup> : null} <b>{flight.destination}</b></span>
                </p>
              </div>
              {actions ? <div className={styles.laneActions}>{actions(flight)}</div> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// Rows against days: who did what, when. Each mark says its day and what it
// stands for when pointed at.
export type Mark = { day: string; kind: "saved" | "failed" | "draft" | "visit" | "signup"; size?: number; tip: string };
export type BoardRow = { key: string; href?: string; lead: React.ReactNode; figures: React.ReactNode[]; marks: Mark[]; tone?: number };
const DAY_WIDTH = 24;
export function Board({ rows, today, heads, label, dense }: { rows: BoardRow[]; today: string; heads: string[]; label: string; dense?: boolean }) {
  const { text, locale } = useDesk();
  const when = useWhen();
  const head = useRef<HTMLDivElement>(null);
  const [days, setDays] = useState(42);
  const [back, setBack] = useState(0);
  useLayoutEffect(() => {
    const element = head.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setDays(Math.max(10, Math.min(70, Math.floor(entry.contentRect.width / DAY_WIDTH)))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const first = rows.flatMap((row) => row.marks.map((mark) => mark.day)).sort()[0] ?? today;
  const age = (day: string) => daysBetween(day, today);
  const left = (day: string) => ((days - 1 - (age(day) - back) + 0.5) / days) * 100;
  const inView = (day: string) => { const ago = age(day) - back; return ago >= 0 && ago < days; };
  const dates = Array.from({ length: days }, (_, index) => new Date(Date.parse(today) - (back + days - 1 - index) * 86_400_000).toISOString().slice(0, 10));
  const older = age(first) >= back + days;
  return (
    <section className={styles.board} data-dense={dense ? "true" : undefined} aria-label={label} style={{ "--figures": heads.length } as React.CSSProperties}>
      <div className={styles.boardHead}>
        <div className={styles.boardPaging}>
          <button type="button" disabled={!older} onClick={() => setBack(back + days)}>{text.earlier}</button>
          {back ? <button type="button" onClick={() => setBack(Math.max(0, back - days))}>{text.later}</button> : null}
        </div>
        {heads.map((name) => <span key={name}>{name}</span>)}
        <div ref={head} className={styles.boardDays} aria-hidden="true">
          {dates.map((date, index) => new Date(date).getUTCDay() === 1 && index < days - 2 ? <span key={date} style={{ left: `${(index / days) * 100}%` }}>{when.day(date)}</span> : null)}
          {back ? null : <span data-today="true">{text.today}</span>}
        </div>
      </div>
      <ul>
        {rows.map((row) => {
          const body = (
            <>
              <div className={styles.boardLead}>{row.lead}</div>
              {row.figures.map((figure, index) => <span key={heads[index]} className={styles.boardFigure}>{figure}</span>)}
              <div className={styles.boardStrip} style={row.tone === undefined ? undefined : toneStyle(row.tone)}>
                {row.marks.filter((mark) => inView(mark.day)).map((mark) => (
                  <i key={`${mark.day}${mark.kind}`} data-kind={mark.kind} data-tip={`${when.day(mark.day)}  ${mark.tip}`} data-side={left(mark.day) > 70 ? "left" : undefined}
                    style={{ left: `${left(mark.day)}%`, "--size": `${mark.size ?? 9}px` } as React.CSSProperties} />
                ))}
              </div>
            </>
          );
          return <li key={row.key}>{row.href ? <Link href={row.href} className={styles.boardRow}>{body}</Link> : <div className={styles.boardRow}>{body}</div>}</li>;
        })}
      </ul>
      <span className="visually-hidden">{formatNumber(rows.length, locale)}</span>
    </section>
  );
}
// The area grows with the count, from a dot to about a day's width.
export const sizeOf = (count: number) => Math.round(Math.min(22, 6 + Math.sqrt(count) * 1.9));

// Counts a day as columns, today on the right.
export function DayColumns({ days, today, length = 42, tip }: { days: { day: string; count: number }[]; today: string; length?: number; tip: (day: string, count: number) => string }) {
  const counts = new Map(days.map((item) => [item.day, item.count]));
  const list = Array.from({ length }, (_, index) => { const day = new Date(Date.parse(today) - (length - 1 - index) * 86_400_000).toISOString().slice(0, 10); return { day, count: counts.get(day) ?? 0 }; });
  const top = Math.max(1, ...list.map((item) => item.count));
  const when = useWhen();
  return (
    <div className={styles.dayColumns}>
      <div>{list.map(({ day, count }, index) => <i key={day} data-tip={tip(when.day(day), count)} data-side={index > length * 0.6 ? "left" : undefined} data-empty={count ? undefined : "true"} style={{ "--rise": `${(count / top) * 100}%` } as React.CSSProperties} />)}</div>
      <p><span>{when.day(list[0].day)}</span><span>{when.day(today)}</span></p>
    </div>
  );
}

// ↑ and ↓ move through a list while no field has the keyboard.
export function useArrows(move: (step: 1 | -1) => void, onEscape?: () => void) {
  const latest = useRef({ move, onEscape });
  useEffect(() => { latest.current = { move, onEscape }; });
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || (event.target as HTMLElement).closest("input, textarea, select, [role=listbox]")) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); latest.current.move(event.key === "ArrowDown" ? 1 : -1); }
      else if (event.key === "Escape") latest.current.onEscape?.();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
}
