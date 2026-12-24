"use client";

import Link from "next/link";
import { useMemo } from "react";
import type { Flight } from "../../lib/data";
import type { Locale } from "../../lib/i18n";
import { EARTH_CIRCUMFERENCE_KM, MOON_DISTANCE_KM } from "../../lib/geo";
import { lightRGBA, skyAlong } from "../../lib/daylight";
import { cityOf, coordinatesOf, countryName, metroOf } from "../../lib/places";
import { formatNumber, roughly } from "../../lib/copy";
import { isRough } from "../../lib/insights";
import { accountUi } from "../../lib/copy-account";
import { changesOf, visitsOf, type City, type Country } from "../../lib/footprint";
import type { Home } from "../../lib/residence";
import type { Trip } from "../../lib/trips";
import CityImage from "../common/CityImage";
import CountryMark from "../common/CountryMark";
import styles from "./Footprint.module.css";

// The footprint drawn rather than listed, section by section as the app
// draws it (RecordsView.swift): the distance coiled round the Earth, every
// hour aloft as a square of the sky outside, the countries as their own
// outlines and the cities as they look from above.

const t = (locale: Locale, hans: string, hant: string, en: string) => locale === "en" ? en : locale === "zh-Hant" ? hant : hans;
const decimal = (value: number, locale: Locale, digits = 1) => new Intl.NumberFormat(locale, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(value);

function Head({ value, unit, detail }: { value: string; unit: string; detail?: string }) {
  return (
    <header className={styles.head}>
      <h2><b>{value}</b><span>{unit}</span></h2>
      {detail ? <p>{detail}</p> : null}
    </header>
  );
}

// The distance wound round the Earth: one turn for each lap of the equator,
// the last drawn as far as it got.
export function Distance({ flights, locale, tone }: { flights: Flight[]; locale: Locale; tone: string }) {
  const km = flights.reduce((sum, flight) => sum + flight.km, 0);
  const laps = km / EARTH_CIRCUMFERENCE_KM;
  const share = km / MOON_DISTANCE_KM;
  const percent = `${decimal(share * 100, locale, share < 0.1 ? 1 : 0)}%`;
  const coil = useMemo(() => {
    const side = 260, center = side / 2, earth = side * 0.2, outer = side / 2 - 6;
    const gap = Math.min(7, (outer - earth - 10) / Math.max(1, laps));
    const steps = Math.max(60, Math.round(laps * 160));
    const turns = laps * 2 * Math.PI;
    const points: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const theta = (turns * i) / steps;
      const r = earth + 9 + (gap * theta) / (2 * Math.PI);
      points.push(`${(center + r * Math.sin(theta)).toFixed(1)},${(center - r * Math.cos(theta)).toFixed(1)}`);
    }
    const r = earth + 9 + gap * laps;
    return { side, center, earth, outer, path: `M${points.join("L")}`, end: [center + r * Math.sin(turns), center - r * Math.cos(turns)] };
  }, [laps]);
  return (
    <section className={styles.section}>
      <Head
        value={decimal(laps, locale, laps < 0.1 ? 2 : 1)}
        unit={t(locale, "圈地球", "圈地球", decimal(laps, locale) === "1" ? "time around the Earth" : "times around the Earth")}
        detail={t(locale, `${formatNumber(km, locale)} 公里，是到月球距离的 ${percent}`, `${formatNumber(km, locale)} 公里，是到月球距離的 ${percent}`, `${formatNumber(km, locale)} km, ${percent} of the way to the Moon`)}
      />
      <svg className={styles.coil} viewBox={`0 0 ${coil.side} ${coil.side}`} aria-hidden="true" style={{ "--tone": tone } as React.CSSProperties}>
        <defs>
          <radialGradient id="coil-earth" cx="0.35" cy="0.35" r="0.7">
            <stop offset="0" stopColor="rgb(31, 38, 51)" />
            <stop offset="1" stopColor="rgb(13, 15, 20)" />
          </radialGradient>
          <linearGradient id="coil-line" gradientUnits="userSpaceOnUse" x1={coil.center} y1={coil.center} x2={coil.center + coil.outer} y2={coil.center + coil.outer}>
            <stop offset="0" stopColor={tone} stopOpacity="0.35" />
            <stop offset="1" stopColor={tone} />
          </linearGradient>
          <filter id="coil-glow" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="3" /></filter>
        </defs>
        <circle cx={coil.center} cy={coil.center} r={coil.earth} fill="url(#coil-earth)" stroke="rgba(135, 174, 221, 0.35)" strokeWidth="1" />
        <path d={coil.path} fill="none" stroke={tone} strokeOpacity="0.35" strokeWidth="2.5" filter="url(#coil-glow)" />
        <path d={coil.path} fill="none" stroke="url(#coil-line)" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={coil.end[0]} cy={coil.end[1]} r="3.5" fill="#fff" />
      </svg>
    </section>
  );
}

