"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { Names } from "../../lib/data";
import { localeIndex, type Locale } from "../../lib/i18n";
import base from "../account/Account.module.css";
import styles from "./FlightForm.module.css";

type Match = { code: string; city: Names; name: Names; country: string; countryName: Names };
type Answer = { query: string; found: Match[]; lead: Match | null };

// A code, a city or an airport's name; suggestions come as the reader types,
// and the airport a code stands for is named under the field. onPick hears a
// choice made from the list, after onChange.
export default function AirportInput({ label, hint = "", value, onChange, onPick, invalid = false, problem = null, locale, side = "start", focused = false }: {
  label: string; hint?: string; value: string; onChange: (value: string) => void; onPick?: (code: string) => void; invalid?: boolean; problem?: string | null; locale: Locale; side?: "start" | "end"; focused?: boolean;
}) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [named, setNamed] = useState<Match | null>(null);
  // Left before the answer came: a name that means one airport still becomes it.
  const left = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const options = useRef<HTMLUListElement>(null);
  const list = useId();
  const index = localeIndex(locale);
  const typed = value.trim();

  const pick = (match: Match) => { setNamed(match); setOpen(false); if (match.code !== value) { onChange(match.code); onPick?.(match.code); } };
  const settle = useRef(pick);
  useEffect(() => { settle.current = pick; });
  useEffect(() => { if (focused) input.current?.focus({ preventScroll: true }); }, [focused]);

  useEffect(() => {
    if (!typed) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/airports?q=${encodeURIComponent(typed)}`, { signal: controller.signal });
        const { airports, resolved } = (await response.json()) as { airports: Match[]; resolved: string | null };
        const lead = airports.find((match) => match.code === resolved) ?? null;
        setAnswer({ query: typed, found: airports, lead });
        setActive(0);
        setNamed(airports.find((match) => match.code === typed.toUpperCase()) ?? null);
        if (left.current && lead && typed.toUpperCase() !== lead.code) settle.current(lead);
      } catch { /* typing on; the next answer replaces this one */ }
    }, 140);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [typed]);

  const shown = typed && answer ? answer.found : [];
  const listed = open && shown.length > 0;
  const exact = named && named.code === typed.toUpperCase() ? named : null;
  // The list opens inside a panel that scrolls: it comes into view with the field.
  useEffect(() => { if (listed) options.current?.scrollIntoView({ block: "nearest" }); }, [listed]);

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!listed) return;
    if (event.key === "ArrowDown") { event.preventDefault(); setActive((active + 1) % shown.length); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((active - 1 + shown.length) % shown.length); }
    else if (event.key === "Enter") { event.preventDefault(); pick(shown[active]); }
    // Tab takes what is highlighted and moves on.
    else if (event.key === "Tab" && !event.shiftKey && answer?.query === typed && !exact) pick(shown[active]);
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); }
  };

  return (
    <label className={`${base.field} ${styles.airport}`} data-side={side}>
      <span>{label}</span>
      <input
        ref={input}
        className={base.input}
        value={value}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        role="combobox"
        aria-expanded={listed}
        aria-controls={list}
        aria-autocomplete="list"
        aria-activedescendant={listed ? `${list}-${active}` : undefined}
        aria-invalid={invalid ? "true" : undefined}
        onChange={(event) => { onChange(event.target.value); setOpen(true); }}
        onFocus={(event) => { left.current = false; setOpen(!exact); event.currentTarget.select(); }}
        onBlur={() => {
          left.current = true;
          setOpen(false);
          // A name leaves the field as the airport it stands for, in view before saving.
          if (answer?.lead && answer.query === typed && typed.toUpperCase() !== answer.lead.code) pick(answer.lead);
        }}
        onKeyDown={onKey}
      />
      {problem ? <small role="alert">{problem}</small> : <small>{exact ? (exact.name[index] === exact.city[index] ? exact.name[index] : `${exact.name[index]} · ${exact.city[index]}`) : hint}</small>}
      {listed ? (
        <ul ref={options} className={styles.suggestions} id={list} role="listbox">
          {shown.map((match, position) => (
            <li
              key={match.code}
              id={`${list}-${position}`}
              role="option"
              aria-selected={position === active}
              onMouseDown={(event) => { event.preventDefault(); pick(match); }}
              onMouseEnter={() => setActive(position)}
            >
              <b>{match.code}</b>
              <span>{match.name[index]}</span>
              <i>{match.city[index] === match.countryName[index] ? match.city[index] : `${match.city[index]} · ${match.countryName[index]}`}</i>
            </li>
          ))}
        </ul>
      ) : null}
    </label>
  );
}
