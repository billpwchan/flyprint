"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Search, X } from "lucide-react";
import type { Flight } from "../../lib/data";
import { yearCounts } from "../../lib/insights";
import { fieldWord, fieldsOf, searchCities, searchFlights, typedIn, type Field } from "../../lib/search";
import { carrierName, type Locale } from "../../lib/i18n";
import { cityOf, countryName, countryOf, metroOf } from "../../lib/places";
import { localModel, typesIn } from "../../lib/fleet";
import { pathPoints } from "../../lib/network";
import { newestFirst, oldestFirst } from "../../lib/order";
import { formatNumber, ui } from "../../lib/copy";
import { useLocale } from "../LocaleProvider";
import { useArchive, useClock, useLinks } from "../ArchiveProvider";
import { countdownOf } from "../../lib/plan";
import { countdownText, planUi } from "../../lib/copy-plan";
import { useScene, useStage, type Scene } from "../stage/StageContext";
import { useAddressParam, useYearParam } from "../shell/address";
import { Lens, useTitle } from "../common/Lens";
import FlightRow from "../common/FlightRow";
import common from "../common/common.module.css";
import styles from "./LogView.module.css";

// What a filter from another page stands for, in the reader's words.
function fieldName({ name, value }: Field, flights: Flight[], locale: Locale) {
  const text = ui[locale].log;
  const city = (metro: string) => cityOf(flights.flatMap((flight) => [flight.origin, flight.destination]).find((code) => metroOf(code) === metro) ?? metro, locale);
  if (name === "check") return ui[locale].flight.clash;
  if (name === "airline") return carrierName(value, locale);
  if (name === "type") return localModel(typesIn(flights).find((entry) => entry.icao.toUpperCase() === value)?.model ?? value, locale);
  if (name === "route") { const [a, b] = value.split("/"); return `${city(a)} – ${city(b ?? a)}`; }
  return name === "from" ? text.from(city(value)) : name === "to" ? text.to(city(value)) : city(value);
}

