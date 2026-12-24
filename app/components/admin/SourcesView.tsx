"use client";

import type { Referrer } from "../../lib/admin";
import { formatNumber } from "../../lib/copy";
import { useDesk } from "./AdminFrame";
import { Board, sizeOf, type Mark } from "./parts";
import { Legend } from "./AccountsView";
import styles from "./Admin.module.css";

// Where visitors come from: each link against the days it brought someone.
export default function SourcesView({ refs, today }: { refs: Referrer[]; today: string }) {
  const { text, locale } = useDesk();
  const number = (value: number) => formatNumber(value, locale);
  const rows = refs.map((item) => ({
    key: item.ref,
    lead: <code>{item.ref}</code>,
    figures: [<b key="v">{number(item.visits)}</b>, item.trials ? number(item.trials) : "", item.signups ? number(item.signups) : ""],
    marks: item.days.flatMap((day): Mark[] => {
      const tip = [text.visitsOn(number(day.visits)), day.trials ? text.trialsOn(number(day.trials)) : "", day.signups ? text.signupsOn(number(day.signups)) : ""].filter(Boolean).join("，");
      return [{ day: day.day, kind: day.signups ? "signup" : "visit", size: sizeOf(day.visits), tip }];
    }),
  }));
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1 className={styles.title}>{text.sourcesTitle}</h1>
        <Legend items={[["visit", text.visits], ["signup", text.signups]]} />
      </header>
      <p className={styles.lead}>{text.sourcesLead}</p>
      <Board dense rows={rows} today={today} heads={[text.visits, text.trials, text.signups]} label={text.sources} />
    </div>
  );
}
