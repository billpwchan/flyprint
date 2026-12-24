import type { Metadata } from "next";
import { redirect } from "next/navigation";
import JoinView from "../../components/account/JoinView";
import { accountUi } from "../../lib/copy-account";
import { pairUi } from "../../lib/copy-pair";
import { requestLocale, siteOrigin, titled } from "../../lib/request";
import { loadSession } from "../../lib/server/archive";
import { broughtTogether, inviterOf, linkBetween } from "../../lib/server/links";

type Props = { params: Promise<{ token: string }> };

// An invite link names only who sent it; its token never reaches the page's other links.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const inviter = inviterOf(decodeURIComponent((await params).token));
  const locale = await requestLocale();
  const title = await titled(inviter ? pairUi[locale].join.title(inviter.name) : accountUi[locale].join.gone);
  const description = pairUi[locale].join.lead, image = `${await siteOrigin()}/api/og`;
  // What the link shows in a chat, before anyone opens it.
  return { title, description, robots: { index: false }, openGraph: { title, description, images: [image] }, twitter: { card: "summary_large_image", title, description, images: [image] } };
}

export default async function JoinPage({ params }: Props) {
  const token = decodeURIComponent((await params).token);
  const { user } = await loadSession();
  const inviter = inviterOf(token);
  const other = !inviter && user ? broughtTogether(token, user.id) : null;
  if (other) redirect(`/with/${encodeURIComponent(other)}`);
  const state = !inviter ? "gone" : user?.id === inviter.id ? "self" : user && linkBetween(user.id, inviter.id) ? "linked" : user ? "ready" : "signed-out";
  return <JoinView token={token} state={state} inviter={inviter} />;
}
