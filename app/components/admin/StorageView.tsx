"use client";

import { useEffect, useState } from "react";
import type { Device, KeyState, Storage } from "../../lib/admin";
import { bytes } from "../../lib/copy-admin";
import { formatNumber } from "../../lib/copy";
import { useAddressParam } from "../shell/address";
import { call } from "../account/api";
import { useDesk, useWhen } from "./AdminFrame";
import { DayColumns } from "./parts";
import styles from "./Admin.module.css";

// What the site keeps and where: the volume to scale, every table down to its
// rows, the backups, the reading keys, and the browsers that may look.
export default function StorageView({ storage, table, asOf }: { storage: Storage; table: string; asOf: number }) {
  const { text, locale, act, busy } = useDesk();
  const when = useWhen();
  const number = (value: number) => formatNumber(value, locale);
  const [name, setName] = useAddressParam("table", "/admin/storage", table);
  const parts = storage.parts.filter((part) => part.bytes);
  const total = parts.reduce((sum, part) => sum + part.bytes, 0);
  const most = Math.max(...storage.tables.map((item) => item.bytes ?? 0), 1);
  const failed = storage.flown.days.slice(-7).reduce((sum, day) => sum + day.failed, 0);
  const picked = storage.tables.find((item) => item.name === name);
  return (
    <div className={styles.sheetPage} data-open={picked ? "true" : undefined} data-wide="true">
      <div className={`${styles.sheet} ${styles.scrolls}`}>
        <h1 className={styles.title}>{text.storageTitle}</h1>
        <p className={styles.lead}>{storage.disk.total ? text.diskFree(bytes(storage.disk.free), bytes(storage.disk.total)) : ""}</p>
        <div className={styles.volume} aria-hidden="true">{parts.map((part) => <i key={part.key} data-part={part.key} style={{ flexGrow: part.bytes / total }} />)}</div>
        <dl className={styles.parts}>
          {parts.map((part) => <div key={part.key}><dt><i data-part={part.key} aria-hidden="true" />{text.parts[part.key]}</dt><dd><b>{bytes(part.bytes)}</b><span>{text.partsLine[part.key]}</span></dd></div>)}
        </dl>

        <h2 className={styles.sectionTitle}>{text.tablesTitle}</h2>
        <ul className={styles.tables}>
          {storage.tables.map((item) => (
            <li key={item.name}>
              <button type="button" aria-current={item.name === name ? "true" : undefined} onClick={() => setName(item.name === name ? "" : item.name)}>
                <strong>{text.tables[item.name]}</strong><code>{item.name}</code><span>{text.rows(number(item.rows))}</span>
                <i aria-hidden="true"><b style={{ width: `${((item.bytes ?? 0) / most) * 100}%` }} /></i><span>{item.bytes === null ? "" : bytes(item.bytes)}</span>
              </button>
            </li>
          ))}
        </ul>

        <div className={styles.columns}>
          <section>
            <h2 className={styles.sectionTitle}>{text.keysTitle}</h2>
            <ul className={styles.plain}>{storage.keys.map((state, index) => <KeyLine key={state.name} state={state} first={index === 0} asOf={asOf} />)}</ul>
            <DayColumns days={storage.usage.map(({ day, calls }) => ({ day, count: calls }))} today={storage.today} length={36} tip={(day, count) => text.usageOn(day, number(count))} />
            <p className={styles.caption}>{text.usageTitle}，{text.usageQuota(number(storage.quota))}</p>
          </section>
          <section>
            <h2 className={styles.sectionTitle}>{text.flownTitle}</h2>
            {storage.flown.set ? (
              <>
                <ul className={styles.plain}><li><span>{text.flownHeld(number(storage.flown.flights), number(storage.flown.tracks))}</span></li>{failed ? <li data-down="true"><span>{text.flownFailed(number(failed))}</span></li> : null}</ul>
                <DayColumns days={storage.flown.days.map(({ day, legs, tracks }) => ({ day, count: legs + tracks }))} today={storage.today} length={36} tip={(day, count) => text.usageOn(day, number(count))} />
                <p className={styles.caption}>{text.flownCaption(number(storage.flown.daily))}</p>
              </>
            ) : <p className={styles.note}>{text.flownOff}</p>}
          </section>
          <section>
            <h2 className={styles.sectionTitle}>{text.backupsTitle}</h2>
            <ul className={styles.plain}>{storage.backups.map((item) => <li key={item.day}><span>{when.day(item.day)}</span><span>{bytes(item.bytes)}</span></li>)}</ul>
            <div className={styles.actions}><button type="button" className={styles.quiet} disabled={busy} onClick={() => act({ do: "backup" }, text.backedUp)}>{text.backupNow}</button></div>
          </section>
        </div>
        <Devices devices={storage.devices} asOf={asOf} />
      </div>
      <aside className={styles.inspector}>{picked ? <Table key={picked.name} name={picked.name} onClose={() => setName("")} /> : null}</aside>
    </div>
  );
}

