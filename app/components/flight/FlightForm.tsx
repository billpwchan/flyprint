"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Flight } from "../../lib/data";
import { localeIndex } from "../../lib/i18n";
import { accountUi, errorText } from "../../lib/copy-account";
import { readsAsNumber } from "../../lib/flightNumber";
import { useLocale } from "../LocaleProvider";
import { call } from "../account/api";
import { stepThrough, useEscape } from "../shell/keyboard";
import base from "../account/Account.module.css";
import AirportInput from "./AirportInput";
import { useFlownLegs, type FlownLeg } from "./useFlown";
import { useRoutes, type End, type Suggested } from "./useRoutes";
import styles from "./FlightForm.module.css";

// One flight by hand, or a logged one put right. The server reads it the way
// it reads an import row, so codes, times and distance come out the same.

export type Values = { date: string; flight: string; origin: string; destination: string; depart: string; arrive: string; seat: string; cabin: string; aircraft: string; registration: string; note: string };
const CABINS = ["economy", "premium", "business", "first"] as const;
const FIELD_OF: Record<string, keyof Values> = {
  no_date: "date", no_origin: "origin", no_destination: "destination", date: "date", flight: "flight", origin: "origin", destination: "destination", same_airport: "destination", time: "depart",
  origin_ambiguous: "origin", destination_ambiguous: "destination", aircraft: "aircraft", registration: "registration", registration_type: "aircraft",
};

// What the day's record fills in. The two times, and a type with its
// registration, belong to one flight and come together or not at all.
const FROM_RECORD = [["origin"], ["destination"], ["depart", "arrive"], ["aircraft", "registration"]] as const;

// A new flight starts without a day: filled in for the reader, today's would be
// saved for a flight of years ago without anyone noticing.
export function valuesOf(flight?: Flight): Values {
  return {
    date: flight?.date ?? "", flight: flight?.flight ?? "", origin: flight?.origin ?? "", destination: flight?.destination ?? "",
    depart: flight?.depart ?? "", arrive: flight?.arrive ?? "", seat: flight?.seat ?? "", cabin: flight?.cabin ?? "",
    aircraft: flight?.aircraft?.model ?? "", registration: flight?.aircraft?.registration ?? "", note: flight?.note ?? "",
  };
}

// What was typed and not saved, kept while this tab is open: a page left halfway
// (back, or off to look something up) has it on return.
const unsaved = new Map<string, { from: string; values: Values }>();

export type Saved = { id: string; date: string; flight: string; origin: string; destination: string };

// A city's name, with the airport's code where the number serves two in one city.
function endName(end: End, legs: Suggested["legs"], index: number) {
  const twins = new Set(legs.flatMap((leg) => [leg.origin, leg.destination]).filter((other) => other.city[index] === end.city[index]).map((other) => other.code));
  return twins.size > 1 ? `${end.city[index]} ${end.code}` : end.city[index];
}

