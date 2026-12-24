"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import type { Flight, Flown, Track } from "../../lib/data";
import { carrierName } from "../../lib/i18n";
import { cityOf, coordinatesOf, metroOf } from "../../lib/places";
import { skyAlong, type Sky } from "../../lib/daylight";
import { pathPoints } from "../../lib/network";
import { tripOf } from "../../lib/trips";
import { describeSky, formatDay, formatDayRange, formatLegDate, formatMinutes, formatNumber, ui } from "../../lib/copy";
import { tripTitle } from "../../lib/titles";
import { toneColor } from "../../lib/palette";
import CarrierMark from "../CarrierMark";
import AircraftProfile from "../aircraft/AircraftProfile";
import AirframePhoto from "../aircraft/AirframePhoto";
import { aircraftType } from "../../lib/aircraft/catalog";
import { fleetUi } from "../../lib/copy-fleet";
import { localModel } from "../../lib/fleet";
import type { Locale } from "../../lib/i18n";
import { useLocale } from "../LocaleProvider";
import { useArchive, useClock, useLinks, useViewer } from "../ArchiveProvider";
import { countdownOf, hasLanded, seatSide } from "../../lib/plan";
import { countdownText, planUi } from "../../lib/copy-plan";
import { oldestFirst } from "../../lib/order";
import { accountUi, errorText } from "../../lib/copy-account";
import { call } from "../account/api";
import FlightForm, { valuesOf } from "./FlightForm";
import { useTrack } from "./useFlown";
import { flightRemoved } from "../shell/removed";
import { useScene, type Scene } from "../stage/StageContext";
import { LegBoard } from "../common/LegBoard";
import { FlightWeather } from "../common/Weather";
import Owner from "../common/Owner";
import DetailHead from "../common/Pager";
import { usePreviousPath } from "../shell/navigation";
import ShareCard from "../cards/ShareCard";
import CityImage from "../common/CityImage";
import { useTitle } from "../common/Lens";
import { say } from "../shell/keyboard";
import Gone from "../common/Gone";
import common from "../common/common.module.css";
import styles from "./FlightView.module.css";

