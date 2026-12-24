"use client";

import type { Accounts } from "../../lib/admin";
import { formatNumber } from "../../lib/copy";
import { useDesk, useWhen } from "./AdminFrame";
import { Board, Who, sizeOf, type Mark } from "./parts";
import styles from "./Admin.module.css";

// Everyone with an account, and what each of them got out of the site day by
// day: a dot is flights saved, a cross is a read that brought nothing.
export default function AccountsView({ data }: { data: Accounts }) {
  const { text, locale } = useDesk();
  const when = useWhen();
  const number = (value: number) => formatNumber(value, locale);
  const rows = data.accounts.map((account) => ({
    key: account.id,
    href: `/admin/people/${account.id}`,
    tone: account.tone,
    lead: <><Who owner={account} /><small>{account.email || when.day(account.createdAt)}</small></>,
    figures: [<b key="n">{number(account.flights)}</b>, when.ago(account.seenAt, data.asOf)],
    marks: account.days.flatMap((day): Mark[] => [
      ...(day.added ? [{ day: day.day, kind: "saved" as const, size: sizeOf(day.added), tip: `${text.boardSaved} ${number(day.added)}` }] : []),
      ...(day.failed ? [{ day: day.day, kind: "failed" as const, tip: `${text.boardFailed} ${number(day.failed)}` }] : []),
      ...(day.left ? [{ day: day.day, kind: "draft" as const, tip: `${text.boardLeft} ${number(day.left)}` }] : []),
    ]),
  }));
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1 className={styles.title}>{text.accountsTitle(number(data.accounts.length))}</h1>
        <Legend items={[["saved", text.boardSaved], ["failed", text.boardFailed], ["draft", text.boardLeft]]} />
      </header>
      <Board rows={rows} today={data.today} heads={[text.flightsShort, text.lastSeen]} label={text.people} />
    </div>
  );
}

export function Legend({ items }: { items: [Mark["kind"], string][] }) {
  return <p className={styles.legend}>{items.map(([kind, label]) => <span key={kind}><i data-kind={kind} aria-hidden="true" />{label}</span>)}</p>;
}
