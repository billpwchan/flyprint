"use client";

import type { LogEntry, LogLine, Owner } from "../../lib/admin";
import { formatNumber } from "../../lib/copy";
import { useDesk, useWhen } from "./AdminFrame";
import { Who, useNameOf } from "./parts";
import styles from "./Admin.module.css";

// Every change made from these pages, as it was before and after, with the
// way back.
export default function LogView({ entries, owners }: { entries: LogEntry[]; owners: Owner[] }) {
  const { text, locale, act, busy } = useDesk();
  const when = useWhen();
  const people = useNameOf(owners);
  if (!entries.length) return <div className={styles.page}><h1 className={styles.title}>{text.logNone}</h1><p className={styles.lead}>{text.logLead}</p></div>;
  const days = [...new Set(entries.map((entry) => when.dayOf(entry.at)))];
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>{text.logTitle}</h1>
      <p className={styles.lead}>{text.logLead}</p>
      <ol className={styles.log}>
        {days.map((day) => (
          <li key={day}>
            <h2>{when.day(day)}</h2>
            <ul>
              {entries.filter((entry) => when.dayOf(entry.at) === day).map((entry) => (
                <li key={entry.id} data-undone={entry.undoneAt ? "true" : undefined}>
                  <time>{when.clock(entry.at)}</time>
                  <div>
                    <p>{entry.owner ? <Who owner={people.owner(entry.owner)} /> : entry.name ? <span>{entry.name}</span> : null}<strong>{text.action[entry.action] ?? entry.action}</strong>{typeof entry.detail.file === "string" ? <code>{entry.detail.file}</code> : typeof entry.detail.count === "number" ? <span>{formatNumber(entry.detail.count, locale)}</span> : null}</p>
                    {entry.lines.map((line, index) => <Line key={index} line={line} />)}
                    {entry.more ? <small>{text.andMore(formatNumber(entry.more, locale))}</small> : null}
                  </div>
                  {entry.undoneAt ? <span>{text.restored(when.moment(entry.undoneAt))}</span> : entry.can ? <button type="button" className={styles.quiet} disabled={busy} onClick={() => act({ do: "undo", id: String(entry.id) }, text.undone)}>{text.undo}</button> : null}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </div>
  );
}

const NAMES: Record<string, "date" | "flight" | "route" | "time" | "aircraft" | "seat"> = { date: "date", flight: "flight", origin: "route", destination: "route", depart: "time", arrive: "time", aircraft: "aircraft", seat: "seat" };
function Line({ line }: { line: LogLine }) {
  const { text } = useDesk();
  return (
    <p className={styles.logLine} data-kind={line.kind}>
      <span>{line.date}</span><b>{line.flight || "—"}</b><span>{line.origin}–{line.destination}</span>
      {line.fields.map((field) => <span key={field.field}>{NAMES[field.field] ? text.columns[NAMES[field.field]] : field.field === "km" ? text.fields.km : text.fields.cabin} <s>{field.from || "—"}</s> → {field.to || "—"}</span>)}
    </p>
  );
}
