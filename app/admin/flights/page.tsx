import FlightsView from "../../components/admin/FlightsView";
import { STATES, type State } from "../../lib/admin";
import { findings, owners } from "../../lib/server/admin/audit";
import { adminHere } from "../../lib/server/admin/page";
import { sheet, stateCounts } from "../../lib/server/admin/store";

type Props = { searchParams: Promise<Record<"who" | "state" | "q" | "at", string | undefined>> };

export default async function FlightsPage({ searchParams }: Props) {
  const { instead } = await adminHere();
  if (instead) return instead;
  const params = await searchParams;
  const word = (value: unknown) => typeof value === "string" ? value.slice(0, 120) : "";
  const asked = { who: word(params.who), state: (STATES.includes(params.state as State) ? params.state : "") as State | "", q: word(params.q), at: word(params.at) };
  const wrong = findings().open.flatMap((finding) => "flights" in finding ? finding.flights.map((flight) => ({ id: `${flight.owner}/${flight.id}`, key: finding.key })) : []);
  return <FlightsView first={sheet({ owner: asked.who, query: asked.q, state: asked.state || "all", at: asked.at })} counts={stateCounts()} owners={owners()} asked={asked} wrong={wrong} />;
}
