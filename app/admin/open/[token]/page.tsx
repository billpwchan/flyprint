import { notFound, redirect } from "next/navigation";
import AccessView from "../../../components/admin/AccessView";
import { adminAccount, adminOf, isAdminAccount, linkWorks, pageCookies } from "../../../lib/server/admin/access";
import { currentUser } from "../../../lib/server/auth";

type Props = { params: Promise<{ token: string }> };

// Opening the link changes nothing by itself: previews and prefetches open
// links too. The button on the page does.
export default async function OpenPage({ params }: Props) {
  const { token } = await params, user = await currentUser();
  if (!adminAccount()) notFound();
  if (!user || user.guest) redirect(`/login?next=${encodeURIComponent(`/admin/open/${token}`)}`);
  if (!isAdminAccount(user)) notFound();
  if (adminOf(user, await pageCookies())) redirect("/admin");
  return <AccessView token={token} works={linkWorks(token, user.id)} />;
}
