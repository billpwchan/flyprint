"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { changesOf, citiesIn, connectionsOf, visitDays, visitsIn } from "../../lib/footprint";
import { airportName, type Locale } from "../../lib/i18n";
import { airportLabel, cityOf, coordinatesOf, countryName, metroOf } from "../../lib/places";
import { pathPoints } from "../../lib/network";
import { newestFirst } from "../../lib/order";
import { buildTrips, isAway } from "../../lib/trips";
import { formatDate, formatNumber, ui } from "../../lib/copy";
import { useLocale } from "../LocaleProvider";
import { useArchive, useClock } from "../ArchiveProvider";
import { countdownOf, hasLanded } from "../../lib/plan";
import { countdownText, planUi } from "../../lib/copy-plan";
import { useScene, useStage, type Scene } from "../stage/StageContext";
import DetailHead from "../common/Pager";
import TripRow from "../common/TripRow";
import FlightRow from "../common/FlightRow";
import { fleetUi } from "../../lib/copy-fleet";
import { Figures, useTitle } from "../common/Lens";
import CountryMark from "../common/CountryMark";
import { CityHero, ImageryCredit } from "../common/CityImage";
import { homesOf, isHomeOn, type Home } from "../../lib/residence";
import { toneColor } from "../../lib/palette";
import Gone from "../common/Gone";
import common from "../common/common.module.css";
import own from "./PlaceView.module.css";
import AirportDiagram, { extentOf } from "./AirportDiagram";
import type { AirportRunways } from "../../lib/runways";

const SHOWN = 6;
const ROWS = 8;