// Every flight, newest first, narrowed by the year and by what is typed.
export default function LogView({ year: serverYear, query: serverQuery }: { year: number | null; query: string }) {
  const { locale } = useLocale();
  const text = ui[locale];
  const { setPreview } = useStage();
  const [year, setYear] = useYearParam("/log", serverYear);
  const [query, setQueryParam] = useAddressParam("q", "/log", serverQuery);
  const [draft, setDraft] = useState({ value: query, from: query });
  // A query arriving from elsewhere (a link, the map) replaces what is typed.
  if (draft.from !== query) setDraft({ value: query, from: query });
  const typed = draft.value;
  // Filters a link put there show as what they mean; the field holds the rest.
  const fields = useMemo(() => fieldsOf(typed), [typed]);
  const words = fields.length ? typedIn(typed) : typed;
  const compose = (kept: Field[], text: string) => [...kept.map(fieldWord), text].filter(Boolean).join(" ");
  const write = (kept: Field[], text: string) => setDraft({ value: compose(kept, text), from: query });
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = typed.trim();
      if (next === query) return;
      // Written from the field, so it must not come back and overwrite the field.
      setDraft((current) => ({ ...current, from: next }));
      setQueryParam(next);
    }, 350);
    return () => clearTimeout(timer);
  }, [typed, query, setQueryParam]);
  useEffect(() => {
    const clear = () => { setDraft({ value: "", from: "" }); setQueryParam(""); };
    window.addEventListener("flyprint:reselect", clear);
    return () => window.removeEventListener("flyprint:reselect", clear);
  }, [setQueryParam]);
  useTitle(year ? `${text.nav.log} · ${year}` : text.nav.log);

  const { flights: scoped, ahead } = useArchive();
  const links = useLinks();
  const clock = useClock();
  const counts = useMemo(() => yearCounts(scoped), [scoped]);
  const everything = useMemo(() => [...scoped, ...ahead], [scoped, ahead]);
  const list = useMemo(() => year ? scoped.filter((flight) => flight.year === year) : scoped, [scoped, year]);
  // Each flight's place in the scope's history, so the 100th flight can say so.
  const ordinals = useMemo(() => new Map([...scoped].sort(oldestFirst).map((flight, index) => [flight.id, index + 1])), [scoped]);
  const results = useMemo(() => [...searchFlights(list, typed)].sort(newestFirst), [list, typed]);
  const settled = useMemo(() => searchFlights(list, query), [list, query]);
  // Flights still ahead lead the list, soonest first, under the same year and search.
  const aheadInScope = useMemo(() => year ? ahead.filter((flight) => flight.year === year) : ahead, [ahead, year]);
  const aheadResults = useMemo(() => searchFlights(aheadInScope, typed), [aheadInScope, typed]);
  const aheadSettled = useMemo(() => searchFlights(aheadInScope, query), [aheadInScope, query]);
  const cities = useMemo(() => typed.trim() ? searchCities(new Set(list.flatMap((flight) => [flight.origin, flight.destination])), typed).slice(0, 3) : [], [list, typed]);

  const active = query.trim().length > 0;
  // Which years hold what was searched for, drawn in the year bar.
  const matches = useMemo(() => active ? new Map(yearCounts(searchFlights(scoped, query)).map((entry) => [entry.year, entry.count])) : null, [active, scoped, query]);
  const focus = useMemo(() => active ? [...aheadSettled, ...settled] : year ? list : null, [active, aheadSettled, settled, year, list]);
  const scene = useMemo<Scene>(() => ({
    flights: scoped,
    focus: focus?.length ? focus : null,
    camera: active && focus?.length && focus.length <= 60
      ? { kind: "fit", points: pathPoints(focus), maxZoom: 5 }
      : { kind: "world", around: focus?.length ? focus : undefined },
    cameraKey: `log:${year ?? "all"}:${active ? query.trim().toLowerCase() : ""}`,
  }), [scoped, focus, active, year, query]);
  useScene(scene);

  const grouped = useMemo(() => {
    const groups = new Map<number, Flight[]>();
    for (const flight of results) groups.set(flight.year, [...(groups.get(flight.year) ?? []), flight]);
    return [...groups.entries()];
  }, [results]);
  const n = (value: number) => formatNumber(value, locale);
  const searching = typed.trim().length > 0;
  const clashing = [...list, ...aheadInScope].filter((flight) => flight.clash).length;

  return (
    <Lens counts={counts} matches={matches} year={year} onYear={setYear} onPreviewYear={(value) => setPreview(value ? scoped.filter((flight) => flight.year === value) : null)}>
      <h1 className="visually-hidden">{year ? `${text.nav.log} · ${year}` : text.nav.log}</h1>
      <label className={styles.search}>
        <Search aria-hidden="true" />
        {fields.map((field) => {
          const name = fieldName(field, everything, locale);
          return (
            <span key={fieldWord(field)} className={styles.field}>
              <span>{name}</span>
              <button type="button" aria-label={text.log.drop(name)} onClick={() => { write(fields.filter((other) => other !== field), words); input.current?.focus(); }}><X aria-hidden="true" /></button>
            </span>
          );
        })}
        <input
          ref={input}
          id="log-search"
          type="search"
          value={words}
          onChange={(event) => write(fields, event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && typed) { event.preventDefault(); setDraft({ value: "", from: query }); }
            if (event.key === "Backspace" && !words && fields.length) { event.preventDefault(); write(fields.slice(0, -1), ""); }
          }}
          placeholder={fields.length ? "" : text.log.search}
          aria-label={text.log.label}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
        />
        {typed ? <button type="button" onClick={() => { setDraft({ value: "", from: query }); input.current?.focus(); }} aria-label={text.log.clear}><X aria-hidden="true" /></button> : <kbd aria-hidden="true">/</kbd>}
      </label>
      <p className={styles.count} aria-live="polite">
        {searching ? (results.length ? text.log.found(n(results.length), aheadResults.length ? n(aheadResults.length) : "", n(results.reduce((sum, flight) => sum + flight.km, 0))) : aheadResults.length ? text.log.onlyAhead(n(aheadResults.length)) : (words.trim() ? text.log.none(words.trim()) : text.log.nothing)) : <>{list.length || !aheadInScope.length ? text.log.count(n(list.length)) : text.log.onlyAhead(n(aheadInScope.length))}{clashing ? <> · <button type="button" onClick={() => write([{ name: "check", value: "clash" }], "")}>{text.log.clashing(n(clashing))}</button></> : null}</>}
      </p>

      {cities.length ? (
        <section className={styles.cities} aria-label={text.log.cities}>
          {cities.map((code) => (
            <Link key={code} href={`/places/${encodeURIComponent(metroOf(code))}`} className={styles.cityResult}>
              <strong>{cityOf(code, locale)}</strong>
              <span>{countryName(countryOf(code), locale)}</span>
              <ChevronRight aria-hidden="true" />
            </Link>
          ))}
        </section>
      ) : null}

      {aheadResults.length ? (
        <section className={common.group} aria-labelledby="log-ahead">
          <header className={common.groupHead}>
            <h2 id="log-ahead">{planUi[locale].ahead}</h2>
            <span>{planUi[locale].legs(n(aheadResults.length))}</span>
          </header>
          <ol>
            {aheadResults.map((flight) => <FlightRow key={flight.id} flight={flight} when={countdownText(countdownOf(flight, clock), flight.depart, locale, true)} locale={locale} companion={flight.with?.length ? links.get(flight.with[0]) : undefined} onPreview={setPreview} />)}
          </ol>
        </section>
      ) : null}

      {grouped.map(([groupYear, yearFlights]) => (
        <section key={groupYear} className={common.group} aria-labelledby={`log-${groupYear}`}>
          <header className={common.groupHead}>
            <h2 id={`log-${groupYear}`}>{groupYear}</h2>
            <span>{text.units.flights(n(yearFlights.length))}</span>
          </header>
          <ol>
            {yearFlights.map((flight) => <FlightRow key={flight.id} flight={flight} ordinal={ordinals.get(flight.id) ?? 0} locale={locale} companion={flight.with?.length ? links.get(flight.with[0]) : undefined} onPreview={setPreview} />)}
          </ol>
        </section>
      ))}
    </Lens>
  );
}
