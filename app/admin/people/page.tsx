import AccountsView from "../../components/admin/AccountsView";
import { zoneHere } from "../../lib/request";
import { adminHere } from "../../lib/server/admin/page";
import { accounts } from "../../lib/server/admin/store";

export default async function AccountsPage() {
  const { instead } = await adminHere();
  return instead ?? <AccountsView data={accounts(await zoneHere())} />;
}
