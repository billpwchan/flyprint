import { notFound } from "next/navigation";
import AccessView from "../../../components/admin/AccessView";
import { currentUser, type User } from "../auth";
import { adminOf, isAdminAccount, pageCookies } from "./access";

// Every admin page asks this first: the admin, or what to show instead. The
// layout cannot answer for its pages, because a page can be asked for alone.
export async function adminHere(): Promise<{ admin: User; instead: null } | { admin: null; instead: React.ReactNode }> {
  const user = await currentUser(), cookie = await pageCookies();
  const admin = adminOf(user, cookie);
  if (admin) return { admin, instead: null };
  if (!isAdminAccount(user)) notFound();
  return { admin: null, instead: <AccessView /> };
}