// path: the way it was flown, when the server had it at hand.
export default function FlightView({ id, path = null }: { id: string; path?: Track | null }) {
  const { locale } = useLocale();
  const text = ui[locale];
  const { flights, all, owner } = useArchive();
  const links = useLinks();
  const clock = useClock();
  const viewer = useViewer();
  const flight = useMemo(() => all.find((item) => item.id === id) ?? null, [all, id]);
  // Browsing runs through every flight, booked ones included; counts are of flights flown.
  const context = useMemo(() => all.slice().sort(oldestFirst), [all]);
  const flown = useMemo(() => flights.slice().sort(oldestFirst), [flights]);
  const trip = useMemo(() => flight ? tripOf(all, flight.id) : null, [all, flight]);
  const sky = useMemo(() => flight?.departAt && flight.durationMinutes > 0
    ? skyAlong(coordinatesOf(flight.origin), coordinatesOf(flight.destination), flight.departAt, flight.durationMinutes)
    : null, [flight]);

  const track = useTrack(flight, path, !!viewer);
  const scene = useMemo<Scene>(() => ({
    flights,
    focus: flight ? [flight] : null,
    ...(flight && track ? { tracks: { [flight.id]: track } } : {}),
    directed: true,
    pinned: flight ? [flight.destination, flight.origin] : [],
    camera: flight ? { kind: "fit", points: track ? [coordinatesOf(flight.origin), ...track.points.filter((_, index) => index % Math.ceil(track.points.length / 24) === 0).map(([, lng, lat]): [number, number] => [lng, lat]), coordinatesOf(flight.destination)] : pathPoints([flight]), maxZoom: 6 } : { kind: "world" },
    sunAt: flight?.departAt ?? undefined,
    cameraKey: `flight:${id}${track ? ":flown" : ""}`,
  }), [flights, flight, id, track]);
  useScene(scene);
  useTitle(flight ? flight.flight : text.meta.flight);

  if (!flight) {
    return (
      <div className={common.detail}>
        <DetailHead backHref="/log" backLabel={text.nav.log} previous={null} next={null} />
        <Gone>{text.flight.notFound}</Gone>
      </div>
    );
  }

  const n = (value: number) => formatNumber(value, locale);
  const index = context.findIndex((item) => item.id === flight.id);
  const landed = hasLanded(flight, clock.now);
  const countdown = countdownOf(flight, clock);
  const skyLine = sky ? describeSky(sky, locale) : null;
  const seatLine = sky && !landed ? seatAdvice(sky, flight, locale) : null;
  const sameRoute = flown.filter((item) => metroOf(item.origin) === metroOf(flight.origin) && metroOf(item.destination) === metroOf(flight.destination));
  const reverse = flown.filter((item) => metroOf(item.origin) === metroOf(flight.destination) && metroOf(item.destination) === metroOf(flight.origin));
  const sameNumber = flight.flight ? flown.filter((item) => item.flight === flight.flight).length : 0;
  const order = landed ? flown.findIndex((item) => item.id === flight.id) + 1 : flown.length + context.slice(0, index + 1).filter((item) => !hasLanded(item, clock.now)).length;
  const flownAirline = !!flight.airline && flights.some((item) => item.airline === flight.airline);
  const companions = (flight.with ?? []).map((linkId) => links.get(linkId)).filter((link) => !!link);
  const clashing = flight.clash ? all.find((item) => item.id === flight.clash!.id) ?? null : null;
  const neighbour = (offset: number) => {
    const other = context[index + offset];
    return other ? { href: `/flights/${encodeURIComponent(other.id)}`, label: offset < 0 ? text.flight.previous : text.flight.next, title: `${other.flight} · ${cityOf(other.origin, locale)} → ${cityOf(other.destination, locale)} · ${formatDayRange(other.date, other.date, locale)}` } : null;
  };

  return (
    <div className={common.detail}>
      <DetailHead backHref="/log" backLabel={text.nav.log} previous={neighbour(-1)} next={neighbour(1)} actions={<ShareCard quiet request={{ kind: "flight", flight, ordinal: landed ? order : null }} />} />
      <header className={styles.header}>
        <div className={styles.identity}>
          <CarrierMark airline={flight.airline} size={34} />
          <div>
            <h1>{flight.flight}</h1>
            <p>{flownAirline ? <Link href={`/airlines/${encodeURIComponent(flight.airline)}`} className={styles.carrierLink}>{carrierName(flight.airline, locale)}</Link> : carrierName(flight.airline, locale)}</p>
          </div>
        </div>
        <p className={styles.when}>
          <span>{formatLegDate(flight.date, locale)}</span>
          {landed ? <span>{text.flight.ordinal(n(order))}</span> : <span style={{ color: toneColor(owner.tone) }}>{countdownText(countdown, flight.depart, locale)}</span>}
        </p>
      </header>

      <div className={styles.board}>
        <LegBoard flight={flight} locale={locale} large sky={sky} progress={countdown.kind === "airborne" ? countdown.progress : undefined} />
        <FlightWeather flight={flight} locale={locale} />
        {flight.flown || track ? <Went flown={flight.flown} track={track} flight={flight} locale={locale} /> : null}
        {skyLine ? <p className={styles.sky}>{skyLine}{seatLine ? <><br />{seatLine}</> : null}</p> : null}
      </div>

      {viewer ? <Note key={flight.id} flight={flight} /> : flight.note ? <p className={styles.note}>{flight.note}</p> : null}

      {clashing ? <p className={styles.clash}>{text.flight.clashes[flight.clash!.kind](clashing.flight || `${cityOf(clashing.origin, locale)}–${cityOf(clashing.destination, locale)}`)} <Link href={`/flights/${encodeURIComponent(clashing.id)}`} className={styles.inline}>{formatDay(clashing.date, locale)}</Link></p> : null}

      {flight.aircraft ? <AircraftSection flight={flight} flown={flown} landed={landed} /> : null}

      <dl className={styles.facts}>
        {flight.aircraft ? null : (
          <div>
            <dt>{text.flight.aircraft}</dt>
            <dd>
              <p className={styles.muted}>{landed ? text.trip.aircraftUnknown : planUi[locale].typeLater}</p>
              {flight.operation ? <p>{text.flight.operatedBy(carrierName(flight.operation.airline, locale), flight.operation.flight)}</p> : null}
            </dd>
          </div>
        )}
        <div>
          <dt>{text.flight.route}</dt>
          <dd>
            <Link href={`/log?q=${encodeURIComponent(`route:${metroOf(flight.origin)}/${metroOf(flight.destination)}`)}`} className={styles.primaryLink}>{cityOf(flight.origin, locale)} → {cityOf(flight.destination, locale)}</Link>
            <p>{landed ? text.flight.routeLine(n(sameRoute.findIndex((item) => item.id === flight.id) + 1), n(sameRoute.length), n(reverse.length)) : planUi[locale].route(n(sameRoute.length))}</p>
            {sameNumber > 1 ? <p><Link href={`/log?q=${encodeURIComponent(flight.flight)}`} className={styles.inline}>{text.flight.sameNumber(flight.flight, n(sameNumber))}</Link></p> : null}
          </dd>
        </div>
        {trip ? (
          <div>
            <dt>{text.flight.trip}</dt>
            <dd>
              <Link href={`/trips/${encodeURIComponent(trip.id)}`} className={styles.tripLink}>
                <CityImage code={trip.destination} className={styles.tripImage} />
                <span>
                  <b>{tripTitle(trip, locale)}</b>
                  <small>{formatDayRange(trip.start, trip.end, locale)}{trip.flights.length > 1 ? ` · ${text.flight.tripLeg(n(trip.flights.findIndex((leg) => leg.id === flight.id) + 1), n(trip.flights.length))}` : ""}</small>
                </span>
              </Link>
            </dd>
          </div>
        ) : null}
        {flight.seat || flight.cabin ? (
          <div>
            <dt>{accountUi[locale].flight.seat}</dt>
            <dd>
              <p className={styles.primary}>{[flight.cabin ? accountUi[locale].flight.cabins[flight.cabin] ?? flight.cabin : null, flight.seat].filter(Boolean).join(" · ")}</p>
            </dd>
          </div>
        ) : null}
        {companions.length ? (
          <div>
            <dt>{text.flight.with}</dt>
            <dd className={styles.people}>
              {companions.map((link) => <Owner key={link.id} color={toneColor(link.tone)} label={link.name} href={`/with/${encodeURIComponent(link.id)}`} />)}
            </dd>
          </div>
        ) : null}
      </dl>

      <p className={styles.provenance}>{countdown.kind === "airborne" ? `${text.flight.time[flight.timeSource]} · ${planUi[locale].estimated}` : text.flight.time[flight.timeSource]}{flight.flown || track ? <><br />{text.flight.flown.source}</> : null}</p>
      <FlightActions flight={flight} />
    </div>
  );
}

