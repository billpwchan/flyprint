import type { Metadata } from "next";
import { redirect } from "next/navigation";
import AuthView from "../components/account/AuthView";
import { accountUi } from "../lib/copy-account";
import { requestLocale, titled } from "../lib/request";
import { loadSession } from "../lib/server/archive";
import { safeNext } from "../lib/next";
import { mailConfigured } from "../lib/server/mail";

type Props = { searchParams: Promise<{ next?: string; closed?: string }> };

export async function generateMetadata(): Promise<Metadata> {
  return { title: await titled(accountUi[await requestLocale()].auth.signInTitle) };
}

export default async function LoginPage({ searchParams }: Props) {
  const asked = await searchParams, next = safeNext(asked.next);
  const { user } = await loadSession();
  if (user && !user.guest) redirect(next);
  return <AuthView mode="signin" next={next} canReset={mailConfigured()} closed={!user && asked.closed !== undefined} />;
}
