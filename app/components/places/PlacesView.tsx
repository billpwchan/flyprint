"use client";

import { useMemo } from "react";
import type { Flight } from "../../lib/data";
import { citiesIn, countriesIn, newCitiesByYear, visitsOf, type City } from "../../lib/footprint";
import { buildInsights, yearCounts } from "../../lib/insights";
import { cityOf, coordinatesOf, kmBetween, metroOf, near } from "../../lib/places";
import { homesOf, residenceOf, wasHome } from "../../lib/residence";
import { buildTrips, comingsOf, type Trip } from "../../lib/trips";
import { yearReport } from "../../lib/years";
import { carriersIn, typesIn } from "../../lib/fleet";
import { pathPoints } from "../../lib/network";
import { formatNumber, ui } from "../../lib/copy";
import { fleetUi } from "../../lib/copy-fleet";
import { planUi } from "../../lib/copy-plan";
import type { Locale } from "../../lib/i18n";
import { useLocale } from "../LocaleProvider";
import { useArchive, useViewer } from "../ArchiveProvider";
import Homes from "./Homes";
import { useScene, useStage, type Scene } from "../stage/StageContext";
import { useYearParam } from "../shell/address";
import { Lens, useTitle } from "../common/Lens";
import Readings, { type Reading } from "../common/Readings";
import { usePin } from "../common/usePin";
import ScopeFigures from "../common/ScopeFigures";
import { ImageryCredit } from "../common/CityImage";
import ShareCard from "../cards/ShareCard";
import { archiveReadings, yearReadings } from "./readings";
import { CarrierList, TypeLineup } from "../fleet/parts";
import { Aloft, Cities, Countries, Distance } from "./Footprint";
import { toneColor } from "../../lib/palette";
import common from "../common/common.module.css";
import styles from "./Footprint.module.css";

// The third of the three parts, the footprint, as the app draws it: how many
// flights and how far, the distance coiled round the Earth, every hour aloft,
// the findings (each lights its flights on the globe), the aircraft at true
// scale, the airlines, the countries as outlines and the cities from above.
export default function PlacesView({ year: serverYear }: { year: number | null }) {
  const { locale, currentYear } = useLocale();
  const text = ui[locale];
  const fleet = fleetUi[locale];
  const { setPreview } = useStage();
  const [year, setYear] = useYearParam("/places", serverYear);
  const archive = useArchive(), { flights: scoped, owner } = archive;
  const tone = toneColor(owner.tone);
  const counts = useMemo(() => yearCounts(scoped), [scoped]);
  const list = useMemo(() => year ? scoped.filter((flight) => flight.year === year) : scoped, [scoped, year]);
  const countries = useMemo(() => countriesIn(list), [list]);
  const cities = useMemo(() => citiesIn(list), [list]);
  const allTrips = useMemo(() => buildTrips(scoped), [scoped]);
  const since = useMemo(() => year ? { year, first: new Map(countriesIn(scoped).map((country) => [country.iso, country.first])) } : undefined, [scoped, year]);
  const viewer = useViewer();
  // The homes of the year in view: a city moved away from in 2019 is a visit in 2024.
  const homes = useMemo(() => homesOf(archive).filter((home) => !year || (Number(home.from.slice(0, 4)) <= year && (!home.to || Number(home.to.slice(0, 4)) >= year))), [archive, year]);
  const types = useMemo(() => typesIn(list), [list]);
  const carriers = useMemo(() => carriersIn(list).length, [list]);
  const insights = useMemo(() => buildInsights(scoped), [scoped]);
  const readings = useMemo(() => {
    if (year) {
      const report = yearReport(scoped, year, allTrips);
      return report.flights.length ? yearReadings(report, locale, counts[0]?.year === year) : [];
    }
    return [...archiveReadings(insights, scoped, locale, currentYear).filter((reading) => reading.key !== "type"), ...composeReadings(list, cities, allTrips, locale)];
  }, [year, scoped, allTrips, locale, counts, insights, currentYear, list, cities]);
  const [pinned, setPinned] = usePin(`${year ?? "all"}`);
  useTitle(year ? `${text.nav.places} · ${year}` : text.nav.places);

  const pinnedCountry = countries.find((country) => `country:${country.iso}` === pinned) ?? null;
  const pinnedReading = readings.find((reading) => reading.key === pinned) ?? null;
  const ranked = useMemo(() => [...cities.values()].sort((a, b) => b.arrivals - a.arrivals), [cities]);
  const scene = useMemo<Scene>(() => {
    const focus = pinnedCountry?.flights ?? pinnedReading?.flights ?? (year && list.length ? list : null);
    return {
      flights: scoped,
      focus,
      pinned: pinnedCountry ? pinnedCountry.cities.map((city) => city.code) : ranked.slice(0, 6).map((city) => city.code),
      camera: pinnedCountry
        ? { kind: "fit", points: pinnedCountry.cities.map((city) => coordinatesOf(city.code)), maxZoom: 4.5 }
        : pinnedReading && pinnedReading.frame !== false ? { kind: "fit", points: pathPoints(pinnedReading.flights), maxZoom: 5 } : { kind: "world", around: year && list.length ? list : undefined },
      cameraKey: `places:${year ?? "all"}:${pinned ?? ""}`,
    };
  }, [scoped, list, year, pinnedCountry, pinnedReading, ranked, pinned]);
  useScene(scene);

  const n = (value: number) => formatNumber(value, locale);
  return (
    <Lens counts={counts} year={year} onYear={setYear} onPreviewYear={(value) => setPreview(value ? scoped.filter((flight) => flight.year === value) : null)}>
      {!list.length ? !year && archive.ahead.length ? (
        <>
          <h1 className={common.headline}>{planUi[locale].noneYet}</h1>
          <p className={common.lead}>{planUi[locale].noneYetLead}</p>
        </>
      ) : <h1 className={common.empty}>{year ? text.years.empty(year) : "—"}</h1> : (
        <>
          <ScopeFigures flights={list} locale={locale} year={year} action={<ShareCard request={{ kind: "year", year }} />} />
          <Distance flights={list} locale={locale} tone={tone} />
          <Aloft flights={list} locale={locale} />
          {readings.length ? <div className={styles.findings}><Readings readings={readings} pinned={pinned} onPin={setPinned} onPreview={setPreview} label={text.readings.title} /></div> : null}
          {types.length ? (
            <section className={styles.part}>
              <header className={styles.partHead}>
                <h2><b>{n(types.length)}</b><span>{fleet.types}</span></h2>
                <p>{fleet.scale}</p>
              </header>
              <TypeLineup types={types} locale={locale} onPreview={setPreview} titled={false} />
            </section>
          ) : null}
          {carriers ? <section className={styles.part}>
            <header className={styles.partHead}>
              <h2><b>{n(carriers)}</b><span>{fleet.carrierCount(n(carriers))}</span></h2>
            </header>
            <CarrierList flights={list} locale={locale} onPreview={setPreview} title={fleet.carriers} titled={false} />
          </section> : null}
          <Countries countries={countries} since={since} locale={locale} tone={tone} pinned={pinned} onPin={setPinned} onPreview={setPreview} />
          <Cities trips={allTrips} year={year} homes={homes} cities={cities} locale={locale} onPreview={setPreview} />
          {viewer && !year ? <Homes /> : null}
          <ImageryCredit locale={locale} />
        </>
      )}
    </Lens>
  );
}

