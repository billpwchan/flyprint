"use client";

import { useEffect, useMemo, useRef } from "react";
import { Play, Square } from "lucide-react";
import type { Story } from "../../lib/between";
import { ui } from "../../lib/copy";
import { pairUi } from "../../lib/copy-pair";
import type { Locale } from "../../lib/i18n";
import { H, january, strandsOf, W, yearsOf } from "./shape";
import styles from "./Strands.module.css";

// The years as two strands, one for each of them, with the distance between
// them as the gap; where they were in one place the strands are one. Dragging
// along it asks where both were on a day. The years underneath narrow the
// page to one, as the year bar does elsewhere.
export default function Strands({ story, me, them, since, year, years, at, reading, value, colors, locale, playing, onYear, onScrub, onHold, onPlay }: {
  story: Story;
  // Where each was, day by day from story.from.
  me: (string | undefined)[];
  them: (string | undefined)[];
  // The day of their first flight together: before it one place is a coincidence, not company.
  since: number;
  year: number | null;
  years: Set<number>;
  at: number | null;
  reading: string;
  value: string;
  colors: { me: string; both: string; them: string };
  locale: Locale;
  playing: boolean;
  onYear: (year: number | null) => void;
  onScrub: (day: number | null) => void;
  onHold: (day: number) => void;
  onPlay: () => void;
}) {
  const text = pairUi[locale], time = ui[locale].time;
  const { first, last, start, span } = yearsOf(story);
  const band = useRef<HTMLDivElement>(null);
  const shape = useMemo(() => strandsOf(story, me, them, since), [story, me, them, since]);

  const dayAt = (clientX: number) => {
    const box = band.current!.getBoundingClientRect();
    return Math.round(Math.max(story.from, Math.min(story.to, start + ((clientX - box.left) / box.width) * span)));
  };

  // On a phone a sideways drag reads the strands and a vertical one moves the
  // sheet; the sheet listens for touches itself, so it is told only of its own.
  useEffect(() => {
    const element = band.current;
    if (!element) return;
    let from: { x: number; y: number } | null = null, mode: "read" | "sheet" | null = null;
    const down = (event: TouchEvent) => { from = { x: event.touches[0].clientX, y: event.touches[0].clientY }; mode = null; };
    const move = (event: TouchEvent) => {
      if (!from) return;
      const dx = Math.abs(event.touches[0].clientX - from.x), dy = Math.abs(event.touches[0].clientY - from.y);
      if (!mode && Math.max(dx, dy) > 5) mode = dx >= dy ? "read" : "sheet";
      if (mode !== "sheet") { event.stopPropagation(); if (event.cancelable) event.preventDefault(); }
    };
    element.addEventListener("touchstart", down, { passive: true });
    element.addEventListener("touchmove", move, { passive: false });
    return () => { element.removeEventListener("touchstart", down); element.removeEventListener("touchmove", move); };
  }, []);

  const x = at === null ? null : ((at - start) / span) * 100;
  const column = year === null ? null : { left: ((january(year) - start) / span) * 100, width: ((january(year + 1) - january(year)) / span) * 100 };
  return (
    <div className={styles.strands}>
      <div className={styles.caption}>
        <button type="button" className={styles.all} aria-pressed={year === null} onClick={() => onYear(null)}>{time.all}</button>
        {at === null || playing ? (
          <button type="button" className={styles.play} onClick={onPlay}>
            {playing ? <Square aria-hidden="true" /> : <Play aria-hidden="true" />}{playing ? text.stop : text.play}
          </button>
        ) : <span className={styles.reading} aria-hidden="true">{reading}</span>}
      </div>
      <div
        ref={band}
        className={styles.band}
        role="slider"
        tabIndex={0}
        aria-label={text.band}
        aria-valuemin={story.from}
        aria-valuemax={story.to}
        aria-valuenow={at ?? story.to}
        aria-valuetext={value}
        onPointerDown={(event) => { if (event.button) return; event.currentTarget.setPointerCapture(event.pointerId); onHold(dayAt(event.clientX)); }}
        onPointerMove={(event) => {
          if (event.pointerType === "mouse" && !event.buttons) onScrub(dayAt(event.clientX));
          else if (event.currentTarget.hasPointerCapture(event.pointerId)) onHold(dayAt(event.clientX));
        }}
        onPointerLeave={(event) => { if (event.pointerType === "mouse" && !event.buttons) onScrub(null); }}
        onKeyDown={(event) => {
          const step = { ArrowLeft: -7, ArrowDown: -7, ArrowRight: 7, ArrowUp: 7, PageDown: -91, PageUp: 91 }[event.key];
          const next = event.key === "Home" ? story.from : event.key === "End" ? story.to : step ? (at ?? story.to) + step : null;
          if (next === null) return;
          event.preventDefault();
          onHold(Math.max(story.from, Math.min(story.to, next)));
        }}
      >
        {column ? <i className={styles.column} style={{ left: `${column.left}%`, width: `${column.width}%` }} /> : null}
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="strands-gap" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={colors.me} stopOpacity="0.3" />
              <stop offset="0.5" stopColor={colors.me} stopOpacity="0.02" />
              <stop offset="0.5" stopColor={colors.them} stopOpacity="0.02" />
              <stop offset="1" stopColor={colors.them} stopOpacity="0.3" />
            </linearGradient>
          </defs>
          <path d={shape.gap} fill="url(#strands-gap)" />
          <path d={shape.me} className={styles.strand} stroke={colors.me} />
          <path d={shape.them} className={styles.strand} stroke={colors.them} />
          <path d={shape.joined} className={styles.joined} stroke={colors.both} />
        </svg>
        {x !== null ? <i className={styles.cursor} data-glide={playing ? "true" : undefined} style={{ left: `${x}%` }} /> : null}
      </div>
      <div className={styles.years} role="group" aria-label={time.label}>
        {Array.from({ length: last - first + 1 }, (_, index) => first + index).map((entry) => (
          <button key={entry} type="button" aria-pressed={entry === year} aria-label={String(entry)} disabled={!years.has(entry)} onClick={() => onYear(entry === year ? null : entry)}>
            {String(entry).slice(2)}
          </button>
        ))}
      </div>
    </div>
  );
}
