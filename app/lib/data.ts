import carrierMarks from "./carrier-marks.json";
import type { LngLat } from "./geo";
import type { Trip } from "./trips";
import type { Story } from "./between";

// One person's archive: every flight on their pages is one they logged.
// tone indexes palette.tones; label is the short mark they go by.
export type Person = { id: string; name: string; label: string; tone: number };
// What one side of a link lets the other see: the flights both logged, or
// every route as well.
export type Sharing = "together" | "all";
// Someone the reader linked with: how many flights both logged and what each
// side shares. Their tone is already moved off the reader's own.
// daysLeft: how long a link to someone still on a trial has, unless they sign up.
export type Link = Person & { together: number; mine: Sharing; theirs: Sharing; daysLeft?: number };
// Where a flight sits on a page about two people.
export type Side = "me" | "both" | "them";
export type Aircraft = { model:string; icao:string; registration?:string; source:"operated"|"scheduled"|"typical"; body:"widebody"|"narrowbody" };
export type FlightOperation = { airline:string; flight:string; source:"operated"|"scheduled" };
export type TimeSource = "recorded" | "historical_schedule" | "estimated";
// `airline` is the carrier's IATA code (or ICAO when it has none). Times are
// local "HH:MM", empty when the source did not say; duration is then estimated.
// `note`: a line of the owner's own, only ever on their own pages.
// `nth`: its place in the order flown (order.ts), worked out on the server.
// `with`: the links who logged the same flight. `side`: set only on a page about two people.
// `homes`: where they lived before and after it, when they said so themselves.
// `departAt`: the take-off instant (ms since the epoch), when the departure time is known.
// `arriveAt`: the landing instant, set only on flights still ahead or landed in
// the last few days; a flight without it landed long ago.
export type Flight = { id: string; date: string; year: number; airline: string; flight: string; origin: string; destination: string; depart: string; arrive: string; arrivalDayOffset: number; durationMinutes: number; timeSource: TimeSource; km: number; departAt?: number; arriveAt?: number; aircraft?:Aircraft; operation?:FlightOperation; seat?: string; cabin?: string; note?: string; with?: string[]; side?: Side; homes?: [before: string, after: string]; clash?: { kind: ClashKind; id: string }; flown?: Flown; nth?: number };
// flown: on the owner's own pages, how it really went (server/flown.ts): the clock at take-off and
// landing, the days those are after the flight's date, and the minutes after the plan (before it, negative).
export type Flown = { off?: string; offDay?: number; late?: number; on?: string; onDay?: number; lateIn?: number };
// The path it took: [seconds since the first point, longitude, latitude, height in metres, km/h].
export type Track = { points: [number, number, number, number, number][]; km: number; high: number; fast: number };
// clash: on the owner's own pages, another of their flights that cannot be right beside this one: one
// route twice in a day, one flight on two days running, two at once, or no time to get there.
export type ClashKind = "repeat" | "again" | "overlap" | "unreachable";

// Names in the three interface languages: Simplified, Traditional, English.
export type Names = [hans: string, hant: string, en: string];
export type Place = { city: Names; name: Names; country: string; coordinates: LngLat };

// Everything one reader's pages draw from: their own flights, the people they
// linked with, and names and positions for every code those flights use.
export type Atlas = { places: Record<string, Place>; carriers: Record<string, Names>; countries: Record<string, Names> };
// `asOf`: the instant the server read it, so the first render on both sides
// agrees on which flights are still ahead.
// homes: where they said they lived, on their own pages only.
// portrait: on a public page, its trips and cities, worked out on the server
// so that nothing it is sent says where the owner lives.
export type StatedHome = { code: string; from: string };
export type Portrait = { trips: (Pick<Trip, "id" | "origin" | "stays" | "destination" | "gaps" | "start" | "end" | "nights" | "km" | "minutes" | "year"> & { flights: string[] })[] };
export type Archive = Atlas & { owner: Person; links: Link[]; flights: Flight[]; asOf: number; homes?: StatedHome[]; portrait?: Portrait };

// invites: link invitations waiting for this reader's answer.
// answered: the linked people who took up this reader's invitations, newest first, until the reader has been to see.
// draft: an import read but not saved yet, and how many flights it holds.
// trial: days left before an unkept trial account is deleted; null for an account.
// admin: set only where the admin pages open: how many things wait there.
// acting: the admin has this person's archive open as if it were their own.
export type Viewer = { id: string; name: string; email: string; label: string; invites: number; answered: string[]; draft: { id: string; count: number } | null; trial: number | null; admin?: number; acting?: boolean };

// The page two linked people share: the flights both logged, and each one's
// own routes when both chose to share them.
// story: when both share every route, what the two records say about where they
// were: worked out on the server, and null until both agree.
export type Pair = { other: Link; flights: Flight[]; overlay: boolean; atlas: Atlas; demo: boolean; story: Story | null };

// Ties in a ranking break by code point: localeCompare collates Chinese
// differently on the server and in the browser, and the first render must match.
export const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Airlines with a mark in public/airlines (scripts/build-airlines.mjs).
export const carrierAssets = new Set<string>(carrierMarks);
