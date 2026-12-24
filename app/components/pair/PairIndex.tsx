"use client";

import Link from "next/link";
import { useMemo } from "react";
import { formatNumber, ui } from "../../lib/copy";
import { pairUi } from "../../lib/copy-pair";
import { accountUi } from "../../lib/copy-account";
import { toneColor } from "../../lib/palette";
import { useLocale } from "../LocaleProvider";
import { useArchive, useViewer } from "../ArchiveProvider";
import { useScene, type Scene } from "../stage/StageContext";
import { useTitle } from "../common/Lens";
import account from "../account/Account.module.css";
import common from "../common/common.module.css";
import InviteLink from "./InviteLink";
import styles from "./Pair.module.css";

// Where a page for two begins: what it shows, and the link that starts it.
export default function PairIndex() {
  const { locale } = useLocale();
  const text = pairUi[locale].index;
  const viewer = useViewer();
  const { flights, links } = useArchive();
  const own = !!viewer && viewer.trial === null;
  useTitle(text.title);
  useScene(useMemo<Scene>(() => ({ flights, focus: null, camera: { kind: "world" }, cameraKey: "with" }), [flights]));
  return (
    <div className={account.page}>
      <h1 className={account.title}>{text.title}</h1>
      <p className={account.lead}>{text.lead}</p>
      <p className={styles.sample}><Link href="/with/sample" className={account.quiet}>{text.sample}</Link></p>
      {own ? <InviteLink locale={locale} /> : (
        <>
          <p className={styles.note} style={{ marginTop: 26 }}>{text.needAccount}</p>
          <div className={account.actions} style={{ marginTop: 14 }}>
            <Link href="/signup?next=/with" className={account.primary}>{accountUi[locale].menu.signUp}</Link>
            {viewer ? null : <Link href="/login?next=/with" className={account.quiet}>{accountUi[locale].menu.signIn}</Link>}
          </div>
        </>
      )}
      {viewer && links.length ? (
        <section className={styles.people}>
          <h2 className={common.sectionTitle}>{text.people}</h2>
          <ul>
            {links.map((link) => (
              <li key={link.id}>
                <Link href={`/with/${encodeURIComponent(link.id)}`} style={{ "--tone": toneColor(link.tone) } as React.CSSProperties}><i aria-hidden="true" />{ui[locale].pair.title(link.name)}<small>{ui[locale].units.flights(formatNumber(link.together, locale))}</small></Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
