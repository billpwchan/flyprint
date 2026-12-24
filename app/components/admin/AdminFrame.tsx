"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { adminUi, ago, type AdminCopy } from "../../lib/copy-admin";
import { formatDay, formatDayRange } from "../../lib/copy";
import { localeOptions, type Locale } from "../../lib/i18n";
import { dayIn } from "../../lib/plan";
import { call } from "../account/api";
import BrandMark from "../BrandMark";
import { useLocale } from "../LocaleProvider";
import styles from "./Admin.module.css";

// The admin pages have a window of their own: no globe, the whole width for
// what is stored, one bar of sections above it.

type Said = { text: string; log?: string; wrong?: boolean };
type Desk = {
  zone: string;
  text: AdminCopy;
  locale: Locale;
  // Does something, says so with a way back, and reads the page again.
  act: (input: Record<string, unknown>, done: string) => Promise<boolean>;
  say: (said: Said) => void;
  changed: (said: Said) => void;
  busy: boolean;
  // Moves on with every change, for lists a page fetched itself.
  version: number;
};
const DeskContext = createContext<Desk | null>(null);
export function useDesk() {
  const desk = useContext(DeskContext);
  if (!desk) throw new Error("useDesk must be used within AdminFrame");
  return desk;
}

const SECTIONS = [
  { href: "/admin", key: "inbox" }, { href: "/admin/people", key: "people" }, { href: "/admin/flights", key: "flights" }, { href: "/admin/imports", key: "imports" },
  { href: "/admin/arrivals", key: "sources" }, { href: "/admin/storage", key: "storage" }, { href: "/admin/log", key: "log" },
] as const;

export default function AdminFrame({ zone, count, children }: { zone: string | null; count: number; children: React.ReactNode }) {
  const { locale, setLocale } = useLocale();
  const text = adminUi[locale];
  const pathname = usePathname() ?? "/admin";
  const router = useRouter();
  const [said, setSaid] = useState<(Said & { id: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const say = useCallback((next: Said) => setSaid({ ...next, id: Date.now() }), []);
  const changed = useCallback((next: Said) => { say(next); setVersion((value) => value + 1); router.refresh(); }, [say, router]);
  const act = useCallback(async (input: Record<string, unknown>, done: string) => {
    setBusy(true);
    const result = await call("/api/admin", { method: "POST", body: input });
    setBusy(false);
    if (result.ok) changed({ text: done, log: result.log || undefined });
    else say({ text: result.error === "moved" ? text.moved : text.failed, wrong: true });
    return result.ok;
  }, [changed, say, text]);
  // Long enough to read and to take back; pointing at it holds it.
  const held = useRef(false);
  useEffect(() => {
    if (!said) return;
    const timer = setInterval(() => { if (!held.current && Date.now() - said.id > (said.log ? 12_000 : 5000)) setSaid(null); }, 500);
    return () => clearInterval(timer);
  }, [said]);
  useEffect(() => { document.title = text.title; }, [text, pathname]);
  // The section in view, on a phone where the row of them scrolls.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = nav.current, current = row?.querySelector<HTMLElement>("[aria-current]");
    if (row && current) row.scrollLeft = current.offsetLeft - (row.clientWidth - current.offsetWidth) / 2;
  }, [pathname]);

  const desk = useMemo<Desk>(() => ({ zone: zone ?? "UTC", text, locale, act, say, changed, busy, version }), [zone, text, locale, act, say, changed, busy, version]);
  return (
    <DeskContext.Provider value={desk}>
      <div className={styles.desk}>
        <header className={styles.bar}>
          <Link href="/" className={styles.brand} title={text.toMap} aria-label={text.toMap}><BrandMark size={20} /><span>{text.title}</span></Link>
          <nav ref={nav} className={styles.sections} aria-label={text.title}>
            {SECTIONS.map(({ href, key }) => (
              <Link key={key} href={href} aria-current={(href === "/admin" ? pathname === href : pathname.startsWith(href)) ? "page" : undefined}>
                {text[key]}{key === "inbox" && count ? <sup>{count}</sup> : null}
              </Link>
            ))}
          </nav>
          <div className={styles.languages} role="group" aria-label={text.language}>
            {localeOptions.map((option) => <button key={option.value} type="button" lang={option.value} aria-pressed={locale === option.value} title={option.label} onClick={() => setLocale(option.value)}>{option.short}</button>)}
          </div>
        </header>
        <main className={styles.main}>{children}</main>
        <div className={styles.said} role="status" aria-live="polite">
          {said ? (
            <p key={said.id} data-wrong={said.wrong ? "true" : undefined} onPointerEnter={() => { held.current = true; }} onPointerLeave={() => { held.current = false; }}>
              <span>{said.text}</span>
              {said.log ? <button type="button" disabled={busy} onClick={() => act({ do: "undo", id: said.log }, text.undone)}>{text.undo}</button> : null}
              <button type="button" className={styles.dismiss} aria-label={text.close} onClick={() => setSaid(null)}><X aria-hidden="true" /></button>
            </p>
          ) : null}
        </div>
      </div>
    </DeskContext.Provider>
  );
}

// Times on these pages are the reader's own, in the zone the server was told,
// so the first render and the browser's agree.
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockIn(at: number, zone: string) {
  let format = clocks.get(zone);
  if (!format) { format = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); clocks.set(zone, format); }
  return format.format(at);
}
export function useWhen() {
  const { zone, locale } = useDesk();
  const { currentYear } = useLocale();
  return useMemo(() => {
    const dayOf = (at: number) => dayIn(at, zone);
    const day = (at: number | string) => { const date = typeof at === "string" ? at : dayOf(at); return date.startsWith(String(currentYear)) ? formatDayRange(date, date, locale) : formatDay(date, locale); };
    return { dayOf, day, clock: (at: number) => clockIn(at, zone), moment: (at: number) => `${day(at)} ${clockIn(at, zone)}`, ago: (at: number | null, asOf: number) => ago(at, asOf, locale) };
  }, [zone, locale, currentYear]);
}