// How it went beside the plan: only what is worth saying, and the climb,
// cruise and descent it really flew.
function Went({ flown, track, flight, locale }: { flown?: Flown; track: Track | null; flight: Flight; locale: Locale }) {
  const text = ui[locale].flight.flown;
  const n = (value: number) => formatNumber(value, locale);
  const late = (flown?.late ?? 0) >= LATE ? formatMinutes(flown!.late!, locale) : null;
  const home = Math.abs(flown?.lateIn ?? 0) >= LATE ? formatMinutes(Math.abs(flown!.lateIn!), locale) : null;
  const longer = track && flight.km > 500 && track.km - flight.km >= flight.km * 0.08 ? track.km - flight.km : 0;
  const lines = [late || home ? text.late(late, home, (flown?.lateIn ?? 0) < 0) : "", track ? text.path(n(track.km), longer ? n(longer) : null, n(track.high)) : ""].filter(Boolean);
  if (!lines.length) return null;
  return (
    <div className={styles.went}>
      {track ? <Profile track={track} label={text.profile} /> : null}
      <p>{lines.join(locale === "en" ? " " : "")}</p>
    </div>
  );
}
const LATE = 15;

// Height over time, take-off at the left edge and landing at the right.
function Profile({ track, label }: { track: Track; label: string }) {
  const { points, high } = track, W = 320, H = 40;
  const first = Math.max(0, points.findIndex((point) => point[3] > 0) - 1), last = points.length - 1 - Math.max(0, [...points].reverse().findIndex((point) => point[3] > 0) - 1);
  const shown = points.slice(first, last + 1), start = shown[0][0], span = Math.max(1, shown.at(-1)![0] - start);
  const line = shown.map(([at, , , height]) => `${((at - start) / span * W).toFixed(1)} ${(H - height / Math.max(1, high) * (H - 2)).toFixed(1)}`).join("L");
  return (
    <svg className={styles.profile} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
      <path d={`M0 ${H}L${line}L${W} ${H}Z`} data-fill="true" />
      <path d={`M${line}`} />
    </svg>
  );
}