function composeReadings(list: Flight[], cities: Map<string, City>, trips: Trip[], locale: Locale): Reading[] {
  const text = ui[locale];
  const n = (value: number) => formatNumber(value, locale);
  const city = (code: string) => cityOf(code, locale);
  const readings: Reading[] = [];
  const all = [...cities.values()];
  const touching = (metros: Set<string>) => list.filter((flight) => metros.has(metroOf(flight.origin)) || metros.has(metroOf(flight.destination)));

  // Where they have lived, in the order they first moved there, drawn as the flights that moved them.
  const lived: { code: string; year: string }[] = [];
  for (const entry of residenceOf(list).homes) if (!lived.some((seen) => near(seen.code, entry.code))) lived.push({ code: entry.code, year: entry.from.slice(0, 4) });
  if (lived.length > 1) {
    readings.push({
      key: "homes",
      title: text.places.homes(n(lived.length)),
      detail: text.readings.list(lived.map((entry) => text.places.homeSince(city(entry.code), entry.year))),
      flights: buildTrips(list).filter((trip) => trip.kind === "move").flatMap((trip) => trip.flights),
    });
  }

  const growth = newCitiesByYear(trips);
  const record = Math.max(0, ...growth.map((entry) => entry.cities.length)), peaks = growth.filter((entry) => entry.cities.length === record);
  // One new city is no record, and neither is a year level with another.
  if (growth.length > 2 && record > 1 && peaks.length === 1) {
    const peak = peaks[0];
    const metros = new Set(peak.cities.map((entry) => entry.metro));
    readings.push({
      key: "growth",
      title: text.places.growth(peak.year, n(peak.cities.length)),
      detail: peak.cities.length > 8 ? text.readings.listMore(peak.cities.slice(0, 8).map((entry) => city(entry.code))) : text.readings.list(peak.cities.map((entry) => city(entry.code))),
      flights: touching(metros).filter((flight) => flight.year === peak.year),
    });
  }

  // Counted as the cities below are, so changing planes somewhere is not going there.
  const visits = visitsOf(trips);
  const been = (entry: City) => visits.get(entry.metro) ?? 0;
  const away = all.filter((entry) => !wasHome(list, entry.code)).sort((a, b) => been(b) - been(a) || b.last.localeCompare(a.last));
  const most = away.length ? been(away[0]) : 0;
  const first = away.filter((entry) => been(entry) === most);
  if (most > 1 && first.length <= 3) {
    const rest = away.slice(first.length, first.length + 3).filter((entry) => been(entry) > 1).map((entry) => text.years.airlineJoin(city(entry.code), n(been(entry))));
    readings.push({
      key: "most",
      title: text.places.most(first.map((entry) => city(entry.code)), n(most)),
      detail: rest.length ? text.places.mostRest(text.readings.list(rest)) : "",
      flights: touching(new Set(first.map((entry) => entry.metro))),
    });
  }

  // The farthest they went, from where they lived at the time.
  const reach = [...trips].reverse().flatMap((trip) => comingsOf(trip).map((coming) => ({ ...coming, home: trip.home, km: kmBetween(trip.home, coming.code) }))).filter((coming) => Number.isFinite(coming.km));
  if (reach.length) {
    const far = reach.reduce((best, coming) => coming.km > best.km ? coming : best);
    // Flown straight there, it is that flight's distance, as everywhere else.
    const direct = list.find((flight) => [flight.origin, flight.destination].map(metroOf).sort().join() === [metroOf(far.home), far.metro].sort().join());
    readings.push({
      key: "far",
      title: text.places.farthest(city(far.code)),
      detail: text.places.farthestDetail(city(far.home), n(direct?.km ?? Math.round(far.km))),
      flights: touching(new Set([far.metro])),
    });
  }
  return readings;
}
