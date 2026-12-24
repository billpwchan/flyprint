"use client";

import { useEffect, useRef } from "react";
import type { Flight } from "../../lib/data";
import { dayText, FAR_KM, kmBetweenCodes, type Crossing, type Reunion, type Story } from "../../lib/between";
import { dayOf } from "../../lib/residence";
import { cityOf } from "../../lib/places";
import { formatDate, formatDayRange, formatMonth, formatNumber, formatTripRange } from "../../lib/copy";
import { pairUi } from "../../lib/copy-pair";
import type { Locale } from "../../lib/i18n";
import common from "../common/common.module.css";
import styles from "./Chapters.module.css";

// One thing that happened between them: the day the globe shows for it and
// the flights that led there. gap: how far apart they were, null when the
// mark is two people passing through one place.
// at: where both of them were at the time, when the end of that day finds one of them elsewhere.
export type Chapter = { key: string; day: number; at?: string; title: string; detail: string; flights: string[]; before: boolean; mark: "one" | "touch" | "apart" };

// The story in the order it happened: the times they nearly met, the first
// flight together, each time they came back to one place, and the farthest apart.
export function chaptersOf(story: Story, name: string, byId: Map<string, Flight>, locale: Locale): Chapter[] {
  const text = pairUi[locale], n = (value: number) => formatNumber(value, locale), city = (code: string) => cityOf(code, locale), date = (value: string) => formatDate(value, locale);
  // The year is said once, unless the days fall either side of New Year.
  const missed = ({ date: came, days, first: who }: Extract<Crossing, { kind: "miss" }>) => {
    const left = dayText(dayOf(came) - days);
    return text.missDetail(who === "me", name, date(left), left.slice(0, 4) === came.slice(0, 4) ? formatDayRange(came, came, locale) : date(came));
  };
  const crossing = (entry: Crossing, index: number): Chapter => {
    const base = { key: `crossing:${index}`, day: dayOf(entry.date), before: true };
    switch (entry.kind) {
      case "airport": return { ...base, title: text.airport(city(entry.code)), at: entry.code, detail: text.airportGap(date(entry.date), entry.minutes), flights: [entry.mine, entry.theirs], mark: "touch" };
      case "same": return { ...base, title: text.same(city(entry.code), n(entry.days)), detail: formatTripRange(entry.date, entry.until, locale), flights: [entry.mine, entry.theirs], mark: "touch" };
      case "miss": return { ...base, title: text.miss(city(entry.code), entry.days), detail: missed(entry), flights: [entry.mine, entry.theirs], mark: "apart" };
      case "visit": return { ...base, title: text.visit(entry.who === "me", name, city(entry.code), entry.times), detail: text.visitDetail(date(entry.date), entry.times), flights: entry.flights, mark: "touch" };
      case "neighbours": return { ...base, title: text.neighbours(city(entry.code)), detail: `${formatMonth(entry.date, locale)} – ${formatMonth(entry.until, locale)}`, flights: [], mark: "touch" };
    }
  };
  const reunion = (entry: Reunion): Chapter => {
    const days = n(entry.days), place = city(entry.code), mine = entry.who === "me";
    return {
      key: `reunion:${entry.date}`, day: dayOf(entry.date), before: false, mark: "one", detail: date(entry.date),
      title: entry.how === "met" ? text.met(days, place) : text[entry.how](days, mine, name, place),
      flights: (entry.how === "met" ? [entry.mine, entry.theirs] : [mine ? entry.mine : entry.theirs]).filter((id): id is string => !!id),
    };
  };
  const first = story.first ? byId.get(story.first) : undefined;
  const { farthest } = story;
  const after: Chapter[] = [
    ...(first ? [{ key: "first", day: dayOf(first.date) + (first.arrivalDayOffset ?? 0), title: text.first, detail: [date(first.date), `${city(first.origin)}—${city(first.destination)}`, first.flight].filter(Boolean).join(" · "), flights: [first.id], before: false, mark: "one" as const }] : []),
    ...story.reunions.map(reunion),
    ...(farthest && farthest.km > FAR_KM ? [{ key: "farthest", day: dayOf(farthest.date), title: text.farthest(n(farthest.km)), detail: `${date(farthest.date)} · ${text.eachIn(city(farthest.mine), name, city(farthest.theirs))}`, flights: [], before: false, mark: "apart" as const }] : []),
  ].sort((a, b) => a.day - b.day);
  return [...story.crossings.map(crossing), ...after];
}

// How far apart, as the strands above draw it: two marks with a gap, two that touch, or one.
function Mark({ kind }: { kind: Chapter["mark"] }) {
  return <span className={styles.mark} data-kind={kind} aria-hidden="true"><i /><i /></span>;
}

export default function Chapters({ chapters, active, flown, crossed, colors, locale, onOpen, onPeek }: {
  chapters: Chapter[];
  active: string | null;
  // Whether they have flown together, which divides the story in two.
  flown: boolean;
  // Whether they were ever in one place before that, rather than only near it.
  crossed: boolean;
  colors: { me: string; both: string; them: string };
  locale: Locale;
  onOpen: (chapter: Chapter) => void;
  onPeek: (chapter: Chapter | null) => void;
}) {
  const text = pairUi[locale];
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // A pointer crossing the list on its way elsewhere does not turn the globe.
  const peek = (chapter: Chapter | null) => {
    window.clearTimeout(timer.current);
    if (chapter) timer.current = window.setTimeout(() => onPeek(chapter), 160); else onPeek(null);
  };
  const part = (title: string, list: Chapter[]) => list.length ? (
    <section className={styles.part} aria-label={title}>
      <h2 className={common.sectionTitle}>{title}</h2>
      <ol>
        {list.map((chapter) => (
          <li key={chapter.key}>
            <button
              type="button"
              className={styles.chapter}
              data-chapter={chapter.key}
              aria-pressed={active === chapter.key}
              onClick={() => { window.clearTimeout(timer.current); onOpen(chapter); }}
              onMouseEnter={() => peek(chapter)}
              onMouseLeave={() => peek(null)}
            >
              <Mark kind={chapter.mark} />
              <span><strong>{chapter.title}</strong><small>{chapter.detail}</small></span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  ) : null;
  return (
    <div className={styles.chapters} style={{ "--me": colors.me, "--them": colors.them, "--both": colors.both } as React.CSSProperties}>
      {part(flown ? text.before : crossed ? text.beforeNone : text.beforeMissed, chapters.filter((chapter) => chapter.before))}
      {part(flown ? text.after : text.afterNone, chapters.filter((chapter) => !chapter.before))}
    </div>
  );
}

// Days the two were known to be in one place, from `since` on.
export function daysTogether(me: (string | undefined)[], them: (string | undefined)[], from: number, since: number, year: number | null) {
  let days = 0;
  for (let index = Math.max(0, since - from); index < me.length; index++) {
    if (year && Number(dayText(from + index).slice(0, 4)) !== year) continue;
    const a = me[index], b = them[index];
    if (a && b && kmBetweenCodes(a, b) === 0) days++;
  }
  return days;
}
