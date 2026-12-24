"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Owner, Profile } from "../../lib/admin";
import { formatNumber } from "../../lib/copy";
import { accountUi } from "../../lib/copy-account";
import { call, reload } from "../account/api";
import FlightForm from "../flight/FlightForm";
import { useDesk, useWhen } from "./AdminFrame";
import { RunList } from "./InboxView";
import { Sure, Who, toneStyle } from "./parts";
import styles from "./Admin.module.css";

// One account: whose it is, what they have, and everything that can be done
// for them or to it.
export default function PersonView({ profile, self, asOf }: { profile: Profile; self: boolean; asOf: number }) {
  const { text, locale, act, changed, busy } = useDesk();
  const when = useWhen();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const { account } = profile;
  const number = (value: number) => formatNumber(value, locale);
  const name = account.guest ? text.trial : account.name;
  const enter = async (to: string) => { if (self || (await call("/api/admin", { method: "POST", body: { do: "enter", owner: account.id } })).ok) reload(to); };
  const seen = profile.sessions.map((session) => session.seenAt ?? 0).sort((a, b) => b - a)[0] || null;
  return (
    <div className={styles.page} style={toneStyle(account.tone)}>
      <Link href="/admin/people" className={styles.back}>{text.people}</Link>
      <header className={styles.personHead}>
        <h1><i aria-hidden="true" />{name}</h1>
        <p>{[account.email, `${text.joined} ${when.day(account.createdAt)}`, `${text.lastSeen} ${when.ago(account.seenAt, asOf)}`].filter(Boolean).join(" · ")}</p>
      </header>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} onClick={() => enter("/")}>{self ? text.toMap : text.openMap}</button>
        <button type="button" className={styles.secondary} onClick={() => enter("/import")}>{self ? accountUi[locale].menu.import : text.importFor}</button>
        <button type="button" className={styles.secondary} aria-expanded={adding} onClick={() => setAdding(!adding)}>{text.addFor}</button>
        {account.flights ? <a className={styles.quiet} href={`/api/export?for=${account.id}`} download>{text.exportFlights}</a> : null}
      </div>
      {adding ? <div className={styles.editor}><FlightForm owner={account.id} onCancel={() => setAdding(false)} onDone={(_, log) => { setAdding(false); changed({ text: text.added, log }); }} /></div> : null}

      <div className={styles.personBody}>
        <section>
          <h2 className={styles.sectionTitle}>{text.byYear}<Link href={`/admin/flights?who=${account.id}`}>{text.shown(number(account.flights))}{account.ahead ? `，${text.aheadShort(number(account.ahead))}` : ""}</Link></h2>
          <ol className={styles.years}>
            {[...profile.years].reverse().map(({ year, days }) => (
              <li key={year}>
                <span>{year}</span>
                <div>{days.map((day) => <Link key={day.id} href={`/admin/flights?who=${account.id}&at=${encodeURIComponent(`${account.id}/${day.id}`)}`} tabIndex={-1} aria-hidden="true" data-wrong={day.wrong ? "true" : undefined} style={{ left: `${day.at * 100}%` }} />)}</div>
                <b>{number(days.length)}</b>
              </li>
            ))}
          </ol>
          {profile.years.length ? <p className={styles.caption}>{text.byYearHint}</p> : <p className={styles.note}>{text.noFlights}</p>}
        </section>
        <div>
          <section>
            <h2 className={styles.sectionTitle}>{text.history}</h2>
            {profile.runs.length ? <RunList runs={profile.runs} owners={[]} /> : <p className={styles.note}>{text.noHistory}</p>}
          </section>
          {profile.linked.length ? (
            <section>
              <h2 className={styles.sectionTitle}>{text.linkedWith}</h2>
              <ul className={styles.plain}>{profile.linked.map((link) => <li key={link.id}><Link href={`/admin/people/${link.id}`}><Who owner={link as unknown as Owner} /></Link><span>{link.shares === "all" ? text.sharesAll : text.sharesTogether}</span></li>)}</ul>
            </section>
          ) : null}
          {account.guest ? null : (
            <section>
              <h2 className={styles.sectionTitle}>{text.publicPage}</h2>
              <ul className={styles.plain}><li>{account.share ? <><a href={`/s/${account.share}`} target="_blank" rel="noreferrer"><code>/s/{account.share}</code></a><button type="button" className={styles.quiet} disabled={busy} onClick={() => act({ do: "unshare", owner: account.id }, text.stopped)}>{text.publicStop}</button></> : <span>{text.publicOff}</span>}</li></ul>
            </section>
          )}
          <section>
            <h2 className={styles.sectionTitle}>{text.signIns}</h2>
            <ul className={styles.plain}><li><span>{text.signInsCount(number(profile.sessions.length))}{seen ? `，${text.signInsUsed(when.ago(seen, asOf))}` : ""}</span>{profile.sessions.length > (self ? 1 : 0) ? <Sure sure={text.endSure} disabled={busy} onSure={() => act({ do: "sessions", owner: account.id }, text.ended)}>{self ? text.endSignInsSelf : text.endSignIns}</Sure> : null}</li></ul>
          </section>
          {self ? null : (
            <section>
              <h2 className={styles.sectionTitle}>{text.deleteAccount}</h2>
              <ul className={styles.plain}><li><span>{text.deleteHint}</span><Sure sure={text.deleteSure(name)} disabled={busy} onSure={async () => { if (await act({ do: "deleteAccount", owner: account.id }, text.removed)) router.push("/admin/people"); }}>{text.deleteAccount}</Sure></li></ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
