"use client";

import { useState } from "react";
import { adminUi } from "../../lib/copy-admin";
import { call, reload } from "../account/api";
import account from "../account/Account.module.css";
import { useLocale } from "../LocaleProvider";

// Letting a browser in: a link that works once, pressed by the person it was
// made for. Shown in the product's own panel, before there is any admin page.
export default function AccessView({ token, works }: { token?: string; works?: boolean }) {
  const { locale } = useLocale();
  const text = adminUi[locale];
  const [state, setState] = useState<"ready" | "busy" | "done" | "failed">("ready");
  const run = async (body: Record<string, unknown>) => {
    setState("busy");
    const result = await call("/api/admin", { method: "POST", body });
    if (!result.ok) setState("failed"); else if (token) reload("/admin"); else setState("done");
  };
  const gone = token && (!works || state === "failed");
  return (
    <div className={account.page}>
      <h1 className={account.title}>{!token ? text.askTitle : gone ? text.openGone : text.openTitle}</h1>
      <p className={account.lead}>{!token ? text.askLead : gone ? text.openGoneLead : text.openLead}</p>
      <div className={account.form}>
        {token && !gone ? <div className={account.actions}><button type="button" className={account.primary} disabled={state === "busy"} onClick={() => run({ do: "open", token })}>{text.openAction}</button></div> : null}
        {token ? null : state === "done" ? <><p className={account.note}>{text.askPrinted}</p><pre className={account.mono} style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap" }}>docker logs --tail 20 flightlog-app</pre></> : <div className={account.actions}><button type="button" className={account.primary} disabled={state === "busy"} onClick={() => run({ do: "print" })}>{text.askPrint}</button></div>}
        {!token && state === "failed" ? <p className={account.error} role="alert">{text.failed}</p> : null}
      </div>
    </div>
  );
}