// owner: whose flight it is, when the admin writes it for someone else.
// prefill: what a new flight starts from, such as the way back.
// onStale: the flight changed elsewhere; loading it again brings that here.
export default function FlightForm({ flight, prefill, owner, onDone, onCancel, onStale }: {
  flight?: Flight; prefill?: Partial<Values>; owner?: string; onDone: (id: string, log: string, saved: Saved) => void; onCancel: () => void; onStale?: () => void;
}) {
  const { locale } = useLocale();
  const text = accountUi[locale];
  const copy = text.flight;
  const [initial, setInitial] = useState<Values>(() => ({ ...valuesOf(flight), ...prefill }));
  const place = owner === undefined ? flight?.id ?? "new" : null;
  const [left] = useState(() => { const kept = place === null ? undefined : unsaved.get(place); return kept?.from === JSON.stringify(initial) ? kept.values : null; });
  const [values, setValues] = useState<Values>(left ?? initial);
  // The ends the form filled in itself, which a new number may change again.
  const [filled, setFilled] = useState<{ origin: string; destination: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => { first.current?.focus({ preventScroll: true }); }, []);

  // The flight as it is now, after it changed elsewhere: what was not touched
  // here follows, what was stays as typed.
  const latest = flight ? valuesOf(flight) : initial;
  if (flight && JSON.stringify(latest) !== JSON.stringify(initial)) {
    setInitial(latest);
    setValues(Object.fromEntries(Object.entries(values).map(([field, value]) => [field, value === initial[field as keyof Values] ? latest[field as keyof Values] : value])) as Values);
  }

  const routes = useRoutes(values.flight, values.date);
  const [seen, setSeen] = useState(routes);
  if (routes !== seen) {
    setSeen(routes);
    // A new flight's empty ends are filled from its number; what the reader typed is left alone.
    const own = filled && values.origin === filled.origin && values.destination === filled.destination;
    if (routes && !flight && (own || (!values.origin.trim() && !values.destination.trim()))) {
      const leg = routes.lead ? routes.legs[0] : null;
      const next = { origin: leg?.origin.code ?? "", destination: leg?.destination.code ?? "" };
      setFilled(leg ? next : null);
      setValues({ ...values, ...next });
    }
  }
  // Then the day's own record: ends, times and airframe, wherever the reader wrote nothing. What it filled
  // in goes again with the number it came from.
  const record = useFlownLegs(flight ? "" : values.flight, values.date);
  const [auto, setAuto] = useState<Partial<Values>>({});
  const [read, setRead] = useState(record);
  // chosen: the reader pressed this leg, so its two ends are what they want.
  const take = (leg: FlownLeg | null, chosen = false) => {
    const next = { ...values }, wrote: Partial<Values> = {};
    const given: Partial<Values> = leg ? { origin: leg.origin.code, destination: leg.destination.code, depart: leg.depart, arrive: leg.arrive, aircraft: leg.aircraft, registration: leg.registration } : {};
    for (const group of FROM_RECORD) {
      const mine = (field: keyof Values) => !!values[field] && values[field] === auto[field];
      const guess = (field: keyof Values) => !!filled && (field === "origin" || field === "destination") && values[field] === filled[field];
      const free = group.every((field) => !values[field].trim() || mine(field) || guess(field)) || (chosen && group.length === 1);
      for (const field of group) {
        if (free && given[field]) { next[field] = given[field]; wrote[field] = given[field]; }
        else if (mine(field)) next[field] = "";
      }
    }
    setAuto(wrote);
    setValues(next);
  };
  if (record !== read) {
    setRead(record);
    const typed = (field: "origin" | "destination") => values[field] && values[field] !== filled?.[field] && values[field] !== auto[field] ? values[field].trim().toUpperCase() : "";
    const fits = (record ?? []).filter((leg) => (!typed("origin") || leg.origin.code === typed("origin")) && (!typed("destination") || leg.destination.code === typed("destination")));
    if (fits.length === 1 || Object.keys(auto).length) take(fits.length === 1 ? fits[0] : null);
  }
  const current = `${values.origin.trim().toUpperCase()}|${values.destination.trim().toUpperCase()}`;
  const legs = record?.length ? record : routes?.legs ?? [];
  const recorded = !!record?.some((leg) => `${leg.origin.code}|${leg.destination.code}` === current);
  const guessed = !recorded && !!routes && !!filled && current === `${filled.origin}|${filled.destination}`;
  const others = legs.filter((leg) => `${leg.origin.code}|${leg.destination.code}` !== current);
  // Editing a flight whose route is one the number flies needs no list.
  const offered = legs.length && others.length && (!flight || others.length === legs.length) ? legs : [];
  const index = localeIndex(locale);

  const set = (field: keyof Values) => (value: string) => {
    // Ends that came from a number go when it is no longer one.
    const stale = field === "flight" && filled && values.origin === filled.origin && values.destination === filled.destination && !readsAsNumber(value.trim());
    if (stale) setFilled(null);
    setValues((current) => ({ ...current, ...(stale ? { origin: "", destination: "" } : {}), [field]: value }));
    if (problem) setProblem(null);
  };
  const changed = JSON.stringify(values) !== JSON.stringify(initial);
  useEffect(() => {
    if (place === null) return;
    if (changed) unsaved.set(place, { from: JSON.stringify(initial), values }); else unsaved.delete(place);
  }, [place, changed, initial, values]);
  // With nothing typed there is nothing to lose.
  useEscape(form, changed || busy ? null : onCancel);
  const missing = !values.date ? "no_date" : !values.origin.trim() ? "no_origin" : !values.destination.trim() ? "no_destination" : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!changed || busy) return;
    if (missing) { setProblem(missing); return; }
    setBusy(true);
    setProblem(null);
    const result = await call<Saved>(flight ? `/api/flights/${encodeURIComponent(flight.id)}` : "/api/flights", { method: flight ? "PATCH" : "POST", body: flight ? { ...values, was: initial } : values, owner });
    setBusy(false);
    if (!result.ok) { setProblem(result.error); if (result.error === "conflict") onStale?.(); return; }
    if (place !== null) unsaved.delete(place);
    onDone(result.data.id, result.log, result.data);
  };

  const wrong = problem ? FIELD_OF[problem] : undefined;
  // What is wrong is said under its own field, and the form goes there: the
  // button is a screen below it on a phone.
  useEffect(() => {
    const field = wrong && form.current?.querySelector<HTMLInputElement>("input[aria-invalid='true']");
    if (!field) return;
    field.scrollIntoView({ block: "center" });
    field.focus({ preventScroll: true });
  }, [wrong, problem]);
  const message = problem ? copy.problems[problem] ?? errorText(text, problem) : null;
  const field = (name: keyof Values, label: string, options: { hint?: string; mono?: boolean; type?: string; inputMode?: "text" | "numeric"; placeholder?: string; upper?: boolean; ref?: typeof first } = {}) => (
    <label className={base.field}>
      <span>{label}</span>
      <input
        ref={options.ref}
        className={`${base.input} ${options.mono ? base.mono : ""}`}
        type={options.type ?? "text"}
        inputMode={options.inputMode}
        value={values[name]}
        placeholder={options.placeholder}
        autoComplete="off"
        autoCapitalize={options.upper ? "characters" : undefined}
        spellCheck={false}
        aria-invalid={wrong === name ? "true" : undefined}
        onChange={(event) => set(name)(options.upper ? event.target.value.toUpperCase() : event.target.value)}
      />
      {wrong === name ? <small role="alert">{message}</small> : options.hint ? <small>{options.hint}</small> : null}
    </label>
  );

  return (
    <form ref={form} className={styles.form} onSubmit={submit} noValidate>
      {left && changed ? <p className={base.note}>{copy.left} <button type="button" className={styles.reset} onClick={() => { setValues(initial); setFilled(null); setAuto({}); setProblem(null); }}>{copy.leftReset}</button></p> : null}
      <div className={styles.pair}>
        {field("date", copy.labels.date, { type: "date", ref: flight ? undefined : first })}
        {field("flight", copy.labels.flight, { hint: copy.hints.flight, mono: true, upper: true, ref: flight ? first : undefined })}
      </div>
      <div className={styles.pair}>
        <AirportInput label={copy.labels.origin} hint={copy.hints.airport} value={values.origin} onChange={set("origin")} invalid={wrong === "origin"} problem={wrong === "origin" ? message : null} locale={locale} />
        <AirportInput label={copy.labels.destination} hint={copy.hints.airport} value={values.destination} onChange={set("destination")} invalid={wrong === "destination"} problem={wrong === "destination" ? message : null} locale={locale} side="end" />
        {recorded || guessed || offered.length ? (
          <div className={styles.routes} aria-live="polite">
            <p>{recorded ? copy.route.flown(values.flight.trim()) : guessed ? (routes?.sure === false ? copy.route.old(routes.flight) : copy.route.filled(routes?.flight ?? "")) : copy.route.choose(routes?.flight ?? "")}</p>
            {offered.length ? <div className={styles.chips}>
              {offered.map((leg) => {
                const chosen = `${leg.origin.code}|${leg.destination.code}` === current;
                return (
                  <button key={`${leg.origin.code}${leg.destination.code}`} type="button" aria-pressed={chosen} title={`${leg.origin.name[index]} → ${leg.destination.name[index]}`}
                    onClick={() => { if ("depart" in leg) take(leg as FlownLeg, true); else setValues((now) => ({ ...now, origin: leg.origin.code, destination: leg.destination.code })); setFilled(null); if (problem) setProblem(null); }}>
                    {endName(leg.origin, legs, index)} → {endName(leg.destination, legs, index)}
                  </button>
                );
              })}
            </div> : null}
          </div>
        ) : null}
      </div>
      <div className={styles.pair}>
        {field("depart", copy.labels.depart, { hint: copy.hints.time, mono: true, inputMode: "numeric", placeholder: "09:30" })}
        {field("arrive", copy.labels.arrive, { mono: true, inputMode: "numeric", placeholder: "13:05" })}
      </div>
      <div className={base.field}>
        <span>{copy.cabin}</span>
        <div className={styles.cabins} role="radiogroup" tabIndex={-1} aria-label={copy.cabin} onKeyDown={(event) => stepThrough(event, "[role=radio]", true)}>
          {CABINS.map((cabin, place) => (
            <button key={cabin} type="button" role="radio" aria-checked={values.cabin === cabin} tabIndex={values.cabin === cabin || !values.cabin && !place ? 0 : -1} onClick={() => set("cabin")(values.cabin === cabin ? "" : cabin)}>
              {copy.cabins[cabin]}
            </button>
          ))}
        </div>
      </div>
      <div className={styles.trio}>
        {field("seat", copy.labels.seat, { mono: true, upper: true })}
        {field("aircraft", copy.labels.aircraft, { hint: copy.hints.aircraft })}
        {field("registration", copy.labels.registration, { hint: copy.hints.registration, mono: true, upper: true })}
      </div>
      <label className={base.field}>
        <span>{copy.labels.note}</span>
        <textarea className={`${base.textarea} ${styles.note}`} value={values.note} maxLength={500} rows={2} onChange={(event) => set("note")(event.target.value)} />
        <small>{copy.hints.note}</small>
      </label>
      {message && !wrong ? <p className={base.error} role="alert">{message}</p> : null}
      <div className={base.actions}>
        <button type="submit" className={base.primary} disabled={!changed || busy}>{busy ? copy.saving : copy.save}</button>
        <button type="button" className={base.quiet} onClick={() => { if (place !== null) unsaved.delete(place); onCancel(); }} disabled={busy}>{copy.cancel}</button>
      </div>
    </form>
  );
}
