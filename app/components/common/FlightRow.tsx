"use client";

import Link from "next/link";
import { useMemo } from "react";
import type { Flight, Link as Linked } from "../../lib/data";
import type { Locale } from "../../lib/i18n";
import { cityOf, coordinatesOf } from "../../lib/places";
import { skyAlong, skyGradient } from "../../lib/daylight";
import { formatDayRange, formatNumber, ui } from "../../lib/copy";
import { toneColor } from "../../lib/palette";
import CarrierMark from "../CarrierMark";
import DayMark from "./DayMark";
import { useArchive } from "../ArchiveProvider";
import styles from "./FlightRow.module.css";

const isMilestone = (count: number) => count === 1 || (count > 0 && count % 50 === 0);

// A flight in a list: when, from where to where, its number and its times.
// ordinal: its place in the whole history, so the 100th can say so. withYear:
// in a list that runs over years without a heading for each.
export default function FlightRow({ flight, ordinal = 0, when, withYear = false, locale, companion, onPreview }: { flight: Flight; ordinal?: number; when?: string; withYear?: boolean; locale: Locale; companion?: Linked; onPreview: (flights: Flight[] | null) => void }) {
  const text = ui[locale];
  const { owner } = useArchive();
  const offset = flight.arrivalDayOffset ?? 0;
  // The sky the flight flew through, as a hairline under it, as the app draws it.
  const sky = useMemo(() => flight.departAt && flight.durationMinutes > 0
    ? skyGradient(skyAlong(coordinatesOf(flight.origin), coordinatesOf(flight.destination), flight.departAt, flight.durationMinutes, 24))
    : null, [flight]);
  return (
    <li>
      <Link
        href={`/flights/${encodeURIComponent(flight.id)}`}
        className={styles.row}
        onMouseEnter={() => onPreview([flight])}
        onMouseLeave={() => onPreview(null)}
        onFocus={() => onPreview([flight])}
        onBlur={() => onPreview(null)}
      >
        <span className={styles.date}>
          {formatDayRange(flight.date, flight.date, locale)}
          {when ? <small data-soon="true" style={{ "--tone": toneColor(owner.tone) } as React.CSSProperties}>{when}</small> : flight.clash ? <small data-clash="true">{text.flight.clash}</small> : isMilestone(ordinal) ? <small>{text.flight.milestone(formatNumber(ordinal, locale))}</small> : withYear ? <small data-year="true">{flight.year}</small> : null}
        </span>
        <span className={styles.route}>
          <span className={styles.codes}><b>{flight.origin}</b><i aria-hidden="true">→</i><b>{flight.destination}</b></span>
          <span className={styles.cityNames}>{cityOf(flight.origin, locale)} → {cityOf(flight.destination, locale)}</span>
        </span>
        <span className={styles.flight}>
          <CarrierMark airline={flight.airline} size={16} />
          <span>{flight.flight}</span>
          {companion ? <i className={styles.dot} style={{ background: toneColor(companion.tone) }} title={text.pair.with(companion.name)} aria-label={text.pair.with(companion.name)} role="img" /> : null}
        </span>
        <span className={styles.time}>
          {flight.depart}
          <small>{flight.arrive}<DayMark days={offset} locale={locale} /></small>
        </span>
        {sky ? <i className={styles.sky} style={{ background: sky }} aria-hidden="true" /> : null}
      </Link>
    </li>
  );
}
