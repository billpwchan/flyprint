"use client";

import "./app.css";
import { useEffect, useSyncExternalStore } from "react";
import { publicUi } from "./lib/copy-public";
import { reopen } from "./lib/fresh";
import type { Locale } from "./lib/i18n";
import common from "./components/common/common.module.css";

const never = () => () => {};
// The page's own language is gone with it: the cookie remembers the choice, the browser the rest.
function spoken(): Locale {
  const said = document.cookie.match(/(?:^|; )flight-atlas-locale=([\w-]+)/)?.[1] ?? navigator.language;
  return /^zh-(hant|tw|hk|mo)/i.test(said) ? "zh-Hant" : /^zh/i.test(said) ? "zh-Hans" : "en";
}

// When not even the frame of the site could be shown.
export default function SiteError({ error }: { error: Error }) {
  const locale = useSyncExternalStore(never, spoken, () => "en" as Locale);
  const words = publicUi[locale].broken;
  useEffect(() => { reopen(error); }, [error]);
  return (
    <html lang={locale}>
      <body>
        <main className={common.detail} style={{ maxWidth: 460, margin: "0 auto", paddingTop: "30vh" }}>
          <h1 className={common.headline}>{words.title}</h1>
          <p className={common.lead}>{words.lead}</p>
          <button type="button" className={common.emptyAction} onClick={() => window.location.reload()}>{words.again}</button>
        </main>
      </body>
    </html>
  );
}
