import LogView from "../../components/admin/LogView";
import { owners } from "../../lib/server/admin/audit";
import { adminHere } from "../../lib/server/admin/page";
import { log } from "../../lib/server/admin/store";

export default async function LogPage() {
  const { instead } = await adminHere();
  return instead ?? <LogView entries={log()} owners={owners()} />;
}
