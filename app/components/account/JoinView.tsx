"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { accountUi, errorText } from "../../lib/copy-account";
import { formatNumber, ui } from "../../lib/copy";
import { pairUi } from "../../lib/copy-pair";
import type { Sharing } from "../../lib/data";
import { useLocale } from "../LocaleProvider";
import { useArchive, useViewer } from "../ArchiveProvider";
import { useScene, type Scene } from "../stage/StageContext";
import { useTitle } from "../common/Lens";
import { call } from "./api";
import styles from "./Account.module.css";

type State = "gone" | "self" | "linked" | "ready" | "signed-out";

// Someone opened an invite link: who sent it, what comes of it, and one way
// forward. Whoever has no flights here yet puts them in first, without an
// account; then they choose what the sender may see, and the page opens.
export default function JoinView({ token, state, inviter }: { token: string; state: State; inviter: { id: string; name: string; shares: Sharing } | null }) {
  const { locale } = useLocale();
  const text = accountUi[locale], words = pairUi[locale].join;
  const router = useRouter();
  const viewer = useViewer();
  const { flights, all } = useArchive();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  // A trial has no name until it gives one.
  const unnamed = !!viewer && viewer.trial !== null && !viewer.name;
  const here = `/join/${encodeURIComponent(token)}`;
  useTitle(inviter && state !== "gone" ? words.title(inviter.name) : text.join.gone);
  useScene(useMemo<Scene>(() => ({ flights, focus: null, camera: { kind: "world" }, cameraKey: "join" }), [flights]));

  const accept = async (shares: Sharing) => {
    if (unnamed && !name.trim()) { setError("called"); return; }
    setBusy(true);
    setError(null);
    const result = await call<{ with: string }>("/api/links", { body: { action: "join", token, shares, name } });
    if (!result.ok) { setBusy(false); setError(result.error); return; }
    router.push(`/with/${encodeURIComponent(result.data.with)}`);
    router.refresh();
  };

  if (!inviter || state === "gone") {
    return (
      <div className={styles.page}>
        <h1 className={styles.title}>{text.join.gone}</h1>
        <p className={styles.lead}>{text.join.goneLead}</p>
        <div className={styles.actions}><Link href="/" className={styles.quiet}>{text.join.home}</Link></div>
      </div>
    );
  }
  if (state === "self") {
    return (
      <div className={styles.page}>
        <h1 className={styles.title}>{text.join.self}</h1>
        <p className={styles.lead}>{text.join.selfLead}</p>
        <div className={styles.actions}><Link href="/settings#links" className={styles.quiet}>{text.menu.settings}</Link></div>
      </div>
    );
  }
  const put = <Link href={`/import?join=${encodeURIComponent(token)}`} className={styles.primary}>{words.put}</Link>;
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>{words.title(inviter.name)}</h1>
      {state === "linked" ? (
        <div className={styles.actions} style={{ marginTop: 28 }}><Link href={`/with/${encodeURIComponent(inviter.id)}`} className={styles.primary}>{ui[locale].pair.title(inviter.name)}</Link></div>
      ) : state === "ready" && all.length ? (
        <>
          <p className={styles.lead}>{words.ready(inviter.name, formatNumber(all.length, locale))}</p>
          {unnamed ? (
            <label className={styles.field} style={{ marginTop: 24 }}>
              <span>{words.call(inviter.name)}</span>
              <input className={styles.input} value={name} maxLength={40} autoComplete="nickname" onChange={(event) => { setName(event.target.value); if (error === "called") setError(null); }} />
            </label>
          ) : null}
          <p className={styles.note} style={{ marginTop: 20 }}>{inviter.shares === "all" ? words.terms(inviter.name) : text.join.lead}</p>
          <div className={styles.actions} style={{ marginTop: 24 }}>
            {inviter.shares === "all" ? <button type="button" className={styles.primary} onClick={() => accept("all")} disabled={busy}>{busy ? text.join.working : words.all}</button> : null}
            <button type="button" className={inviter.shares === "all" ? styles.quiet : styles.primary} onClick={() => accept("together")} disabled={busy}>{inviter.shares === "all" ? words.together : busy ? text.join.working : text.join.accept}</button>
          </div>
        </>
      ) : (
        <>
          <p className={styles.lead}>{words.lead}</p>
          <div className={styles.actions} style={{ marginTop: 28 }}>
            {put}
            <Link href={`/with/sample?join=${encodeURIComponent(token)}`} className={styles.quiet}>{pairUi[locale].index.sample}</Link>
            {state === "signed-out" ? <Link href={`/login?next=${encodeURIComponent(here)}`} className={styles.quiet}>{text.menu.signIn}</Link> : null}
          </div>
        </>
      )}
      {error ? <p className={styles.error} role="alert">{error === "called" ? words.name : errorText(text, error)}</p> : null}
    </div>
  );
}
