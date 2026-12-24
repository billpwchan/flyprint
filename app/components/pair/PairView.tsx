"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { registerAtlas } from "../../lib/atlas";
import type { Flight, Link as Linked, Pair, Sharing } from "../../lib/data";
import { cityPairs, isRough, summarize, yearCounts } from "../../lib/insights";
import { citiesIn, type City } from "../../lib/footprint";
import { buildTrips } from "../../lib/trips";
import { cityOf, coordinatesOf, metroOf } from "../../lib/places";
import { kmBetweenCodes, placesByDay, strength, type Crossing } from "../../lib/between";
import { pairUi } from "../../lib/copy-pair";
import { pathPoints } from "../../lib/network";
import { palette, toneBeside, toneColor } from "../../lib/palette";
import { formatDate, formatDuration, formatMonth, formatNumber, roughly, ui } from "../../lib/copy";
import { accountUi, errorText } from "../../lib/copy-account";
import type { Locale } from "../../lib/i18n";
import { useLocale } from "../LocaleProvider";
import { hasLanded, nextTogether } from "../../lib/plan";
import { oldestFirst } from "../../lib/order";
import { dayOf, dayText, isHomeOn, wasHome } from "../../lib/residence";
import { useArchive, useClock, useLandedBy, useViewer } from "../ArchiveProvider";
import TogetherNext from "../plan/TogetherNext";
import { useScene, useStage, type Moment, type Scene } from "../stage/StageContext";
import { useYearParam } from "../shell/address";
import { Figures, Lens, useTitle } from "../common/Lens";
import Readings, { type Reading } from "../common/Readings";
import TripRow from "../common/TripRow";
import DetailHead from "../common/Pager";
import { usePin } from "../common/usePin";
import { call } from "../account/api";
import common from "../common/common.module.css";
import Chapters, { chaptersOf, daysTogether, type Chapter } from "./Chapters";
import { hasStrands } from "./shape";
import Strands from "./Strands";
import ShareCard from "../cards/ShareCard";
import type { CardRequest } from "../cards/cards";
import styles from "./Pair.module.css";

const MAX_PLACES = 6;
const tone = (color: string) => ({ "--tone": color }) as React.CSSProperties;

// The page two linked people share: the flights both of them logged, what
// those add up to, and the trips they were part of. When both share every
// route, the globe can also lay each one's own flights over the shared ones.
// join: the invitation a visitor looked at the sample from.
export default function PairView({ id, pair, year, join = null }: { id: string; pair: Pair | null; year: number | null; join?: string | null }) {
  return pair ? <PairPage id={id} pair={pair} serverYear={year} join={join} /> : <Missing />;
}

function Missing() {
  const { locale } = useLocale();
  const text = ui[locale];
  const { flights } = useArchive();
  useTitle(text.pair.notFound);
  useScene(useMemo<Scene>(() => ({ flights, focus: null, camera: { kind: "world" }, cameraKey: "with:missing" }), [flights]));
  return (
    <div className={common.detail}>
      <DetailHead backHref="/" backLabel={text.nav.trips} previous={null} next={null} />
      <h1 className={common.headline}>{text.pair.notFound}</h1>
      <p className={common.lead}>{text.pair.notFoundLead}</p>
    </div>
  );
}

