import { notFound } from "next/navigation";
import PersonView from "../../../components/admin/PersonView";
import { zoneHere } from "../../../lib/request";
import { adminHere } from "../../../lib/server/admin/here";
import { profile } from "../../../lib/server/admin/store";
import { now } from "../../../lib/server/db";

type Props = { params: Promise<{ id: string }> };

export default async function PersonPage({ params }: Props) {
  const { admin, instead } = await adminHere();
  if (!admin) return instead;
  const { id } = await params;
  const person = profile(id, await zoneHere());
  if (!person) notFound();
  return <PersonView key={id} profile={person} self={id === admin.id} asOf={now()} />;
}
