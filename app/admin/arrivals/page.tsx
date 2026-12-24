import SourcesView from "../../components/admin/SourcesView";
import { dayIn } from "../../lib/plan";
import { now } from "../../lib/server/db";
import { adminHere } from "../../lib/server/admin/page";
import { referrers } from "../../lib/server/admin/store";

export default async function SourcesPage() {
  const { instead } = await adminHere();
  return instead ?? <SourcesView refs={referrers()} today={dayIn(now(), "UTC")} />;
}
