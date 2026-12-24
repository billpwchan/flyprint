"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { accountUi } from "../../lib/copy-account";
import { publicUi } from "../../lib/copy-public";
import { useViewer } from "../ArchiveProvider";
import { useLocale } from "../LocaleProvider";
import common from "./common.module.css";

// A flight, trip or place that is not in the log on screen. Signed out, that
// log is the sample: a link to one's own opens after signing in.
export default function Gone({ children }: { children: string }) {
  const { locale } = useLocale();
  const viewer = useViewer(), here = usePathname() ?? "/";
  return (
    <>
      <h1 className={common.empty}>{children}</h1>
      {viewer ? null : (
        <>
          <p className={common.lead}>{publicUi[locale].lost.yours}</p>
          <Link href={`/login?next=${encodeURIComponent(here)}`} className={common.emptyAction}>{accountUi[locale].menu.signIn}</Link>
        </>
      )}
    </>
  );
}
