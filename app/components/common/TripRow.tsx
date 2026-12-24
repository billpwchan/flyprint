"use client";

import Link from "next/link";
import type { Flight } from "../../lib/data";
import { formatDayRange, formatTripRange } from "../../lib/copy";
import type { Locale } from "../../lib/i18n";
import { coordinatesOf, countryOf, metroOf } from "../../lib/places";
import { tripFacts, tripPath, tripTitle } from "../../lib/titles";
import { companionsOf, type Trip } from "../../lib/trips";
import { toneColor } from "../../lib/palette";
import Owner from "./Owner";
import CountryMark from "./CountryMark";
import CityImage from "./CityImage";
import { useArchive, useLinks } from "../ArchiveProvider";
import styles from "./common.module.css";

// A trip in a list, the way the app lists it: the destination from above,
// its name and dates, and a line of what it was. note: what to say in place
// of who came along, on a page already about them. when: how soon a trip
// still ahead begins, in place of the year. linked: whether the row opens the
// trip's page, which only the owner has. at: the city whose page this is; a
// trip named after another says how it came through here, and one named after
// it leads with its dates, or every row would say the same.
export default function TripRow({ trip, locale, onPreview, withYear = false, note, when, linked = true, at }: { trip: Trip; locale: Locale; onPreview: (flights: Flight[] | null) => void; withYear?: boolean; note?: string; when?: string; linked?: boolean; at?: string }) {
  const links = useLinks();
  const { owner } = useArchive();
  const companion = companionsOf(trip).map(({ id }) => links.get(id)).find(Boolean);
  const facts = at && metroOf(trip.destination) !== at ? tripFacts(trip, locale, tripPath(trip, locale)) : tripFacts(trip, locale);
  const here = at !== undefined && metroOf(trip.destination) === at && trip.kind !== "return";
  const iso = countryOf(trip.destination);
  const inside = (
    <>
        <CityImage code={trip.destination} className={styles.tripImage} fallback={<CountryMark iso={iso} city={coordinatesOf(trip.destination)} size={30} color={toneColor(owner.tone)} />} />
        <span className={styles.tripMain}>
          <span className={styles.tripLine}>
            <strong data-quiet={trip.kind === "return" ? "true" : undefined}>{here ? formatTripRange(trip.start, trip.end, locale) : tripTitle(trip, locale)}</strong>
            {here ? null : (
              <span className={styles.tripDate}>
                {withYear && !when ? formatTripRange(trip.start, trip.end, locale) : formatDayRange(trip.start, trip.end, locale)}
              </span>
            )}
          </span>
          <span className={styles.tripLine}>
            <span className={styles.tripFacts}>{facts}</span>
            {when ? <small className={styles.tripSoon} style={{ "--tone": toneColor(owner.tone) } as React.CSSProperties}>{when}</small>
              : note !== undefined ? <small className={styles.tripNote}>{note}</small>
              : companion ? <Owner color={toneColor(companion.tone)} label={companion.name} /> : null}
          </span>
        </span>
    </>
  );
  const hover = { onMouseEnter: () => onPreview(trip.flights), onMouseLeave: () => onPreview(null) };
  return (
    <li>
      {linked ? (
        <Link href={`/trips/${encodeURIComponent(trip.id)}`} className={styles.trip} {...hover} onFocus={() => onPreview(trip.flights)} onBlur={() => onPreview(null)}>
          {inside}
        </Link>
      ) : <div className={styles.trip} data-still="" {...hover}>{inside}</div>}
    </li>
  );
}