function KeyLine({ state, first, asOf }: { state: KeyState; first: boolean; asOf: number }) {
  const { text } = useDesk();
  const when = useWhen();
  const down = state.set && state.faultAt !== null && state.faultAt > (state.okAt ?? 0);
  return (
    <li data-down={down ? "true" : undefined}>
      <strong>{text.keyName(first)}</strong>
      <span>{!state.set ? text.keyUnset : down ? `${text.keyFault(state.fault ?? "")} · ${text.lastFault} ${when.ago(state.faultAt, asOf)}` : state.okAt ? `${text.keyOk} · ${text.lastOk} ${when.ago(state.okAt, asOf)}` : text.keyUnused}</span>
    </li>
  );
}

function Devices({ devices, asOf }: { devices: Device[]; asOf: number }) {
  const { text, act, busy, say } = useDesk();
  const when = useWhen();
  const [link, setLink] = useState<string | null>(null);
  const make = async () => {
    const result = await call<{ path: string }>("/api/admin", { method: "POST", body: { do: "link" } });
    if (result.ok) setLink(`${window.location.origin}${result.data.path}`); else say({ text: text.failed, wrong: true });
  };
  return (
    <section>
      <h2 className={styles.sectionTitle}>{text.devicesTitle}</h2>
      <ul className={styles.plain}>
        {devices.map((device) => (
          <li key={device.id}>
            <strong>{device.name}{device.here ? <small>{text.thisOne}</small> : null}</strong><span>{when.ago(device.seenAt, asOf)}</span>
            {device.here ? null : <button type="button" className={styles.quiet} disabled={busy} onClick={() => act({ do: "dropDevice", id: device.id }, text.done)}>{text.deviceDrop}</button>}
          </li>
        ))}
      </ul>
      <p className={styles.note}>{text.deviceLead}</p>
      <div className={styles.actions}><button type="button" className={styles.quiet} onClick={make}>{text.deviceAdd}</button></div>
      {link ? (
        <div className={styles.link}>
          <input readOnly value={link} aria-label={text.deviceAdd} onFocus={(event) => event.target.select()} />
          <button type="button" className={styles.secondary} onClick={() => navigator.clipboard.writeText(link).then(() => say({ text: text.copied }), () => {})}>{text.copy}</button>
          <p className={styles.note}>{text.deviceLink}</p>
        </div>
      ) : null}
    </section>
  );
}

type Rows = { columns: { name: string; secret: boolean }[]; rows: (string | number | null)[][]; total: number };
function Table({ name, onClose }: { name: string; onClose: () => void }) {
  const { text, locale, version } = useDesk();
  const when = useWhen();
  const [data, setData] = useState<Rows | null>(null);
  const [query, setQuery] = useState("");
  const read = async (offset: number, signal?: AbortSignal) => {
    const response = await fetch(`/api/admin?${new URLSearchParams({ view: "table", name, q: query.trim(), offset: String(offset) })}`, { signal }).catch(() => null);
    if (!response?.ok) return;
    const next = (await response.json()) as Rows;
    setData((current) => offset && current ? { ...next, rows: [...current.rows, ...next.rows] } : next);
  };
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => read(0, controller.signal), query ? 180 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, query, version]);
  // Times are kept as milliseconds; shown as the moment they are, with the number on hover.
  const cell = (column: string, value: string | number | null) => typeof value === "number" && /(_at|^at)$/.test(column) ? <time title={String(value)}>{when.moment(value)}</time> : value === null ? <i>—</i> : String(value);
  return (
    <div className={`${styles.file} ${styles.raw}`}>
      <header><h2>{text.tables[name]} <code>{name}</code></h2><button type="button" className={styles.quiet} onClick={onClose}>{text.close}</button></header>
      <label className={styles.search}><input type="search" value={query} placeholder={text.searchTable} aria-label={text.searchTable} onChange={(event) => setQuery(event.target.value)} /></label>
      {data ? (
        <>
          <p className={styles.note}>{data.total ? text.rows(formatNumber(data.total, locale)) : text.noRowsHere}</p>
          {data.rows.length ? (
            <div className={styles.rawTable}>
              <table>
                <thead><tr>{data.columns.map((column) => <th key={column.name}>{column.name}</th>)}</tr></thead>
                <tbody>{data.rows.map((row, index) => <tr key={index}>{row.map((value, position) => <td key={position}>{data.columns[position].secret ? <i>{text.hidden}</i> : cell(data.columns[position].name, value)}</td>)}</tr>)}</tbody>
              </table>
              {data.rows.length < data.total ? <button type="button" className={styles.more} onClick={() => read(data.rows.length)}>{text.more}</button> : null}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
