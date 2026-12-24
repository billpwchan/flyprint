"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import { accountUi, errorText } from "../../lib/copy-account";
import { formatDate } from "../../lib/copy";
import { cityOf } from "../../lib/places";
import { residenceOf } from "../../lib/residence";
import { call } from "../account/api";
import AirportInput from "../flight/AirportInput";
import { useArchive } from "../ArchiveProvider";
import { useLocale } from "../LocaleProvider";
import base from "../account/Account.module.css";
import styles from "./Homes.module.css";

type Line = { key: number; code: string; from: string };
let keys = 0;
const line = (code = "", from = ""): Line => ({ key: ++keys, code, from });

// Where the reader has lived, which every trip is divided by: read from the
// flights until they say so themselves, and from then on kept as they wrote it.
export default function Homes() {
  const { all: flights, homes: stated } = useArchive();
  const { locale } = useLocale();
  const router = useRouter();
  const text = accountUi[locale];
  const copy = text.homes;
  const homes = useMemo(() => stated?.map((home, index) => ({ ...home, to: stated[index + 1]?.from ?? null })) ?? residenceOf(flights).homes, [flights, stated]);
  const told = !!stated;
  const [lines, setLines] = useState<Line[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!homes.length) return null;

  const open = () => { setError(null); setLines(homes.map((home, index) => line(home.code, index ? home.from : ""))); };
  const change = (key: number, next: Partial<Line>) => { setError(null); setLines((current) => current?.map((item) => item.key === key ? { ...item, ...next } : item) ?? null); };
  const put = async (value: { code: string; from: string }[] | null) => {
    if (busy) return;
    setBusy(true);
    const result = await call("/api/account/homes", { method: "PUT", body: { homes: value } });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    setLines(null);
    router.refresh();
  };
  const submit = (event: FormEvent) => { event.preventDefault(); if (lines) void put(lines.map(({ code, from }, index) => ({ code: code.trim().toUpperCase(), from: index ? from : "" }))); };
  const ready = !!lines?.length && lines.every((item, index) => item.code.trim() && (index === 0 || item.from));

  return (
    <section className={styles.homes} aria-label={copy.title}>
      <header>
        <h2>{copy.title}</h2>
        {lines ? null : <button type="button" onClick={open}>{copy.edit}</button>}
      </header>
      {lines ? (
        <form onSubmit={submit} noValidate>
          <p className={base.note}>{copy.lead}</p>
          <ol className={styles.lines}>
            {lines.map((item, index) => (
              <li key={item.key}>
                <AirportInput label={copy.city} value={item.code} onChange={(code) => change(item.key, { code })} locale={locale} focused={index > 0 && !item.code} />
                {index ? (
                  <label className={base.field}><span>{copy.from}</span><input type="date" className={base.input} value={item.from} onChange={(event) => change(item.key, { from: event.target.value })} /></label>
                ) : <p className={styles.start}>{copy.start}</p>}
                {lines.length > 1 ? <button type="button" onClick={() => { setError(null); setLines(lines.filter((other) => other.key !== item.key)); }}>{copy.remove}</button> : null}
              </li>
            ))}
          </ol>
          <button type="button" className={base.quiet} onClick={() => setLines([...lines, line()])}>{copy.add}</button>
          {error ? <p className={base.error} role="alert">{errorText(text, error)}</p> : null}
          <div className={base.actions}>
            <button type="submit" className={base.primary} disabled={!ready || busy}>{busy ? copy.saving : copy.save}</button>
            <button type="button" className={base.quiet} onClick={() => setLines(null)} disabled={busy}>{copy.cancel}</button>
            {told ? <button type="button" className={base.quiet} onClick={() => put(null)} disabled={busy}>{copy.reset}</button> : null}
          </div>
        </form>
      ) : (
        <>
          <ol className={styles.list}>
            {homes.map((home, index) => (
              <li key={`${home.code}${home.from}`}><strong>{cityOf(home.code, locale)}</strong><span>{index ? formatDate(home.from, locale) : copy.start}{home.to ? ` – ${formatDate(home.to, locale)}` : ""}</span></li>
            ))}
          </ol>
          <p className={styles.basis}>{told ? copy.told : copy.read}</p>
        </>
      )}
    </section>
  );
}