// Every hour aloft as one square, coloured by the sky outside the window at
// that hour; a row is a day.
export function Aloft({ flights, locale }: { flights: Flight[]; locale: Locale }) {
  const { cells, dark, lit, bare } = useMemo(() => {
    const cells: string[] = [];
    let dark = 0, lit = false, bare = false;
    for (const flight of flights) {
      const count = Math.max(1, Math.round(flight.durationMinutes / 60));
      const sky = flight.departAt && flight.durationMinutes > 0
        ? skyAlong(coordinatesOf(flight.origin), coordinatesOf(flight.destination), flight.departAt, flight.durationMinutes, 24)
        : null;
      if (!sky?.light.length) {
        bare = true;
        for (let i = 0; i < count; i++) cells.push("rgba(153, 166, 191, 0.16)");
        continue;
      }
      lit = true;
      if (sky.light.every((point) => point.degrees < 0)) dark += 1;
      for (let hour = 0; hour < count; hour++) {
        const at = (hour + 0.5) / count;
        const next = Math.max(0, sky.light.findIndex((point) => point.at >= at));
        const a = sky.light[Math.max(0, next - 1)], b = sky.light[next];
        const k = b.at > a.at ? Math.max(0, Math.min(1, (at - a.at) / (b.at - a.at))) : 0;
        const [r, g, bl, alpha] = lightRGBA(a.degrees + (b.degrees - a.degrees) * k);
        cells.push(`rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(bl)}, ${Math.max(0.16, alpha).toFixed(2)})`);
      }
    }
    return { cells, dark, lit, bare };
  }, [flights]);
  const minutes = flights.reduce((sum, flight) => sum + flight.durationMinutes, 0);
  const hours = roughly(formatNumber(Math.round(minutes / 60), locale), isRough(flights), locale), single = Math.round(minutes / 60) === 1;
  // Less than a day is told in hours.
  const brief = minutes < 1440;
  const columns = cells.length > 1200 ? 48 : 24;
  return (
    <section className={styles.section}>
      <Head
        value={roughly(decimal(minutes / (brief ? 60 : 1440), locale), isRough(flights), locale)}
        unit={brief ? t(locale, "小时在空中", "小時在空中", decimal(minutes / 60, locale) === "1" ? "hour in the air" : "hours in the air")
          : t(locale, "天在空中", "天在空中", decimal(minutes / 1440, locale) === "1" ? "day in the air" : "days in the air")}
        detail={brief ? (dark ? t(locale, `${dark} 班全程夜航`, `${dark} 班全程夜航`, `${dark} ${dark === 1 ? "flight" : "flights"} entirely at night`) : undefined) : dark
          ? t(locale, `${hours} 小时，${dark} 班全程夜航`, `${hours} 小時，${dark} 班全程夜航`, `${hours} ${single ? "hour" : "hours"}; ${dark} ${dark === 1 ? "flight" : "flights"} entirely at night`)
          : t(locale, `${hours} 小时`, `${hours} 小時`, `${hours} ${single ? "hour" : "hours"}`)}
      />
      <div className={styles.aloft} style={{ "--columns": columns } as React.CSSProperties} aria-hidden="true">
        {cells.map((color, index) => <i key={index} style={{ background: color }} />)}
      </div>
      <p className={styles.note}>{lit && bare
        ? t(locale, "每格是一小时，每行是一天。颜色是那一刻窗外的天色，没记时刻的是灰色。", "每格是一小時，每行是一天。顏色是那一刻窗外的天色，沒記時刻的是灰色。", "Each square is an hour, each row a day. The colour is the sky outside at the time; grey where no time was logged.")
        : lit
        ? t(locale, "每格是一小时，颜色是那一刻窗外的天色；每行是一天。", "每格是一小時，顏色是那一刻窗外的天色；每行是一天。", "Each square is an hour, coloured by the sky outside at the time; each row is a day.")
        : t(locale, "每格是一小时，每行是一天。补上起飞时刻，就能看到窗外的天色。", "每格是一小時，每行是一天。補上起飛時刻，就能看到窗外的天色。", "Each square is an hour, each row a day. Add departure times to see the sky outside.")}</p>
    </section>
  );
}