function PairPage({ id, pair, serverYear, join }: { id: string; pair: Pair; serverYear: number | null; join: string | null }) {
  registerAtlas(pair.atlas);
  const { locale } = useLocale();
  const text = ui[locale];
  const { setPreview } = useStage();
  const { owner, flights: mine, asOf } = useArchive();
  const viewer = useViewer();
  // Beside a sample, or before either changed theirs, the two could share a colour.
  const other = useMemo(() => ({ ...pair.other, tone: toneBeside(owner.tone, pair.other.tone) }), [pair.other, owner.tone]);
  const router = useRouter(), told = !!viewer?.answered.includes(id) && !viewer.acting;
  useEffect(() => { if (told) void call("/api/links", { body: { action: "seen", with: id } }).then(({ ok }) => { if (ok) router.refresh(); }); }, [told, id, router]);
  // Either one's flights count once they have landed, like everywhere else.
  const landedBy = useLandedBy(pair.flights, asOf);
  const pairFlights = useMemo(() => pair.flights.filter((flight) => hasLanded(flight, landedBy)), [pair.flights, landedBy]);
  const [year, setYear] = useYearParam(`/with/${id}`, serverYear);
  const [view, setView] = useState<"together" | "all">("together");
  const everything = pair.overlay && view === "all";

  const shared = useMemo(() => pairFlights.filter((flight) => flight.side === "both"), [pairFlights]);
  const counts = useMemo(() => yearCounts(shared), [shared]);
  const list = useMemo(() => year ? shared.filter((flight) => flight.year === year) : shared, [shared, year]);
  const summary = useMemo(() => summarize(list), [list]);
  const cityCount = useMemo(() => citiesIn(list).size, [list]);
  const trips = useMemo(() => buildTrips(mine).filter((trip) => (!year || trip.year === year) && trip.flights.some((flight) => flight.with?.includes(other.id))), [mine, other.id, year]);
  const readings = useMemo(() => pairReadings({ ...pair, flights: pairFlights }, list, year, locale), [pair, pairFlights, list, year, locale]);
  // A trip's legs flown together light up as shared, like everywhere else on this page.
  const previewTrip = (flights: Flight[] | null) => setPreview(flights?.map((flight) => flight.with?.includes(other.id) ? { ...flight, side: "both" as const } : flight) ?? null);
  const [pinned, setPinned] = usePin(`with:${id}:${year ?? "all"}`);
  const pinnedReading = readings.find((reading) => reading.key === pinned) ?? null;
  useTitle(text.pair.title(other.name));

  const colors = useMemo(() => ({ me: toneColor(owner.tone), both: palette.together, them: toneColor(other.tone) }), [owner.tone, other.tone]);
  // Meeting at either one's home is just coming home, so it does not count.
  const clock = useClock();
  const sides = useMemo(() => [pair.flights.filter((flight) => flight.side !== "them"), pair.flights.filter((flight) => flight.side !== "me")], [pair.flights]);
  const together = useMemo(() => nextTogether(pair.flights, clock, (code, date) => sides.some((list) => isHomeOn(list, date, code))), [pair.flights, clock, sides]);
  const showTogether = together && !(pair.demo && viewer) && (!year || Number(together.date.slice(0, 4)) === year);
  const scene = useMemo<Scene>(() => {
    const yearFlights = year && list.length ? list : null;
    return {
      flights: everything ? pairFlights : shared,
      focus: pinnedReading?.flights ?? yearFlights,
      colors,
      camera: pinnedReading && pinnedReading.frame !== false
        ? { kind: "fit", points: pathPoints(pinnedReading.flights), maxZoom: 5.5 }
        : { kind: "world", around: pinnedReading?.flights ?? yearFlights ?? undefined },
      cameraKey: `with:${id}:${year ?? "all"}:${pinnedReading?.key ?? ""}`,
    };
  }, [everything, pairFlights, shared, year, list, pinnedReading, colors, id]);
  useScene(scene);

  const n = (value: number) => formatNumber(value, locale);
  const words = pairUi[locale];
  const line = useStoryLine(pair, colors, locale, id);
  const { story } = pair;
  const chapters = line.chapters.filter((chapter) => !year || Number(dayText(chapter.day).slice(0, 4)) === year);
  const togetherDays = story ? daysTogether(line.me, line.them, story.from, line.since, year) : 0;
  const years = useMemo(() => new Set([...counts.filter((entry) => entry.count).map((entry) => entry.year), ...line.chapters.map((chapter) => Number(dayText(chapter.day).slice(0, 4)))]), [counts, line.chapters]);
  const choose = (value: number | null) => { line.clear(); setYear(value); };
  // The nearest they came, named the same whoever reads it.
  const nearest = useMemo(() => story?.crossings.filter((crossing) => crossing.kind !== "visit" && crossing.kind !== "neighbours").reduce<Crossing | null>((best, crossing) => !best || strength(crossing) > strength(best) ? crossing : best, null) ?? null, [story]);
  const card = useMemo<CardRequest | null>(() => {
    if (!story) return null;
    const near = nearest && "mine" in nearest ? pairFlights.filter((flight) => flight.id === nearest.mine || flight.id === nearest.theirs) : [];
    if (!shared.length && !near.length) return null;
    const told = nearest ? line.chapters[story.crossings.indexOf(nearest)]?.title : null;
    return { kind: "pair", pair: { id, names: [owner.name || text.pair.me, other.name], colors, flown: shared, near, story, me: line.me, them: line.them, since: line.since, crossing: nearest && told ? { title: told, date: nearest.date } : null, crossed: story.crossed } };
  }, [story, nearest, shared, pairFlights, line.chapters, line.me, line.them, line.since, id, owner.name, other.name, colors, text.pair.me]);
  const strands = story && hasStrands(line.me, line.them) ? (
    <Strands
      story={story} me={line.me} them={line.them} since={line.since} year={year} years={years}
      at={line.day} reading={line.reading} value={line.value} colors={colors} locale={locale} playing={line.playing}
      onYear={choose} onScrub={line.scrub} onHold={line.hold} onPlay={() => { if (!line.playing && year) setYear(null); line.play(); }}
    />
  ) : undefined;
  return (
    <Lens ownFlights={false} bar={strands} counts={counts} year={year} onYear={setYear} onPreviewYear={(value) => setPreview(value ? shared.filter((flight) => flight.year === value) : null)}>
      <p className={styles.kicker}>
        <span className={styles.duo} aria-hidden="true"><i style={tone(colors.me)} /><i style={tone(colors.them)} /></span>
        {text.pair.title(other.name)}
        {pair.demo && viewer ? <span className={styles.sample}>{accountUi[locale].menu.demo}</span> : null}
        {card ? <span className={styles.card}><ShareCard quiet request={card} /></span> : null}
      </p>
      {list.length ? (
        <>
          <h1 className={common.headline}>{year ? text.pair.yearHero(year, other.name, n(list.length)) : text.pair.hero(other.name, n(list.length))}</h1>
          <Figures items={[
            { value: n(summary.km), label: text.figures.km },
            story ? { value: n(togetherDays), label: words.days } : { value: roughly(n(Math.round(summary.minutes / 60)), isRough(list), locale), label: text.figures.hours },
            { value: n(cityCount), label: text.figures.cities },
            { value: n(summary.countries), label: text.figures.countries },
          ]} />
        </>
      ) : (
        <>
          <h1 className={common.headline}>{year ? text.pair.yearNone(year) : !story ? text.pair.none(other.name) : story.crossed ? words.crossed(other.name, n(story.crossed)) : story.met || story.crossings.length ? words.notYet(other.name) : words.never(other.name)}</h1>
          {year ? null : <p className={common.lead}>{!story ? text.pair.noneLead : story.crossed ? words.crossedLead(other.name) : story.crossings.length ? words.missedLead : story.met ? words.metLead : words.neverLead}</p>}
          {!year && !mine.length && !pair.demo ? <Link href="/import" className={common.emptyAction}><Plus aria-hidden="true" />{accountUi[locale].empty.action}</Link> : null}
        </>
      )}

      {other.daysLeft ? <p className={styles.passing}>{words.passing(other.name, other.daysLeft)}</p> : null}
      {pair.demo || pair.overlay ? null : <OpenUp other={other} />}
      {chapters.length ? <Chapters chapters={chapters} active={line.active} flown={!!story?.first} crossed={!!story?.crossed} colors={colors} locale={locale} onOpen={line.open} onPeek={line.peek} /> : null}
      {showTogether ? <div className={styles.next}><TogetherNext together={together} other={other} colors={colors} locale={locale} onPreview={setPreview} /></div> : null}

      {pair.overlay ? (
        <div className={styles.view}>
          <div className={styles.switcher} role="group" aria-label={text.pair.view}>
            <button type="button" aria-pressed={view === "together"} onClick={() => setView("together")}><i style={tone(palette.together)} />{text.pair.together}</button>
            <button type="button" aria-pressed={view === "all"} onClick={() => setView("all")}><i style={tone(colors.me)} /><i style={tone(colors.them)} />{text.pair.everything}</button>
          </div>
          {everything ? (
            <p className={styles.legend}>
              <span><i style={tone(colors.me)} />{text.pair.me}</span>
              <span><i style={tone(colors.them)} />{other.name}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      {readings.length ? <Readings readings={readings} pinned={pinned} onPin={setPinned} onPreview={setPreview} label={text.readings.title} /> : null}

      {trips.length ? (
        <section className={styles.trips} aria-labelledby="pair-trips">
          <h2 id="pair-trips" className={common.sectionTitle}>{text.pair.trips}</h2>
          <ol>
            {trips.map((trip) => {
              const together = trip.flights.filter((flight) => flight.with?.includes(other.id)).length;
              return <TripRow key={trip.id} trip={trip} locale={locale} onPreview={previewTrip} withYear={!year} note={together < trip.flights.length ? text.pair.tripShare(together, trip.flights.length) : ""} />;
            })}
          </ol>
        </section>
      ) : null}

      {pair.demo ? (
        <div className={styles.outro}>
          <Link href={join ? `/import?join=${encodeURIComponent(join)}` : viewer && viewer.trial === null ? "/with" : "/import"} className={common.emptyAction}>{viewer && viewer.trial === null && !join ? words.index.menu : words.join.put}</Link>
        </div>
      ) : <SharingControls other={other} />}
    </Lens>
  );
}

const HOLD = 3200;
const heldAt = (chapter: Chapter) => ({ day: chapter.day, chapter: chapter.key, at: chapter.at, glide: true });
// On a phone the sheet steps down, so the globe that answers can be seen.
const lower = () => window.dispatchEvent(new CustomEvent("flyprint:sheet", { detail: 1 }));

// Which day the page is on, and what the globe shows for it: a chapter opened
// or played, or a day under the finger on the strands.
function useStoryLine(pair: Pair, colors: { me: string; both: string; them: string }, locale: Locale, id: string) {
  const { moments, setPreview } = useStage();
  const { story, other } = pair;
  const text = pairUi[locale];
  const byId = useMemo(() => new Map(pair.flights.map((flight) => [flight.id, flight])), [pair.flights]);
  const chapters = useMemo(() => story ? chaptersOf(story, other.name, byId, locale) : [], [story, other.name, byId, locale]);
  const me = useMemo(() => story ? placesByDay(story.me, story.from, story.to) : [], [story]);
  const them = useMemo(() => story ? placesByDay(story.them, story.from, story.to) : [], [story]);
  const first = story?.first ? byId.get(story.first) : undefined;
  const since = first ? dayOf(first.date) : story && !story.first ? story.to + 1 : story?.from ?? 0;
  type Held = { day: number; chapter: string | null; at?: string; glide: boolean };
  const [held, setHeld] = useState<Held | null>(null);
  const [peeked, setPeeked] = useState<Held | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const shown = peeked ?? held;

  const words = useMemo(() => shown && story ? wordsFor(shown.at ?? me[shown.day - story.from], shown.at ?? them[shown.day - story.from], shown.day, other.name, locale) : { reading: "", value: "" }, [shown, story, me, them, other.name, locale]);
  const lit = shown?.chapter ? chapters.find((chapter) => chapter.key === shown.chapter) : undefined;
  // The flights that led there; a dozen visits at once would say nothing.
  const led = useMemo(() => (lit?.flights ?? []).slice(0, 4).map((flight) => byId.get(flight)).filter((flight): flight is Flight => !!flight), [lit, byId]);
  const moment = useMemo<Moment | null>(() => {
    if (!shown || !story) return null;
    const a = shown.at ?? me[shown.day - story.from], b = shown.at ?? them[shown.day - story.from];
    const km = a && b ? kmBetweenCodes(a, b) : null, one = km === 0 && shown.day >= since, beside = km === 0 && !one;
    const place = (code: string) => cityOf(code, locale);
    const both = km === 0 && a && b ? (metroOf(a) === metroOf(b) ? place(a) : `${place(a)} · ${place(b)}`) : "";
    return {
      me: a ? { at: coordinatesOf(a), name: one ? text.both(other.name) : beside ? "" : text.you, place: one ? both : beside ? "" : place(a), color: colors.me } : null,
      them: b ? { at: coordinatesOf(b), name: beside ? text.both(other.name) : other.name, place: beside ? both : place(b), color: colors.them } : null,
      together: one ? colors.both : null,
      beside,
      apart: km ? text.apart(formatNumber(km, locale)) : "",
      glide: shown.glide,
      frame: led.flatMap((flight) => [coordinatesOf(flight.origin), coordinatesOf(flight.destination)]),
    };
  }, [shown, story, me, them, since, text, other.name, colors, locale, led]);
  useEffect(() => { moments.set(moment); }, [moments, moment]);
  useEffect(() => () => moments.set(null), [moments, id]);
  useEffect(() => { setPreview(led.length ? led : null); }, [led, setPreview]);

  // Playing opens one chapter after another and brings its line into view.
  useEffect(() => {
    if (playing === null) return;
    const chapter = chapters[playing];
    const timer = window.setTimeout(() => {
      if (!chapter) { setPlaying(null); setHeld(null); return; }
      setPlaying(playing + 1);
      const next = chapters[playing + 1];
      if (next) setHeld(heldAt(next));
    }, chapter ? HOLD : 0);
    if (chapter) document.querySelector(`[data-chapter="${CSS.escape(chapter.key)}"]`)?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    return () => window.clearTimeout(timer);
  }, [playing, chapters]);

  const clear = useCallback(() => { setPlaying(null); setPeeked(null); setHeld(null); }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) clear(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clear]);
  return {
    chapters, me, them, since, day: shown?.day ?? null, active: shown?.chapter ?? null, playing: playing !== null, ...words, clear,
    scrub: (day: number | null) => { if (playing === null) setPeeked(day === null ? null : { day, chapter: null, glide: false }); },
    hold: (day: number) => { setPlaying(null); setPeeked(null); setHeld({ day, chapter: null, glide: false }); },
    open: (chapter: Chapter) => { setPlaying(null); setPeeked(null); setHeld((current) => current?.chapter === chapter.key ? null : heldAt(chapter)); lower(); },
    peek: (chapter: Chapter | null) => { if (playing === null) setPeeked(chapter ? heldAt(chapter) : null); },
    play: () => {
      if (playing !== null || !chapters.length) { clear(); return; }
      setPeeked(null);
      setHeld(heldAt(chapters[0]));
      setPlaying(0);
      lower();
    },
  };
}

// A day in words: short beside the strands, in full for a screen reader.
function wordsFor(a: string | undefined, b: string | undefined, day: number, name: string, locale: Locale) {
  const text = pairUi[locale], date = formatDate(dayText(day), locale);
  if (!a || !b) return { reading: `${date} · ${text.unknown}`, value: `${date}, ${text.unknown}` };
  const km = kmBetweenCodes(a, b), where = metroOf(a) === metroOf(b) ? text.bothIn(cityOf(a, locale)) : text.eachIn(cityOf(a, locale), name, cityOf(b, locale));
  return { reading: `${date} · ${km ? text.apart(formatNumber(km, locale)) : where}`, value: `${date}, ${where}${km ? `, ${text.apart(formatNumber(km, locale))}` : ""}` };
}

// The way to the story when either one keeps their other routes to themselves:
// what it takes, what the other will see, and one button.
function OpenUp({ other }: { other: Linked }) {
  const router = useRouter();
  const { locale } = useLocale();
  const text = pairUi[locale];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const share = async () => {
    setBusy(true);
    setError(null);
    const result = await call("/api/links", { body: { action: "share", with: other.id, shares: "all" } });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    router.refresh();
  };
  return (
    <section className={styles.openUp}>
      <h2 className={common.sectionTitle}>{text.open}</h2>
      {other.mine === "all" ? <p className={styles.note}>{text.openWaiting(other.name)}</p> : (
        <>
          <p className={styles.note}>{text.openLead(other.name)}</p>
          <button type="button" className={common.emptyAction} disabled={busy} onClick={share}>{text.openAction}</button>
        </>
      )}
      {error ? <p className={styles.error} role="alert">{errorText(accountUi[locale], error)}</p> : null}
    </section>
  );
}

// Findings about the two of them, each one able to show its flights on the
// globe. Who got where first needs both people's routes, so it appears only
// when both share them.
function pairReadings(pair: Pair, list: Flight[], year: number | null, locale: Locale): Reading[] {
  const text = ui[locale];
  const n = (value: number) => formatNumber(value, locale);
  const city = (code: string) => cityOf(code, locale);
  const places = (codes: string[]) => {
    const names = [...new Set(codes.map(city))];
    return names.length > MAX_PLACES ? text.readings.listMore(names.slice(0, MAX_PLACES)) : text.readings.list(names);
  };
  const route = (flight: Flight) => `${city(flight.origin)}—${city(flight.destination)}`;
  const readings: Reading[] = [];

  // The first time is the first time ever; a year's first flight together is not news. The story tells it where there is one.
  const first = year || pair.story ? null : [...list].sort(oldestFirst)[0];
  if (first) readings.push({ key: "first", title: text.pair.first(formatDate(first.date, locale)), detail: `${route(first)} · ${first.flight}`, flights: [first] });

  const [top] = cityPairs(list);
  if (top && top.count > 1) readings.push({ key: "route", title: text.pair.route(city(top.a), city(top.b), n(top.count)), detail: "", flights: list.filter((flight) => top.ids.includes(flight.id)) });

  const visited = [...citiesIn(list).values()].sort((a, b) => b.arrivals - a.arrivals || a.first.localeCompare(b.first));
  if (visited.length > 2) readings.push({ key: "cities", title: text.pair.cities(n(visited.length)), detail: places(visited.map((entry) => entry.code)), flights: list, frame: false });

  const longest = list.reduce<Flight | null>((best, flight) => !best || flight.km > best.km ? flight : best, null);
  if (longest && list.length > 1) {
    readings.push({ key: "farthest", title: text.pair.farthest(n(longest.km)), detail: text.readings.longestDetail(route(longest), formatMonth(longest.date, locale), roughly(formatDuration(longest.durationMinutes, locale), isRough([longest]), locale)), flights: [longest] });
  }

  if (pair.overlay && !year) {
    const mineFlights = pair.flights.filter((flight) => flight.side !== "them");
    const theirFlights = pair.flights.filter((flight) => flight.side !== "me");
    const mineCities = citiesIn(mineFlights);
    const theirCities = citiesIn(theirFlights);
    // Where either one has lived is not somewhere they got to first.
    const lived = (metro: string) => wasHome(mineFlights, mineCities.get(metro)?.code ?? metro) || wasHome(theirFlights, theirCities.get(metro)?.code ?? metro);
    const common = [...mineCities.keys()].filter((metro) => theirCities.has(metro) && !lived(metro));
    const mineFirst = common.filter((metro) => mineCities.get(metro)!.first < theirCities.get(metro)!.first);
    const theirsFirst = common.filter((metro) => theirCities.get(metro)!.first < mineCities.get(metro)!.first);
    if (common.length > 1 && mineFirst.length + theirsFirst.length) {
      const byArrivals = (cities: Map<string, City>) => (a: string, b: string) => cities.get(b)!.arrivals - cities.get(a)!.arrivals;
      readings.push({
        key: "ahead",
        title: text.pair.ahead(n(common.length), n(mineFirst.length)),
        detail: theirsFirst.length ? text.pair.aheadDetail(pair.other.name, places(theirsFirst.sort(byArrivals(theirCities)).map((metro) => theirCities.get(metro)!.code))) : "",
        flights: [...mineFirst.map((metro) => mineCities.get(metro)!.flights[0]), ...theirsFirst.map((metro) => theirCities.get(metro)!.flights[0])],
        frame: false,
      });
    }
    const onlyMine = [...mineCities.keys()].filter((metro) => !theirCities.has(metro)).sort((a, b) => mineCities.get(b)!.arrivals - mineCities.get(a)!.arrivals);
    const onlyTheirs = [...theirCities.keys()].filter((metro) => !mineCities.has(metro));
    if (onlyMine.length || onlyTheirs.length) {
      const apart = new Set([...onlyMine, ...onlyTheirs]);
      readings.push({
        key: "apart",
        title: text.pair.apart(n(onlyMine.length), pair.other.name, n(onlyTheirs.length)),
        detail: onlyMine.length ? text.pair.apartDetail(places(onlyMine.map((metro) => mineCities.get(metro)!.code)))
          : text.pair.apartDetail(places(onlyTheirs.map((metro) => theirCities.get(metro)!.code)), pair.other.name),
        flights: pair.flights.filter((flight) => flight.side !== "both" && (apart.has(metroOf(flight.origin)) || apart.has(metroOf(flight.destination)))),
        frame: false,
      });
    }
  }
  return readings;
}


// What this reader lets the other see, and the way out of the link.
function SharingControls({ other }: { other: Linked }) {
  const router = useRouter();
  const { locale } = useLocale();
  const text = ui[locale].pair;
  const account = accountUi[locale];
  const [mine, setMine] = useState<{ value: Sharing; from: Sharing }>({ value: other.mine, from: other.mine });
  if (mine.from !== other.mine) setMine({ value: other.mine, from: other.mine });
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const share = async (all: boolean) => {
    const value: Sharing = all ? "all" : "together";
    setMine((current) => ({ ...current, value }));
    setBusy(true);
    setError(null);
    const result = await call("/api/links", { body: { action: "share", with: other.id, shares: value } });
    setBusy(false);
    if (!result.ok) { setError(result.error); setMine((current) => ({ ...current, value: current.from })); return; }
    router.refresh();
  };
  const unlink = async () => {
    if (!armed) { setArmed(true); return; }
    setBusy(true);
    const result = await call("/api/links", { body: { action: "unlink", with: other.id } });
    if (!result.ok) { setBusy(false); setArmed(false); setError(result.error); return; }
    router.push("/");
    router.refresh();
  };
  const theirs = other.theirs === "all" ? (mine.value === "all" ? text.bothShare(other.name) : text.theyShare(other.name)) : text.theyKeep(other.name);

  return (
    <section className={styles.sharing} aria-labelledby="pair-sharing">
      <h2 id="pair-sharing" className={common.sectionTitle}>{text.sharing}</h2>
      <label className={styles.toggle}>
        <input type="checkbox" role="switch" checked={mine.value === "all"} disabled={busy} onChange={(event) => share(event.target.checked)} />
        <span className={styles.track} aria-hidden="true" />
        <span>{text.shareAll(other.name)}</span>
      </label>
      <p className={styles.note}>{text.shareHint(other.name)}{locale === "en" ? " " : ""}{theirs}</p>
      <button type="button" className={styles.unlink} data-armed={armed ? "true" : undefined} disabled={busy} onClick={unlink} onBlur={() => setArmed(false)}>
        {armed ? text.unlinkConfirm : text.unlink(other.name)}
      </button>
      <p className={styles.note}>{text.unlinkHint}</p>
      {error ? <p className={styles.error} role="alert">{errorText(account, error)}</p> : null}
    </section>
  );
}