export default function PlaceView({ metro, runways }: { metro: string; runways: Record<string, AirportRunways> }) {
  const { locale } = useLocale();
  const text = ui[locale];
  const { setPreview } = useStage();
  const archive = useArchive(), { flights, ahead, all, owner } = archive;
  const clock = useClock();
  const city = useMemo(() => citiesIn(flights).get(metro) ?? null, [flights, metro]);
  // A city only booked so far still has a page: when the first visit is, and its airports.
  const booked = useMemo(() => citiesIn(ahead).get(metro) ?? null, [ahead, metro]);
  // The next visit: the first booked trip that goes there, not the flight home or a change of planes.
  const nextVisit = useMemo(() => visitsIn(buildTrips(all)).find((coming) => coming.metro === metro && booked?.flights.some((flight) => metroOf(flight.destination) === metro && coming.date >= flight.date) && coming.date >= clock.today && !isHomeOn(all, coming.date, coming.code))?.date ?? null, [all, booked, metro, clock.today]);
  const place = city ?? booked;
  const connections = useMemo(() => connectionsOf(flights, metro), [flights, metro]);
  const trips = useMemo(() => buildTrips(all)
    .filter((trip) => isAway(trip) && [trip.destination, ...trip.stays].some((code) => metroOf(code) === metro)), [all, metro]);
  // Counted as the list of cities counts them, over what has been flown.
  const flown = useMemo(() => buildTrips(flights), [flights]);
  const days = useMemo(() => visitDays(flown, metro), [flown, metro]);
  const visits = days.length, changes = changesOf(flown).get(metro) ?? 0;
  const [expanded, setExpanded] = useState(false);
  // Every flight that left from here or landed here, newest first.
  const [side, setSide] = useState<"city" | "from" | "to">("city");
  const here = useMemo(() => [...(city?.flights ?? [])].sort(newestFirst), [city]);
  const leaving = useMemo(() => here.filter((flight) => metroOf(flight.origin) === metro), [here, metro]);
  const arriving = useMemo(() => here.filter((flight) => metroOf(flight.destination) === metro), [here, metro]);
  const listed = side === "from" ? leaving : side === "to" ? arriving : here;
  // Nights spent here away from home, and the spans this was home.
  const nights = useMemo(() => flown.reduce((sum, trip) => sum + trip.gaps.filter((gap) => gap.kind === "stay" && metroOf(gap.at) === metro).reduce((total, gap) => total + gap.nights, 0), 0), [flown, metro]);
  const lived = useMemo(() => homesOf(archive).filter((home) => metroOf(home.code) === metro), [archive, metro]);

  const scene = useMemo<Scene>(() => ({
    flights,
    focus: place?.flights ?? null,
    pinned: place ? [place.code, ...connections.slice(0, 6).map((entry) => entry.code)] : [],
    camera: place ? { kind: "fit", points: pathPoints(place.flights), maxZoom: 5, anchor: coordinatesOf(place.code) } : { kind: "world" },
    cameraKey: `place:${metro}`,
  }), [flights, place, connections, metro]);
  useScene(scene);
  useTitle(place ? cityOf(place.code, locale) : text.nav.places);

  if (!place) {
    return (
      <div className={common.detail}>
        <DetailHead backHref="/places" backLabel={text.nav.places} previous={null} next={null} />
        <Gone>{text.place.notFound}</Gone>
      </div>
    );
  }

  const name = cityOf(place.code, locale);
  const n = (value: number) => formatNumber(value, locale);
  const airportList = [...place.airports.entries()].sort((a, b) => b[1] - a[1]);
  // A visit is told by the day it began. A city never stayed in, a home or a
  // place planes were changed at, is told by its flights.
  const on = (date: string) => formatDate(date, locale);
  const lead = city
    ? visits > 1 ? text.place.lead(on(days[0]), on(days.at(-1)!))
      : visits ? text.place.once(on(days[0]))
      : city.flights.length > 1 ? (city.first === city.last ? text.place.sameDay(on(city.first)) : text.place.touched(on(city.first), on(city.last)))
      : (city.arrivals ? text.place.landed : text.place.left)(on(city.first))
    : nextVisit ? planUi[locale].firstVisit(on(nextVisit)) : "";
  const nextLine = city && nextVisit ? planUi[locale].nextVisit(on(nextVisit)) : "";
  const surveyed = airportList.map(([code]) => code).filter((code) => runways[code]?.runways.length);
  // One scale for every airport of the city, wide enough for the largest either way.
  // Never closer than 1.5 km of ground, so a single short strip still reads as one.
  const span = Math.max(1500, ...surveyed.map((code) => { const extent = extentOf(runways[code].runways); return Math.max(extent.width, extent.height / 0.62); })) * 1.22;
  const max = connections[0]?.count ?? 1;
  const shown = expanded ? connections : connections.slice(0, SHOWN);
  return (
    <div className={common.detail}>
      <DetailHead backHref="/places" backLabel={text.nav.places} previous={null} next={null} />
      <section aria-labelledby="place-title">
        <CityHero code={place.code} eyebrow={countryName(place.country, locale)} mark={<CountryMark iso={place.country} city={coordinatesOf(place.code)} size={56} color={toneColor(owner.tone)} />}>
          <h1 id="place-title" className={common.headline}>{name}</h1>
        </CityHero>
        <p className={own.where}>
          {airportList.map(([code]) => <span key={code}>{airportLabel(code, locale)} <b>{code}</b></span>)}
        </p>
        {city ? (
          <Figures items={[
            { value: n(city.flights.length), label: placeWords[locale].flights(city.flights.length) },
            ...(visits ? [{ value: n(visits), label: placeWords[locale].visits(visits) }] : []),
            ...(changes ? [{ value: n(changes), label: placeWords[locale].changes(changes) }] : []),
            ...(nights ? [{ value: n(nights), label: placeWords[locale].nights(nights) }] : []),
            { value: (days[0] ?? city.first).slice(0, 4), label: placeWords[locale].first },
          ]} />
        ) : null}
        {lived.length ? <p className={own.lived}>{livedLine(lived, flights.reduce((first, flight) => flight.date < first ? flight.date : first, "9999"), locale)}</p> : null}
        <p className={common.lead}>{lead}{nextLine ? `${locale === "en" ? " " : ""}${nextLine}` : ""}</p>
      </section>

      {connections.length ? (
        <section className={common.section} aria-labelledby="connections-title">
          <header className={own.connectionHead}>
            <h2 id="connections-title" className={common.sectionTitle}>{text.place.connections}</h2>
            <span aria-hidden="true">{text.place.out}</span>
            <span aria-hidden="true">{text.place.back}</span>
          </header>
          <ol className={own.connections}>
            {shown.map((entry) => {
              const other = cityOf(entry.code, locale);
              return (
                <li key={entry.metro}>
                  <Link
                    href={`/log?q=${encodeURIComponent(`route:${metro}/${entry.metro}`)}`}
                    onMouseEnter={() => setPreview(entry.flights)}
                    onMouseLeave={() => setPreview(null)}
                    onFocus={() => setPreview(entry.flights)}
                    onBlur={() => setPreview(null)}
                  >
                    <span className={own.connectionName}>{other}</span>
                    <span className={own.track}><i style={{ width: `${(entry.count / max) * 100}%` }} /></span>
                    <span className={own.connectionCount} data-none={entry.out ? undefined : "true"} aria-label={`${text.place.out} ${n(entry.out)}`}>{n(entry.out)}</span>
                    <span className={own.connectionCount} data-none={entry.back ? undefined : "true"} aria-label={`${text.place.back} ${n(entry.back)}`}>{n(entry.back)}</span>
                  </Link>
                </li>
              );
            })}
          </ol>
          {connections.length > SHOWN && !expanded ? (
            <button type="button" className={own.more} onClick={() => setExpanded(true)}>{text.place.showAll(n(connections.length))}</button>
          ) : null}
        </section>
      ) : null}

      {booked ? (
        <section className={common.section} aria-labelledby="place-ahead">
          <h2 id="place-ahead" className={common.sectionTitle}>{planUi[locale].ahead}</h2>
          <ol>
            {booked.flights.map((flight) => <FlightRow key={flight.id} flight={flight} locale={locale} when={countdownText(countdownOf(flight, clock), flight.depart, locale, true)} onPreview={setPreview} />)}
          </ol>
        </section>
      ) : null}

      {here.length ? <section className={common.section} aria-labelledby="place-flights">
        <header className={own.flightsHead}>
          <h2 id="place-flights" className={common.sectionTitle}>{text.place.flights}</h2>
          {leaving.length && arriving.length ? (
            <div className={own.sides} role="group" aria-labelledby="place-flights">
              {([["city", text.place.either, here], ["from", text.place.leaving, leaving], ["to", text.place.arriving, arriving]] as const).map(([key, label, list]) => (
                <button key={key} type="button" aria-pressed={side === key} onClick={() => setSide(key)}>{label} <span>{n(list.length)}</span></button>
              ))}
            </div>
          ) : null}
        </header>
        <ol>
          {listed.slice(0, ROWS).map((flight) => <FlightRow key={flight.id} flight={flight} locale={locale} withYear onPreview={setPreview} />)}
        </ol>
        {listed.length > ROWS ? <Link href={`/log?q=${encodeURIComponent(`${side}:${metro}`)}`} className={own.more}>{fleetUi[locale].all(n(listed.length))}</Link> : null}
      </section> : null}

      {trips.length ? (
        <section className={common.section} aria-labelledby="place-trips">
          <h2 id="place-trips" className={common.sectionTitle}>{city ? text.place.trips : planUi[locale].tripsHere}</h2>
          <ol className={common.tripList}>
            {trips.map((trip) => {
              const next = trip.flights.find((flight) => !hasLanded(flight, clock.now));
              const when = !next ? undefined : next === trip.flights[0] ? countdownText(countdownOf(next, clock), next.depart, locale, true) : planUi[locale].underway;
              return <TripRow key={trip.id} trip={trip} locale={locale} onPreview={setPreview} withYear when={when} at={metro} />;
            })}
          </ol>
        </section>
      ) : null}
      {surveyed.length ? (
        <section className={common.section} aria-labelledby="airports-title">
          <h2 id="airports-title" className={common.sectionTitle}>{text.place.airports}</h2>
          {surveyed.map((code) => {
            const { runways: list, unsurveyed } = runways[code];
            const longest = Math.max(...list.map((runway) => runway[7]), ...unsurveyed);
            return (
              <figure key={code} className={own.airport}>
                <AirportDiagram runways={list} span={span} label={airportName(code, locale, code)} />
                <figcaption>
                  <b>{code}</b><span>{airportLabel(code, locale)}</span><span>{text.place.runways(n(list.length + unsurveyed.length), n(longest))}</span>
                  {unsurveyed.length ? <span>{text.place.unsurveyed(n(unsurveyed.length))}</span> : null}
                </figcaption>
              </figure>
            );
          })}
        </section>
      ) : null}
      <ImageryCredit locale={locale} />
    </div>
  );
}