// The countries as their own outlines, in the order first reached; one
// pressed lights its flights on the globe. since: in a year's view, the year
// each was first reached, so the ones new that year can say so.
export function Countries({ countries, since, locale, tone, pinned, onPin, onPreview }: {
  countries: Country[];
  since?: { year: number; first: Map<string, string> };
  locale: Locale;
  tone: string;
  pinned: string | null;
  onPin: (key: string | null) => void;
  onPreview: (flights: Flight[] | null) => void;
}) {
  const ordered = useMemo(() => [...countries].sort((a, b) => a.first.localeCompare(b.first)), [countries]);
  return (
    <section className={styles.section}>
      <Head value={formatNumber(countries.length, locale)} unit={t(locale, "个国家和地区", "個國家和地區", countries.length === 1 ? "country or region" : "countries and regions")} />
      <ol className={styles.countries}>
        {ordered.map((country) => {
          const key = `country:${country.iso}`;
          return (
            <li key={country.iso}>
              <button
                type="button"
                aria-pressed={pinned === key}
                onClick={() => onPin(pinned === key ? null : key)}
                onMouseEnter={() => onPreview(country.flights)}
                onMouseLeave={() => onPreview(null)}
              >
                <CountryMark iso={country.iso} size={44} color={tone} />
                <strong>{countryName(country.iso, locale)}</strong>
                <small>{!since ? country.first.slice(0, 4)
                  : since.first.get(country.iso)?.startsWith(String(since.year)) ? t(locale, "第一次去", "第一次去", "First time")
                  : t(locale, `${country.flights.length} 班`, `${country.flights.length} 班`, country.flights.length === 1 ? "1 flight" : `${country.flights.length} flights`)}</small>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// Every city a flight has left from or landed in, as it looks from above: the
// homes, then the ones stayed in by how often, then the ones only passed
// through. The same cities the countries and the card count. linked: whether
// each opens its place page, which only the owner has. On the public page every
// city is told by its flights alone: a city without visits would be the home.
export function Cities({ trips, year, homes, cities, locale, onPreview, linked = true }: {
  trips: Trip[];
  year?: number | null;
  homes: Home[];
  cities: Map<string, City>;
  locale: Locale;
  onPreview: (flights: Flight[] | null) => void;
  linked?: boolean;
}) {
  const places = useMemo(() => {
    if (!linked) return [...cities.values()].map((city) => ({ city, home: undefined, trips: 0, changes: 0, rank: 0 })).sort((a, b) => b.city.flights.length - a.city.flights.length || b.city.last.localeCompare(a.city.last));
    const stays = visitsOf(trips, year), changes = changesOf(trips, year);
    const lived = new Map<string, "now" | "past">();
    for (const home of homes) { const metro = metroOf(home.code); if (lived.get(metro) !== "now") lived.set(metro, home.to ? "past" : "now"); }
    const rank = (metro: string) => lived.get(metro) === "now" ? 0 : lived.has(metro) ? 1 : stays.has(metro) ? 2 : 3;
    return [...cities.values()].map((city) => ({ city, home: lived.get(city.metro), trips: stays.get(city.metro) ?? 0, changes: changes.get(city.metro) ?? 0, rank: rank(city.metro) }))
      .sort((a, b) => a.rank - b.rank || b.trips - a.trips || b.city.last.localeCompare(a.city.last));
  }, [cities, trips, year, homes, linked]);
  if (!places.length) return null;
  const words = accountUi[locale].homes;
  const note = (place: (typeof places)[number]) => {
    const flights = place.city.flights.length;
    if (place.home) return place.home === "now" ? words.now : words.past;
    const stayed = place.trips ? t(locale, `到访 ${place.trips} 次`, `到訪 ${place.trips} 次`, place.trips === 1 ? "1 visit" : `${place.trips} visits`) : "";
    const changed = place.changes ? t(locale, `转机 ${place.changes} 次`, `轉機 ${place.changes} 次`, place.changes === 1 ? "1 connection" : `${place.changes} connections`) : "";
    if (stayed || changed) return [stayed, changed].filter(Boolean).join(" · ");
    return t(locale, `${flights} 班`, `${flights} 班`, flights === 1 ? "1 flight" : `${flights} flights`);
  };
  return (
    <section className={styles.section}>
      <Head value={formatNumber(places.length, locale)} unit={t(locale, "座城市", "座城市", places.length === 1 ? "city" : "cities")} detail={linked ? t(locale, "起飞或降落过的都算", "起飛或降落過的都算", "Everywhere a flight took off or landed") : undefined} />
      <ol className={styles.cities}>
        {places.map((place) => {
          const { city } = place;
          const inside = (
            <>
              <CityImage code={city.code} className={styles.cityImage} />
              <strong>{cityOf(city.code, locale)}</strong>
              <small>{note(place)}</small>
            </>
          );
          const hover = { onMouseEnter: () => onPreview(city.flights), onMouseLeave: () => onPreview(null) };
          return (
            <li key={city.metro}>
              {linked
                ? <Link href={`/places/${encodeURIComponent(city.metro)}`} {...hover} onFocus={() => onPreview(city.flights)} onBlur={() => onPreview(null)}>{inside}</Link>
                : <div {...hover}>{inside}</div>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
