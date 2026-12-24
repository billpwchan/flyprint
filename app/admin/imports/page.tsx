import ImportsView from "../../components/admin/ImportsView";
import { owners, runs } from "../../lib/server/admin/audit";
import { adminHere } from "../../lib/server/admin/here";

type Props = { searchParams: Promise<Record<"who" | "state" | "at", string | undefined>> };

export default async function ImportsPage({ searchParams }: Props) {
  const { instead } = await adminHere();
  if (instead) return instead;
  const params = await searchParams;
  const word = (value: unknown) => typeof value === "string" ? value.slice(0, 120) : "";
  return <ImportsView runs={runs()} owners={owners()} asked={{ who: word(params.who), state: word(params.state), at: word(params.at) }} />;
}
