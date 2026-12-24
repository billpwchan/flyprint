import InboxView from "../components/admin/InboxView";
import { dayIn } from "../lib/plan";
import { inbox } from "../lib/server/admin/audit";
import { adminHere } from "../lib/server/admin/here";
import { usage } from "../lib/server/admin/store";

type Props = { searchParams: Promise<{ at?: string }> };

export default async function AdminPage({ searchParams }: Props) {
  const { instead } = await adminHere();
  if (instead) return instead;
  const { at } = await searchParams;
  const data = inbox();
  return <InboxView inbox={data} usage={{ days: usage(), today: dayIn(data.asOf, "UTC") }} chosen={typeof at === "string" ? at : ""} />;
}
