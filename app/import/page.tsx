import type { Metadata } from "next";
import ImportView from "../components/account/ImportView";
import { accountUi } from "../lib/copy-account";
import { requestLocale, titled } from "../lib/request";
import { loadSession } from "../lib/server/archive";
import { importsOf } from "../lib/server/imports";
import { inviterOf } from "../lib/server/links";

type Props = { searchParams: Promise<{ id?: string; add?: string; join?: string }> };

export async function generateMetadata(): Promise<Metadata> {
  return { title: await titled(accountUi[await requestLocale()].import.title) };
}

// Open to visitors: their first upload starts a trial account.
export default async function ImportPage({ searchParams }: Props) {
  const { id, add, join } = await searchParams;
  // Someone on their way to a page for two puts their flights in first.
  const inviter = typeof join === "string" ? inviterOf(join) : null;
  const { viewer } = await loadSession();
  const waiting = viewer ? importsOf(viewer.id).filter((item) => item.status === "reading" || item.left || (item.kept && !item.found && ["ready", "failed"].includes(item.status))).slice(0, 5) : [];
  return <ImportView waiting={waiting} initialId={id && /^[a-z0-9_]{4,40}$/i.test(id) ? id : null} byHand={add !== undefined} join={inviter ? { token: join!, name: inviter.name } : null} />;
}
