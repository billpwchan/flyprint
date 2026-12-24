"use client";

import { useEffect } from "react";
import { publicUi } from "./lib/copy-public";
import { reopen } from "./lib/fresh";
import { useLocale } from "./components/LocaleProvider";
import common from "./components/common/common.module.css";

// A page that could not be shown. The rest of the site is still there around it.
export default function PageError({ error }: { error: Error }) {
  const { locale } = useLocale();
  const words = publicUi[locale].broken;
  useEffect(() => { reopen(error); }, [error]);
  return (
    <div className={common.detail} style={{ paddingTop: 34 }}>
      <h1 className={common.headline}>{words.title}</h1>
      <p className={common.lead}>{words.lead}</p>
      <button type="button" className={common.emptyAction} onClick={() => window.location.reload()}>{words.again}</button>
    </div>
  );
}
