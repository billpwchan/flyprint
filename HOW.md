# How Flyprint works

[简体中文](HOW.zh-CN.md)

The thinking behind [flyprint.org](https://flyprint.org/?ref=gh-how), at the height where it is useful to somebody building something of their own.

- [One flight, two tenses](#one-flight-two-tenses)
- [What is kept](#what-is-kept)
- [Finding one flight among all of them](#finding-one-flight-among-all-of-them)
- [The Earth](#the-earth)
- [The nearer, the more it is yours](#the-nearer-the-more-it-is-yours)
- [Where home was](#where-home-was)
- [Reading what people have](#reading-what-people-have)

## One flight, two tenses

Most flight apps treat a flight ahead as operations and a flight behind as a row in a table. In Flyprint it is one thing, on one page, at one address.

| | Before | On the day | After |
| :-- | :-- | :-- | :-- |
| The path | the one that number flew last | where the aircraft is | the one it really took |
| The light | the sun and moon of your own date | now | of each minute you were in the air |
| The page answers | which side do I sit on, what will I pass | which gate, when do we land, which belt | what was it like |

What was guessed before the flight is replaced once it has landed. A path is only called real when it is.

## What is kept

A flight log is written once and looked at for years, so three kinds of data are kept apart:

| | What | Whose |
| :-- | :-- | :-- |
| **Record** | what a person wrote down about their flights | theirs alone; nothing from outside ever overwrites it |
| **Facts** | how one flight went: wheels up, wheels down, aircraft, gate, path, and who said so | nobody's; one copy however many people were on board, with no passenger in it |
| **Reference** | airports, airlines, when a flight number usually goes | everybody's; ships with the app |

Facts are kept only for flights somebody has logged. The rest of the world's flights stay where they are, and are looked up when needed.

```mermaid
flowchart LR
    you["A flight number<br/>and a day"] --> log[(Record)]
    log --> facts{Known already?}
    facts -- yes --> page["The flight's page"]
    facts -- no --> sky["Open archive of the sky<br/>free, whole world"]
    sky -- heard at both ends --> store[(Facts)]
    sky -- not heard --> paid["Commercial flight data"]
    paid --> store
    boards["Airports' own boards<br/>gate and belt, on the day"] --> store
    store --> page
```

## Finding one flight among all of them

Volunteers with receivers hear most of what flies, and [adsb.lol](https://adsb.lol) publishes all of it: one to four gigabytes a day, too much to keep and too much to search. Asking airports one by one doesn't work either, because the next reader flies somewhere else.

So each day is read through once and turned into a table of contents of about two megabytes. Finding a flight then takes three small reads: the head of its day, the block of its airport, and the few kilobytes in the archive where its aircraft's day lies. What that costs does not depend on how many flights there are in the world, or where this one went.

How much is heard depends on where. Of the take-offs and landings heard in each region on 23 December 2026, this share was heard at the other end too:

| Europe | US, Canada | Australia, NZ | Japan, Korea | HK, Macau, Taiwan | Latin America | India, Gulf | South-East Asia | Africa | Mainland China |
| :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| 85% | 84% | 75% | 68% | 63% | 54% | 45% | 43% | 38% | 17% |

Set beside a commercial source, half of the times agree within 0.4 minutes and nine in ten within one minute.

The table of contents is open. It is made in this repository every morning: **[sky/](sky/README.md)**.

## The Earth

It is under everything, so it has to look like a photograph at every distance. No single source does.

| Seen from | Comes from |
| :-- | :-- |
| afar, by day | [Sentinel-2 cloudless](https://s2maps.eu) by EOX |
| close by | [ESA WorldCover](https://esa-worldcover.org)'s Sentinel-2 composite, 10 m |
| night | NASA Black Marble |
| that day's clouds | NASA GIBS, the satellite pass nearest to the minute |
| mountains | open Terrain Tiles |

- **Two photographs have to look like one.** Every ten kilometres of near ground takes the average colour of the same place seen from afar, and keeps its own detail. Before that, deserts changed colour on the way down.
- **Light is computed, never painted.** The sun and the moon stand where they stood that minute, and a summit is lit before its valley.
- **Colour means light.** A route is drawn in the colours of the sky it flew through: white by day, gold and rose at either end of it, blue at night.

## The nearer, the more it is yours

One gesture runs through the whole product: coming down.

1. **From space,** it is night: the lights of the cities, and over them only your routes. Every flight is a thread of its own: they leave the airport as one, open out on the way, and close again at the other end.
2. **Closer,** the beam opens into out and back, then into single flights.
3. **Over a city,** the arcs give way to the approaches and departures you really flew, and the runways you used, with how often.
4. **Down with one flight,** you follow close behind the aircraft, over that day's clouds.

## Where home was

Trips can't be read off a list of flights without knowing where the person lived, and people forget to say. So home is worked out first.

A Viterbi pass goes over every night of the log. A night away from home costs 1 and moving house costs 75, so the cheapest story makes a place home only after about five months. A summer with the family stays a trip; half a year abroad does not. A trip opens when you leave home and closes when you land within 160 km of it. Moves, stopovers and trips with many cities come out right without a setting.

The code of the version that was open is in [`trips.ts`](https://github.com/billpwchan/flyprint/blob/v1.5.1/app/lib/trips.ts), with [its cases](https://github.com/billpwchan/flyprint/blob/v1.5.1/tests/trips.test.mjs).

## Reading what people have

Old flights live in screenshots, e-tickets, spreadsheets, calendars, boarding passes and other apps.

- **Rules first, a model last.** Whatever has a structure is parsed on the server. Only pictures, and text no rule can read, go to Claude, which answers against a schema.
- **Ask, don't guess.** A missing day, or a city with several airports, becomes a question, and its answer can be changed later.
- **Nothing is dropped in silence.** A line nobody could read is shown as one.
- **Nothing is saved unseen.** Every import is a draft first, drawn on the globe, and can be undone afterwards.
- **The same booking twice is one flight.** A new seat updates it, a rebooking replaces it.
