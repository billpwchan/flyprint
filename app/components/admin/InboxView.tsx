"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DatabaseBackup, HardDrive, KeyRound } from "lucide-react";
import { GROUPS, canSetAside, groupOf, type Finding, type Held, type Inbox, type Owner, type Run } from "../../lib/admin";
import { registerAtlas } from "../../lib/atlas";
import { bytes } from "../../lib/copy-admin";
import { accountUi, errorText } from "../../lib/copy-account";
import { formatDuration, formatLegDate, formatNumber } from "../../lib/copy";
import { cityOf } from "../../lib/places";
import { useAddressParam } from "../shell/address";
import { OURS } from "../../lib/server/import/types";
import { call, reload } from "../account/api";
import FlightForm from "../flight/FlightForm";
import { useDesk, useWhen } from "./AdminFrame";
import { DayColumns, FlightTitle, OutcomeMark, SkyLanes, Sure, Who, nameOfSource, useArrows, useNameOf } from "./parts";
import styles from "./Admin.module.css";

// What needs the owner of the site, one thing at a time: the list on the
// left, what there is to see and do about the chosen one on the right.

type Usage = { days: { day: string; calls: number }[]; today: string };

export default function InboxView({ inbox, usage, chosen }: { inbox: Inbox; usage: Usage; chosen: string }) {
  registerAtlas(inbox.atlas);
  const { text, locale, act, busy } = useDesk();
  const describe = useDescribe(inbox);
  const people = useNameOf(inbox.owners);
  const [key, setKey] = useAddressParam("at", "/admin", chosen);
  const list = GROUPS.flatMap((group) => inbox.findings.filter((finding) => groupOf[finding.kind] === group));
  // When the one in view is settled it leaves the list, and the next takes its place.
  const [place, setPlace] = useState(0);
  const found = list.findIndex((finding) => finding.key === key);
  const index = found >= 0 ? found : Math.min(place, list.length - 1);
  if (found >= 0 && found !== place) setPlace(found);
  const finding = list[index] as Finding | undefined;
  const pane = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(!!chosen);
  const pick = (next: Finding) => { setKey(next.key); setOpen(true); };
  useArrows((step) => { const next = list[Math.max(0, Math.min(list.length - 1, index + step))]; if (next) pick(next); }, () => setOpen(false));
  const shown = finding?.key;
  useEffect(() => {
    pane.current?.scrollTo({ top: 0 });
    rail.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
  }, [shown]);

  const reopen = inbox.checked ? <p className={styles.aside}>{text.asideCount(formatNumber(inbox.checked, locale))}<button type="button" disabled={busy} onClick={() => act({ do: "bringBack" }, text.done)}>{text.bringBack}</button></p> : null;
  if (!finding) return (
    <div className={styles.page}><h1 className={styles.title}>{text.clear}</h1><p className={styles.lead}>{text.clearLead}</p>{reopen}</div>
  );

  return (
    <div className={styles.split} data-open={open ? "true" : undefined}>
      <div ref={rail} className={styles.rail}>
        <h1 className={styles.title}>{text.waiting(formatNumber(list.length, locale))}</h1>
        {GROUPS.map((group) => {
          const items = list.filter((item) => groupOf[item.kind] === group);
          return items.length ? (
            <section key={group} className={styles.group}>
              <h2>{text.group[group]}</h2>
              <ul>
                {items.map((item) => {
                  const { title, line } = describe(item);
                  return (
                    <li key={item.key}>
                      <button type="button" className={styles.item} aria-current={item.key === finding.key ? "true" : undefined} onClick={() => pick(item)}>
                        <Sign finding={item} tone={people.owner} />
                        <span><strong>{title}</strong><small>{line}</small></span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null;
        })}
        {reopen}
      </div>
      <div ref={pane} className={styles.pane}>
        <button type="button" className={styles.paneBack} onClick={() => setOpen(false)}>{text.back}</button>
        <article key={finding.key} className={styles.case}>
          <h2 className={styles.caseTitle}>{describe(finding).title}</h2>
          <p className={styles.caseLine}>{describe(finding).line}</p>
          <Case finding={finding} inbox={inbox} usage={usage} />
          {canSetAside(finding.kind) ? <footer><button type="button" className={styles.quiet} disabled={busy} onClick={() => act({ do: "setAside", key: finding.key }, text.aside)}>{text.setAside}</button></footer> : null}
        </article>
      </div>
    </div>
  );
}

function Sign({ finding, tone }: { finding: Finding; tone: (id: string) => Owner | undefined }) {
  const owners = finding.kind === "twins" ? finding.flights.map((flight) => flight.owner) : "owner" in finding ? [finding.owner] : [];
  if (finding.kind === "key") return <KeyRound className={styles.serviceSign} aria-hidden="true" />;
  if (finding.kind === "backup") return <DatabaseBackup className={styles.serviceSign} aria-hidden="true" />;
  if (finding.kind === "disk") return <HardDrive className={styles.serviceSign} aria-hidden="true" />;
  return <span className={styles.sign} aria-hidden="true">{owners.map((id) => <Who key={id} owner={tone(id) ? { ...tone(id)!, name: "" } : undefined} />)}</span>;
}

function useDescribe(inbox: Inbox) {
  const { text, locale } = useDesk();
  const when = useWhen();
  const { name } = useNameOf(inbox.owners);
  const number = (value: number) => formatNumber(value, locale);
  const numbers = (flights: Held[]) => flights.map((flight) => flight.flight || `${flight.origin}–${flight.destination}`).join(" · ");
  return (finding: Finding): { title: string; line: string } => {
    switch (finding.kind) {
      case "key": return { title: text.keyTitle(finding.state.name === "ANTHROPIC_API_KEY"), line: `${text.keyFault(finding.state.fault ?? "")} · ${when.ago(finding.state.faultAt, inbox.asOf)}` };
      case "backup": return { title: text.backupTitle, line: finding.at === null ? text.backupNone : text.backupLast(when.ago(finding.at, inbox.asOf)) };
      case "disk": return { title: text.diskTitle, line: text.diskLeft(bytes(finding.free)) };
      case "ask": return { title: text.helpTitle(name(finding.owner)), line: text.helpLine(when.ago(finding.run.asked, inbox.asOf), number(finding.run.found)) };
      case "stuck": return { title: text.stuckTitle(name(finding.owner)), line: text.stuckLine(number(finding.runs.length)) };
      case "clash": {
        // The most telling of what is wrong names the group.
        const kinds = finding.joins.map((join) => join.kind);
        const kind = kinds.includes("repeat") ? "repeat" : kinds.includes("again") ? "again" : kinds.includes("overlap") ? "overlap" : "unreachable";
        return { title: text.clashTitle[kind], line: `${name(finding.owner)} · ${when.day(finding.flights[0].date)} · ${numbers(finding.flights)}` };
      }
      case "speed": return { title: text.speedTitle, line: `${name(finding.owner)} · ${when.day(finding.flights[0].date)} · ${numbers(finding.flights)}` };
      case "twins": return { title: text.twinsTitle(name(finding.flights[0].owner), name(finding.flights[1].owner)), line: `${when.day(finding.flights[0].date)} · ${finding.flights[0].flight}` };
      case "km": return { title: text.kmTitle(number(finding.flights.length)), line: text.kmLine };
      case "drafts": return { title: text.draftsTitle(number(finding.runs.length)), line: text.draftsLine };
      case "probes": return { title: text.probesTitle(number(finding.refs.length)), line: text.probesLine };
      case "files": return { title: text.filesTitle, line: text.filesLine(bytes(finding.files.reduce((sum, file) => sum + file.bytes, 0))) };
      case "sessions": return { title: text.sessionsTitle(name(finding.owner)), line: text.sessionsLine(number(finding.count)) };
    }
  };
}

function Case({ finding, inbox, usage }: { finding: Finding; inbox: Inbox; usage: Usage }) {
  const { text, locale, act, busy } = useDesk();
  const when = useWhen();
  const people = useNameOf(inbox.owners);
  const number = (value: number) => formatNumber(value, locale);
  switch (finding.kind) {
    case "key": return (
      <>
        <p className={styles.prose}>{finding.covered ? text.keyCovered : text.keyAlone}</p>
        <DayColumns days={usage.days.map(({ day, calls }) => ({ day, count: calls }))} today={usage.today} tip={(day, count) => text.usageOn(day, number(count))} />
        <p className={styles.caption}>{text.usageTitle}</p>
        <div className={styles.actions}><a className={styles.primary} href="https://console.anthropic.com/settings/billing" target="_blank" rel="noreferrer">{text.keyAction}</a></div>
        <p className={styles.note}>{text.keyNext}</p>
      </>
    );
    case "backup": return <div className={styles.actions}><button type="button" className={styles.primary} disabled={busy} onClick={() => act({ do: "backup" }, text.backedUp)}>{text.backupNow}</button></div>;
    case "disk": return <div className={styles.actions}><Link className={styles.primary} href="/admin/storage">{text.storage}</Link></div>;
    case "ask": return (
      <>
        {finding.run.note ? <p className={styles.prose}>{finding.run.note}</p> : null}
        <Help run={finding.run} owner={people.owner(finding.owner)} primary />
        <p className={styles.note}>{text.askHint}</p>
        <Files run={finding.run} />
      </>
    );
    case "stuck": return <Stuck owner={people.owner(finding.owner)} runs={finding.runs} />;
    case "clash":
    case "speed": return (
      <>
        {finding.kind === "clash" && finding.before ? <Beside label={text.before} flight={finding.before} /> : null}
        <Editable flights={finding.flights}>{(actions) => <SkyLanes flights={finding.flights} joins={finding.kind === "clash" ? finding.joins : []} atlas={inbox.atlas} actions={actions} />}</Editable>
        {finding.kind === "clash" && finding.after ? <Beside label={text.after} flight={finding.after} /> : null}
        {finding.kind === "speed" ? <p className={styles.prose}>{finding.flights.map((flight) => `${number(flight.km)} km · ${formatDuration(Math.round((flight.lands - flight.departAt!) / 60_000), locale)} · ${number(Math.round(flight.km / ((flight.lands - flight.departAt!) / 3_600_000)))} km/h`).join()}</p> : null}
        <p className={styles.note}>{finding.kind === "clash" ? text.clashHint : text.speedHint}</p>
      </>
    );
    case "twins": {
      const [a, b] = finding.flights, id = (flight: Held) => `${flight.owner}/${flight.id}`;
      return (
        <>
          <Editable flights={finding.flights}>{(actions) => <SkyLanes flights={finding.flights} atlas={inbox.atlas} owners={inbox.owners} actions={actions} />}</Editable>
          <div className={styles.actions}>
            {[[a, b], [b, a]].map(([source, target]) => <button key={id(source)} type="button" className={styles.secondary} disabled={busy} onClick={() => act({ do: "copyTimes", from: id(source), id: id(target) }, text.done)}>{text.twinsUse(people.name(source.owner))}</button>)}
          </div>
          <p className={styles.note}>{text.twinsHint}</p>
        </>
      );
    }
    case "km": {
      const top = Math.max(...finding.flights.map((flight, index) => Math.max(flight.km, finding.right[index])));
      return (
        <>
          <div className={styles.actions}><button type="button" className={styles.primary} disabled={busy} onClick={() => act({ do: "distances" }, text.done)}>{text.kmAction}</button></div>
          <p className={styles.note}>{text.kmHint}</p>
          <table className={styles.distances}>
            <thead><tr><th /><th /><th /><th>{text.kmStored}</th><th>{text.kmRight}</th></tr></thead>
            <tbody>
              {finding.flights.map((flight, index) => {
                const right = finding.right[index], less = Math.min(flight.km, right), more = Math.max(flight.km, right);
                return (
                  <tr key={`${flight.owner}/${flight.id}`}>
                    <td><Who owner={people.owner(flight.owner)} small /></td>
                    <td><FlightTitle flight={flight} /> <small>{when.day(flight.date)}</small></td>
                    <td><div className={styles.measure}><span>{flight.origin}–{flight.destination}</span><i style={{ width: `${(less / top) * 100}%` }} /><i data-off="true" style={{ width: `${((more - less) / top) * 100}%` }} /></div></td>
                    <td>{number(flight.km)}</td><td>{number(right)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      );
    }
    case "drafts": return (
      <>
        <div className={styles.actions}><button type="button" className={styles.primary} disabled={busy} onClick={() => act({ do: "emptyDrafts" }, text.tidied)}>{text.draftsAction}</button></div>
        <RunList runs={finding.runs} owners={inbox.owners} />
      </>
    );
    case "probes": return (
      <>
        <div className={styles.actions}><button type="button" className={styles.primary} disabled={busy} onClick={() => act({ do: "probes" }, text.tidied)}>{text.probesAction}</button></div>
        <ul className={styles.plain}>{finding.refs.map(({ ref, visits }) => <li key={ref}><code>{ref}</code><span>{text.visitsOn(number(visits))}</span></li>)}</ul>
      </>
    );
    case "files": return (
      <>
        <p className={styles.prose}>{text.filesHint}</p>
        <ul className={styles.plain}>{finding.files.map((file) => <li key={file.name}><code>{file.name}</code><span>{bytes(file.bytes)}</span><Sure sure={text.filesSure} disabled={busy} onSure={() => act({ do: "file", name: file.name }, text.removed)}>{text.filesAction}</Sure></li>)}</ul>
      </>
    );
    case "sessions": return <div className={styles.actions}><button type="button" className={styles.primary} disabled={busy} onClick={() => act({ do: "staleSessions", owner: finding.owner }, text.ended)}>{text.sessionsAction}</button></div>;
  }
}

// The flight on either side of the ones in question.
function Beside({ label, flight }: { label: string; flight: Held }) {
  const { locale } = useDesk();
  return <p className={styles.beside}><span>{label}</span><FlightTitle flight={flight} /><span>{formatLegDate(flight.date, locale)}</span><span>{cityOf(flight.origin, locale)} → {cityOf(flight.destination, locale)}</span></p>;
}

// Lanes whose flights can be put right or taken out where they are shown.
function Editable({ flights, children }: { flights: Held[]; children: (actions: (flight: Held) => React.ReactNode) => React.ReactNode }) {
  const { text, changed, say, busy } = useDesk();
  const [editing, setEditing] = useState<string | null>(null);
  const id = (flight: Held) => `${flight.owner}/${flight.id}`;
  const open = flights.find((flight) => id(flight) === editing);
  const remove = async (flight: Held) => {
    const result = await call(`/api/flights/${encodeURIComponent(flight.id)}`, { method: "DELETE", owner: flight.owner });
    if (result.ok) changed({ text: text.removed, log: result.log }); else say({ text: text.failed, wrong: true });
  };
  return (
    <>
      {children((flight) => (
        <>
          <button type="button" className={styles.quiet} aria-expanded={editing === id(flight)} onClick={() => setEditing(editing === id(flight) ? null : id(flight))}>{text.edit}</button>
          <Sure sure={text.removeSure} disabled={busy} onSure={() => remove(flight)}>{text.remove}</Sure>
        </>
      ))}
      {open ? <div className={styles.editor}><FlightForm key={id(open)} flight={open} owner={open.owner} onCancel={() => setEditing(null)} onDone={(_, log) => { setEditing(null); changed({ text: text.done, log }); }} /></div> : null}
    </>
  );
}

// Reading an import's files again, checking it as its owner would, and writing to them.
export function Help({ run, owner, primary = false }: { run: Run; owner: Owner | undefined; primary?: boolean }) {
  const { text, act, busy } = useDesk();
  if (!owner) return null;
  const enter = async () => { if ((await call("/api/admin", { method: "POST", body: { do: "enter", owner: owner.id } })).ok) reload(`/import?id=${run.id}`); };
  return (
    <div className={styles.actions}>
      {run.kept.length && (!run.found || run.sources.some((source) => source.error)) ? <button type="button" className={primary ? styles.primary : styles.secondary} disabled={busy} onClick={() => act({ do: "again", id: run.id }, text.againDone)}>{text.readAgain}</button> : null}
      {run.outcome === "draft" ? <button type="button" className={styles.secondary} disabled={busy} onClick={enter}>{text.checkFor}</button> : null}
      {owner.email && primary ? <a className={styles.quiet} href={`mailto:${owner.email}`}>{text.stuckWrite}</a> : null}
    </div>
  );
}

// An import's files: what each was, what came of it, and the file itself.
export function Files({ run }: { run: Run }) {
  const { text, locale } = useDesk();
  const router = useRouter();
  const reading = run.outcome === "reading";
  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [reading, router]);
  return (
    <>
      <ul className={styles.sources}>
        {run.sources.map((source, position) => (
          <li key={position}>
            <strong>{nameOfSource(source, text)}</strong>
            <span>{[bytes(source.size), source.format ? `${text.readAs} ${accountUi[locale].import.kinds[source.format] ?? source.format}` : "", text.ofFlights(formatNumber(source.flights, locale))].filter(Boolean).join(" · ")}</span>
            {source.error ? <em>{errorText(accountUi[locale], source.error)}</em> : null}
            {run.kept.includes(position) ? <a className={styles.quiet} href={`/api/admin?view=original&id=${encodeURIComponent(run.id)}&n=${position}`} target="_blank" rel="noreferrer">{text.openFile}</a> : null}
          </li>
        ))}
      </ul>
      {run.kept.length ? <p className={styles.note}>{text.openNote}</p> : null}
    </>
  );
}

// The reading service being down is the site's fault and is owned up to; a
// file nobody could read is asked for instead.
function Stuck({ owner, runs }: { owner: Owner | undefined; runs: Run[] }) {
  const { text, busy, act } = useDesk();
  if (!owner) return null;
  const ours = runs.some((run) => run.sources.some((source) => source.error && OURS.has(source.error)));
  const kept = runs.find((run) => run.kept.length && run.outcome === "failed");
  const write = () => {
    const body = ours ? text.stuckBody(window.location.origin) : text.stuckAsk;
    window.location.href = `mailto:${owner.email}?subject=${encodeURIComponent(ours ? text.stuckSubject : text.stuckAskSubject)}&body=${encodeURIComponent(body)}`;
  };
  return (
    <>
      <div className={styles.actions}>
        {kept ? <button type="button" className={styles.primary} disabled={busy} onClick={() => act({ do: "again", id: kept.id }, text.againDone)}>{text.readAgain}</button> : null}
        <button type="button" className={kept ? styles.secondary : styles.primary} onClick={write}>{text.stuckWrite}</button>
        <button type="button" className={styles.secondary} disabled={busy} onClick={async () => { if ((await call("/api/admin", { method: "POST", body: { do: "enter", owner: owner.id } })).ok) reload("/import"); }}>{text.importFor}</button>
        <Link href={`/admin/people/${owner.id}`} className={styles.quiet}>{text.stuckOpen}</Link>
      </div>
      <p className={styles.note}>{text.stuckMail}</p>
      <RunList runs={runs} owners={[]} />
    </>
  );
}

export function RunList({ runs, owners }: { runs: Run[]; owners: Owner[] }) {
  const { text, locale } = useDesk();
  const when = useWhen();
  const people = useNameOf(owners);
  const accounts = accountUi[locale];
  return (
    <ul className={styles.runs}>
      {runs.map((run) => {
        const errors = [...new Set(run.sources.flatMap((source) => source.error ? [errorText(accounts, source.error)] : []))];
        return (
          <li key={run.id}>
            <OutcomeMark kind={run.outcome} />
            <Link href={`/admin/imports?at=${run.id}`}>
              <strong>{when.moment(run.at)}</strong>
              {owners.length ? <Who owner={people.owner(run.owner)} small /> : null}
              <span>{run.outcome === "failed" ? errors.join(" · ") || text.outcome.failed : `${text.outcome[run.outcome]} ${text.ofFlights(formatNumber(run.outcome === "saved" ? run.added : run.found, locale))}`}</span>
              <small>{[...(run.byAdmin ? [text.byAdmin] : []), ...run.sources.map((source) => nameOfSource(source, text))].join(" · ")}</small>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
