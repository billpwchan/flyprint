import { cityOf, metroOf } from "./places";
import { ui } from "./copy";
import type { Locale } from "./i18n";
import type { Trip } from "./trips";

// A trip is named after where it went, as the app names it; the other stops
// are said under it. A move is named by the new home; a flight home with no
// flight out before it, by its two ends.
export function tripTitle(trip: Trip, locale: Locale) {
  if (trip.kind === "return") return ui[locale].trips.oneWay(cityOf(trip.origin, locale), cityOf(trip.flights.at(-1)!.destination, locale));
  if (trip.kind === "move") {
    const city = cityOf(trip.homeAfter, locale);
    return locale === "en" ? `Moved to ${city}` : `${ui[locale].units.moved}${city}`;
  }
  return cityOf(trip.destination, locale);
}

// Back where it began, wherever that was: a week flown from the next city along is a week away, not one way.
export const cameBack = (trip: Trip) => trip.kind === "round" || (trip.kind === "oneway" && trip.flights.length > 1 && metroOf(trip.flights.at(-1)!.destination) === metroOf(trip.origin));

// Every city a trip touched, in order: "上海 → 重庆 → 天津".
export function tripPath(trip: Trip, locale: Locale) {
  const codes: string[] = [];
  for (const flight of trip.flights) for (const code of [flight.origin, flight.destination]) if (!codes.length || metroOf(codes.at(-1)!) !== metroOf(code)) codes.push(code);
  return codes.map((code) => cityOf(code, locale)).join(" → ");
}

// The other places a trip stayed, after the one it is named for: "还去了纽约、旧金山".
// One that did not end where it began has no such round to name, so it says its path.
export function tripVia(trip: Trip, locale: Locale) {
  if (trip.kind === "move" || trip.kind === "return") return "";
  const closed = metroOf(trip.flights.at(-1)!.destination) === metroOf(trip.origin);
  if (!closed) return trip.flights.length > 1 ? tripPath(trip, locale) : "";
  const stays = trip.stays.filter((code) => code !== trip.destination && metroOf(code) !== metroOf(trip.origin)).map((code) => cityOf(code, locale));
  if (!stays.length) return "";
  return locale === "en" ? `also ${stays.join(", ")}` : `${locale === "zh-Hant" ? "還去了" : "还去了"}${stays.join("、")}`;
}

// How long it was: nights away, or what it was instead of a round trip.
export const tripLength = (trip: Trip, locale: Locale) => cameBack(trip) ? ui[locale].units.nights(trip.nights) : trip.kind === "move" ? ui[locale].units.moved : ui[locale].units.oneWay;

// The one line of what a trip was, the same in a list, on its page and on its card.
// A title that already says "moved" or names both ends is not said again.
export function tripFacts(trip: Trip, locale: Locale, via = tripVia(trip, locale)) {
  const legs = trip.flights.length > 1 ? ui[locale].units.legs(trip.flights.length) : "";
  const facts = trip.kind === "move" ? [legs, via || tripPath(trip, locale)] : [tripLength(trip, locale), legs, via];
  return facts.filter(Boolean).join(" · ");
}