type Word = (count: number) => string;
const one = (single: string, many: string): Word => (count) => count === 1 ? single : many;
const placeWords: Record<Locale, { flights: Word; visits: Word; changes: Word; nights: Word; first: string }> = {
  "zh-Hans": { flights: () => "班", visits: () => "次到访", changes: () => "次转机", nights: () => "晚", first: "第一次" },
  "zh-Hant": { flights: () => "班", visits: () => "次到訪", changes: () => "次轉機", nights: () => "晚", first: "第一次" },
  en: { flights: one("flight", "flights"), visits: one("visit", "visits"), changes: one("connection", "connections"), nights: one("night", "nights"), first: "first" },
};

// "2019 年起住在这里", or the spans it was home: "2016–2019 住在这里". The
// first home was home before the record begins, so its start is not known.
function livedLine(homes: Home[], begins: string, locale: Locale) {
  if (homes.length === 1 && homes[0].from <= begins) {
    const until = homes[0].to?.slice(0, 4);
    if (until) return locale === "en" ? `Home until ${until}` : locale === "zh-Hant" ? `在這裡住到 ${until} 年` : `在这里住到 ${until} 年`;
    return locale === "en" ? "Home" : locale === "zh-Hant" ? "一直住在這裡" : "一直住在这里";
  }
  const spans = homes.map((home) => {
    const from = home.from.slice(0, 4), to = home.to?.slice(0, 4);
    if (!to) return locale === "en" ? `since ${from}` : `${from} 年起`;
    return from === to ? from : `${from}–${to}`;
  });
  const joined = spans.join(locale === "en" ? ", " : "、");
  if (locale === "en") return `Home ${joined}`;
  const here = locale === "zh-Hant" ? "住在這裡" : "住在这里";
  return homes.length === 1 && !homes[0].to ? `${joined}${here}` : `${joined} ${here}`;
}