// The window to sit by for the sunrise or sunset on a flight still ahead, or
// what the seat already booked will see.
function seatAdvice(sky: Sky, flight: Flight, locale: Locale) {
  const [event] = sky.events;
  if (!event) return null;
  const text = planUi[locale];
  const body = flight.aircraft?.body;
  const yours = seatSide(flight.seat, body);
  if (yours) return text.seatYours(flight.seat!, text.side[yours.side], text.event[event.kind], yours.side === event.side);
  const letter = event.side === "left" ? "A" : body === "widebody" ? "K" : body === "narrowbody" ? "F" : null;
  return letter ? text.seatPick(letter) : null;
}

// The aircraft as itself: the type drawn to scale, then the airframe that flew.
// Counts are of flights flown; a booked flight is measured against them.
function AircraftSection({ flight, flown, landed }: { flight: Flight; flown: Flight[]; landed: boolean }) {
  const { locale } = useLocale();
  const text = ui[locale];
  const fleet = fleetUi[locale];
  const aircraft = flight.aircraft!;
  const n = (value: number) => formatNumber(value, locale);
  const icao = aircraft.icao.toUpperCase();
  const type = aircraftType(icao);
  const registration = aircraft.registration;
  const sameTail = registration ? flown.filter((item) => item.aircraft?.registration === registration && item.id !== flight.id) : [];
  const onType = flown.filter((item) => item.aircraft?.icao?.toUpperCase() === icao).length;
  const before = landed ? flown.slice(0, flown.findIndex((item) => item.id === flight.id)) : flown;
  const firstOfType = (aircraft.source === "operated" || !landed) && !before.some((item) => item.aircraft?.icao?.toUpperCase() === icao);
  const model = localModel(aircraft.model, locale);
  // A type only booked so far has no page of its own yet.
  const typeHref = onType ? `/fleet/${encodeURIComponent(icao)}` : null;
  return (
    <section className={styles.aircraft} aria-labelledby="aircraft-title">
      <h2 id="aircraft-title" className={common.sectionTitle}>{text.flight.aircraft}</h2>
      {type ? (
        typeHref ? (
          <Link href={typeHref} className={styles.drawing} aria-label={model}>
            <AircraftProfile icao={icao} length={fleet.metres(formatNumber(type.variant.length, locale, 1))} tentative={aircraft.source === "typical"} />
          </Link>
        ) : (
          <span className={styles.drawing}>
            <AircraftProfile icao={icao} length={fleet.metres(formatNumber(type.variant.length, locale, 1))} tentative={aircraft.source === "typical"} />
          </span>
        )
      ) : null}
      <div className={styles.typeLine}>
        {typeHref ? <Link href={typeHref} className={styles.primaryLink}>{model}</Link> : <p className={styles.primary}>{model}</p>}
        <p>{[text.flight.basis[aircraft.source], firstOfType ? text.flight.firstType : fleet.onType(n(onType))].join(" · ")}</p>
        {flight.operation ? <p>{text.flight.operatedBy(carrierName(flight.operation.airline, locale), flight.operation.flight)}</p> : null}
      </div>
      {registration ? (
        <div className={styles.tail}>
          <AirframePhoto registration={registration} credit={fleet.credit} />
          <div className={styles.tailText}>
            <strong>{registration}</strong>
            {sameTail.length ? <p>{text.flight.sameTail(n(sameTail.length + 1))}</p> : null}
            {sameTail.length ? (
              <p className={styles.dates}>
                {sameTail.slice(-4).map((item) => <Link key={item.id} href={`/flights/${encodeURIComponent(item.id)}`} className={styles.inline}>{formatDay(item.date, locale)}</Link>)}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

// Every flight on these pages is the reader's own, so any can be put right or deleted.
function FlightActions({ flight }: { flight: Flight }) {
  const viewer = useViewer();
  const { locale } = useLocale();
  const router = useRouter();
  const text = accountUi[locale];
  const [state, setState] = useState<"idle" | "confirm" | "busy">("idle");
  const [editing, setEditing] = useState(false);
  const previous = usePreviousPath();
  // The form opens under the button that asked for it, which may be the foot of the screen.
  const shown = useCallback((node: HTMLElement | null) => node?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }), []);
  const [error, setError] = useState<string | null>(null);
  if (!viewer) return null;
  if (editing) {
    return (
      <div>
        <section ref={shown} className={styles.editing} aria-label={text.flight.editTitle}>
          <h2 className={styles.editTitle}>{text.flight.editTitle}</h2>
          <FlightForm key={flight.id} flight={flight} onCancel={() => setEditing(false)} onStale={() => router.refresh()} onDone={() => { setEditing(false); say(text.settings.saved); router.refresh(); }} />
        </section>
      </div>
    );
  }
  const run = async () => {
    if (state === "idle") { setState("confirm"); return; }
    if (state === "busy") return;
    setState("busy");
    const result = await call(`/api/flights/${encodeURIComponent(flight.id)}`, { method: "DELETE" });
    if (!result.ok) { setError(result.error); setState("idle"); return; }
    // Back to the list it was opened from, with its search as it was.
    if (previous?.split("?")[0] === "/log") router.back(); else router.push("/log");
    flightRemoved(flight.id, [flight.flight, `${cityOf(flight.origin, locale)} → ${cityOf(flight.destination, locale)}`].filter(Boolean).join(" "));
  };
  return (
    <div>
    <p className={styles.remove}>
      <button type="button" onClick={() => { setError(null); setEditing(true); }} className={styles.editButton}>{text.flight.edit}</button>
      <button type="button" onClick={run} onBlur={() => { if (state === "confirm") setState("idle"); }} data-armed={state === "confirm" ? "true" : undefined} disabled={state === "busy"}>
        {state === "busy" ? text.flight.removing : state === "confirm" ? text.flight.confirm : text.flight.remove}
      </button>
      {error ? <span role="alert">{errorText(text, error)}</span> : null}
    </p>
    </div>
  );
}

// The reader's own line about the flight, written where it is read.
function Note({ flight }: { flight: Flight }) {
  const { locale } = useLocale();
  const text = accountUi[locale].flight;
  const [writing, setWriting] = useState(false);
  // The form and what it leaves share a place, so the focus comes back to it.
  return (
    <div>
      {writing ? <NoteForm flight={flight} onDone={() => setWriting(false)} />
        : flight.note ? <button type="button" className={styles.note} title={text.noteEdit} onClick={() => setWriting(true)}>{flight.note}</button>
        : <button type="button" className={styles.noteAdd} onClick={() => setWriting(true)}>{text.noteAdd}</button>}
    </div>
  );
}

function NoteForm({ flight, onDone }: { flight: Flight; onDone: () => void }) {
  const { locale } = useLocale();
  const router = useRouter();
  const text = accountUi[locale];
  const [note, setNote] = useState(flight.note ?? "");
  const field = useCallback((node: HTMLTextAreaElement | null) => { node?.focus(); node?.setSelectionRange(node.value.length, node.value.length); }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (busy) return;
    const was = valuesOf(flight);
    if (note.trim() === was.note) { onDone(); return; }
    setBusy(true);
    const result = await call(`/api/flights/${encodeURIComponent(flight.id)}`, { method: "PATCH", body: { ...was, note: note.trim(), was } });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    onDone();
    router.refresh();
  };
  return (
    <form className={styles.noteForm} onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <textarea
        ref={field}
        value={note} maxLength={500} rows={3} placeholder={text.flight.notePlaceholder} aria-label={text.flight.labels.note}
        onChange={(event) => setNote(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save(); } if (event.key === "Escape") { event.stopPropagation(); onDone(); } }}
      />
      <p className={styles.remove}>
        <button type="submit" disabled={busy}>{busy ? text.flight.saving : text.flight.save}</button>
        <button type="button" onClick={onDone} disabled={busy} className={styles.editButton}>{text.flight.cancel}</button>
        <span>{error ? errorText(text, error) : text.flight.hints.note}</span>
      </p>
    </form>
  );
}
