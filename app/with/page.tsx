import type { Metadata } from "next";
import PairIndex from "../components/pair/PairIndex";
import { pairUi } from "../lib/copy-pair";
import { requestLocale, titled } from "../lib/request";

export async function generateMetadata(): Promise<Metadata> {
  const text = pairUi[await requestLocale()].index;
  return { title: await titled(text.title), description: text.lead };
}

export default function WithIndexPage() {
  return <PairIndex />;
}
