import { ui } from "../../lib/copy";
import type { Locale } from "../../lib/i18n";

// "+1" beside an arrival: small to the eye, "next day" to a screen reader.
export default function DayMark({ days = 0, locale }: { days?: number; locale: Locale }) {
  if (!days) return null;
  return <><sup aria-hidden="true">{days > 0 ? `+${days}` : `−${-days}`}</sup><span className="visually-hidden"> {ui[locale].flight.dayAway(days)}</span></>;
}
