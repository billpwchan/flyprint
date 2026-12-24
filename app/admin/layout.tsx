import AdminFrame from "../components/admin/AdminFrame";
import { zoneHere } from "../lib/request";
import { adminOf, pageCookies } from "../lib/server/admin/access";
import { findings } from "../lib/server/admin/audit";
import { currentUser } from "../lib/server/auth";

// The frame is drawn only for the admin; anyone else gets what the page
// itself answers, inside the product's own shell.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = adminOf(await currentUser(), await pageCookies());
  if (!admin) return <>{children}</>;
  return <AdminFrame zone={await zoneHere()} count={findings().open.length}>{children}</AdminFrame>;
}
