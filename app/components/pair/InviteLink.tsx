"use client";

import { useState } from "react";
import { Link2, Share } from "lucide-react";
import { accountUi, errorText } from "../../lib/copy-account";
import { pairUi } from "../../lib/copy-pair";
import type { Locale } from "../../lib/i18n";
import { useViewer } from "../ArchiveProvider";
import { call } from "../account/api";
import account from "../account/Account.module.css";
import styles from "./Pair.module.css";

// A link to send to someone: what they will see, then one button. What is
// offered belongs to the link, so changing it asks for a new one.
export default function InviteLink({ locale }: { locale: Locale }) {
  const text = pairUi[locale].index;
  const [all, setAll] = useState(true);
  const [link, setLink] = useState<{ state: "idle" | "making" | "copied" | "shown"; url: string }>({ state: "idle", url: "" });
  const [error, setError] = useState<string | null>(null);
  const viewer = useViewer();
  // A phone hands the link to its own share sheet, straight into a chat.
  const send = link.url && typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches
    ? () => { void navigator.share({ url: link.url, title: viewer ? pairUi[locale].join.title(viewer.name) : text.title }).catch(() => {}); } : null;
  const make = async () => {
    setLink({ state: "making", url: "" });
    setError(null);
    const result = await call<{ token: string }>("/api/links", { body: { action: "token", shares: all ? "all" : "together" } });
    if (!result.ok) { setLink({ state: "idle", url: "" }); setError(result.error); return; }
    const url = `${window.location.origin}/join/${result.data.token}`;
    const copied = await navigator.clipboard?.writeText(url).then(() => true, () => false);
    setLink({ state: copied ? "copied" : "shown", url });
  };
  return (
    <div className={styles.invite}>
      <label className={styles.toggle}>
        <input type="checkbox" role="switch" checked={all} disabled={link.state === "making"} onChange={(event) => { setAll(event.target.checked); setLink({ state: "idle", url: "" }); }} />
        <span className={styles.track} aria-hidden="true" />
        <span>{text.share}</span>
      </label>
      <p className={styles.note}>{all ? text.shareOn : text.shareOff}</p>
      <div className={account.actions}>
        {send ? <button type="button" className={account.primary} onClick={send}><Share aria-hidden="true" />{text.send}</button> : null}
        <button type="button" className={link.url ? account.quiet : account.primary} onClick={make} disabled={link.state === "making"}><Link2 aria-hidden="true" />{link.state === "making" ? text.making : link.url ? text.again : text.make}</button>
      </div>
      <div role="status">
        {link.url ? <p className={account.ok}>{link.state === "copied" ? text.copied : text.shown}</p> : null}
        {link.url ? <input className={`${account.input} ${account.mono}`} value={link.url} readOnly aria-label={text.make} onFocus={(event) => event.currentTarget.select()} /> : null}
      </div>
      {error ? <p className={account.error}>{errorText(accountUi[locale], error)}</p> : null}
    </div>
  );
}
