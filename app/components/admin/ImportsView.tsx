"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Owner, Run } from "../../lib/admin";
import { bytes } from "../../lib/copy-admin";
import { accountUi, errorText } from "../../lib/copy-account";
import { formatNumber } from "../../lib/copy";
import { useAddressParam } from "../shell/address";
import { useDesk, useWhen } from "./AdminFrame";
import { OwnerSelect } from "./FlightsView";
import { OutcomeMark, Who, nameOfSource, useArrows, useNameOf } from "./parts";
import styles from "./Admin.module.css";

// Every file anyone gave the site to read: what it was, what came out, and
// the way to take it back.
const PATH = "/admin/imports";
type Read = { date?: string; flight?: string; origin?: string; destination?: string; depart?: string; arrive?: string };

export default function ImportsView({ runs, owners, asked }: { runs: Run[]; owners: Owner[]; asked: { who: string; state: string; at: string } }) {
  const { text, locale } = useDesk();
  const when = useWhen();
  const people = useNameOf(owners);
  const accounts = accountUi[locale];
  const number = (value: number) => formatNumber(value, locale);
  const [who, setWho] = useAddressParam("who", PATH, asked.who);
  const [state, setState] = useAddressParam("state", PATH, asked.state);
  const [at, setAt] = useAddressParam("at", PATH, asked.at);
  const mine = runs.filter((run) => !who || run.owner === who);
  const list = mine.filter((run) => state !== "failed" || run.outcome === "failed");
  const index = Math.max(0, list.findIndex((run) => run.id === at)), run = runs.find((item) => item.id === at) ?? list[index];
  const body = useRef<HTMLDivElement>(null);
  useArrows((step) => { const next = list[Math.max(0, Math.min(list.length - 1, index + step))]; if (next) setAt(next.id); }, () => setAt(""));
  useEffect(() => { body.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [at]);
  const result = (item: Run) => item.outcome === "failed" || item.outcome === "reading" ? text.outcome[item.outcome] : `${text.outcome[item.outcome]} ${text.ofFlights(number(item.outcome === "saved" ? item.added : item.found))}`;
  return (
    <div className={styles.sheetPage} data-open={at ? "true" : undefined}>
      <div className={styles.sheet}>
        <div className={styles.filters}>
          <h1 className={styles.title}>{text.importsTitle(number(list.length))}</h1>
          <OwnerSelect owners={owners} value={who} onChange={setWho} all={text.everyone} label={text.columns.owner} />
          <div className={styles.states} role="group">
            <button type="button" aria-pressed={state !== "failed"} onClick={() => setState("")}>{text.filterAll}<small>{number(mine.length)}</small></button>
            <button type="button" aria-pressed={state === "failed"} onClick={() => setState("failed")}>{text.filterFailed}<small>{number(mine.filter((item) => item.outcome === "failed").length)}</small></button>
          </div>
        </div>
        <div ref={body} className={`${styles.table} ${styles.importTable}`} role="grid" aria-label={text.imports}>
          {list.map((item) => (
            <button key={item.id} type="button" role="row" className={styles.tableRow} aria-selected={item.id === run?.id} onClick={() => setAt(item.id)}>
              <span data-column="when">{when.moment(item.at)}</span>
              <span data-column="owner"><Who owner={people.owner(item.owner)} /></span>
              <span data-column="outcome"><OutcomeMark kind={item.outcome} />{result(item)}</span>
              <span data-column="files">{item.sources.length > 1 ? <b>{text.files(number(item.sources.length))}</b> : null}{item.sources.map((source) => nameOfSource(source, text)).join(" · ")}</span>
            </button>
          ))}
        </div>
      </div>
      <aside className={styles.inspector}>
        {run ? (
          <div className={styles.file}>
            <header><Who owner={people.owner(run.owner)} /><button type="button" className={`${styles.quiet} ${styles.phoneClose}`} onClick={() => setAt("")}>{text.close}</button></header>
            <h2 className={styles.fileTitle}><span className={styles.flightTitle}><OutcomeMark kind={run.outcome} /><b>{result(run)}</b></span><small>{when.moment(run.at)}</small></h2>
            {run.byAdmin ? <p className={styles.note}>{text.byAdmin}</p> : null}
            {run.updated || run.removed ? <p className={styles.note}>{text.changedToo(number(run.updated), number(run.removed))}</p> : null}
            <ul className={styles.sources}>
              {run.sources.map((source, position) => (
                <li key={position}>
                  <strong>{nameOfSource(source, text)}</strong>
                  <span>{[bytes(source.size), source.format ? `${text.readAs} ${source.format}` : "", text.ofFlights(number(source.flights))].filter(Boolean).join(" · ")}</span>
                  {source.error ? <em>{errorText(accounts, source.error)}</em> : null}
                </li>
              ))}
            </ul>
            <Contents key={run.id} run={run} />
          </div>
        ) : null}
      </aside>
    </div>
  );
}

// What is still kept of a read: the flights it found, until they are saved
// (then they are the owner's) or the draft is dropped.
function Contents({ run }: { run: Run }) {
  const { text, act, busy, locale } = useDesk();
  const [rows, setRows] = useState<Read[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin?view=import&id=${encodeURIComponent(run.id)}`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() as Promise<{ rows: { fields: Read }[] }> : { rows: [] })
      .then((detail) => setRows(detail.rows.map((row) => row.fields))).catch(() => {});
    return () => controller.abort();
  }, [run.id]);
  const draft = run.outcome === "draft" || (run.outcome === "failed" && rows !== null);
  return (
    <>
      {rows === null ? null : rows.length ? (
        <section>
          <h3 className={styles.sectionTitle}>{text.inFile}</h3>
          <ul className={styles.readRows}>{rows.slice(0, 80).map((row, index) => <li key={index}><span>{row.date ?? "—"}</span><b>{row.flight || "—"}</b><span>{row.origin || "?"}–{row.destination || "?"}</span><span>{row.depart ? `${row.depart} – ${row.arrive ?? ""}` : ""}</span></li>)}</ul>
          {rows.length > 80 ? <p className={styles.note}>{text.andMore(formatNumber(rows.length - 80, locale))}</p> : null}
        </section>
      ) : run.outcome === "dropped" || run.outcome === "undone" ? <p className={styles.note}>{text.nothingLeft}</p> : run.outcome === "saved" ? <p className={styles.actions}><Link className={styles.secondary} href={`/admin/flights?who=${run.owner}`}>{text.flights}</Link></p> : <p className={styles.note}>{text.noRows}</p>}
      {run.outcome === "saved" || draft ? <div className={styles.actions}><button type="button" className={styles.quiet} disabled={busy} onClick={() => act({ do: "withdraw", id: run.id }, text.done)}>{run.outcome === "saved" ? text.withdraw : text.withdrawDraft}</button></div> : null}
    </>
  );
}
