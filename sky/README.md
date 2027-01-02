# The sky, by day

[简体中文](README.zh-CN.md)

Which airline flights flew on any day since 17 February 2023, and from 2019 to 2021: when the wheels of each left the ground and met it again, which aircraft it was, and the way it took. For the whole world, as far as [adsb.lol](https://adsb.lol)'s volunteers could hear it. Yesterday is added every morning.

![One day of the world's airline flights](../docs/assets/sky-day.webp)

## Look a flight up

Python 3.9 or later is all it takes.

```bash
git clone --depth 1 https://github.com/billpwchan/flyprint && cd flyprint/sky

python3 find.py LH454 2026-12-24                       # one flight; the date is the airport's own
python3 find.py LH454 2026-12-24 --path lh454.geojson  # and the way it took; .kml and .csv too
python3 find.py FRA-SFO 2026-12-24                     # every flight between two airports
```

Drop the GeoJSON on [geojson.io](https://geojson.io), or open the KML in Google Earth. When a flight number finds nothing, ask for its route: many European airlines fly under letters, so BA117 may be in the air as `SHT4K`.

## How it works

adsb.lol publishes every aircraft its receivers heard, one to four gigabytes a day. [`day.py`](day.py) reads a day through once and keeps its table of contents, a file of about two megabytes:

```
https://github.com/billpwchan/flyprint/releases/download/sky/2026/2026-12-24.sky
```

The table says which flights left and reached each airport and when, and where in the archive each aircraft's day lies. So the path of any flight is a range request of a few kilobytes away, and nobody has to download the day.

| Bytes | |
| --- | --- |
| 0–3 | length of the head, big-endian |
| head | gzipped JSON: `{ day, parts: [[url, size], …], airports: { "HKG": [at, long], … } }` |
| the rest | one gzipped JSON block an airport, at `at` bytes after the head, `long` bytes long |

A block is a list of flights: `[callsign, hex, registration, type, from, off, to, on, place, size]`. `off` and `on` are seconds after midnight UTC, `null` where nobody heard. A flight is under the airport it left or, where that was not heard, under the one it reached. `place` and `size` say where the aircraft's trace lies among `parts` laid end to end; it is a gzipped [readsb trace](https://github.com/wiedehopf/readsb/blob/dev/README-json.md).

To make a day yourself: `python3 day.py 2026-12-24 heard` writes `heard/sky/2026/2026-12-24.sky`.

### 2019 to 2021

adsb.lol's archive begins in February 2023. The days of 2019, 2020 and 2021 are made by [`month.py`](month.py) from the [flight list of the OpenSky Network](https://doi.org/10.5281/zenodo.5815448). The files look the same, with three differences: there are no paths (`parts` is empty and `size` is 0), no registrations, and `hex` is a made-up name for the aircraft, the same all through the list. A flight in the air at midnight is whole under the day it left, so `on` may be more than 86,400. Of 2022 nothing open is known, and 31 May 2021 is thin: the list stops a day early.

## By flight number

The daily files are laid out by airport. Somebody who knows only a number and a day finds where it went in one small file a month, made anew every morning by [`went.py`](went.py):

```
https://github.com/billpwchan/flyprint/releases/download/sky/numbers/2024-06.sky
```

It is laid out like the others, in 500 blocks: block *n* holds the numbers that leave *n* when divided by 500. `{ "870": [["CPA", "HKG", "SFO", 1073479664], …] }` is who flew it, from, to, and the days of the month it did as bits, by the calendar of the airport it left. `null` is an end nobody heard. A flight that was in the air at midnight UTC is one here. Airlines that sell under no two-letter code are left out, and so are callsigns with letters behind the digits.

## Flights on record

Some countries publish every flight their airlines flew, with what it was planned to do, and San Francisco's airport every one on its runways. [`records.py`](records.py) turns them into a small file a month:

```
https://github.com/billpwchan/flyprint/releases/download/sky/records/us-2016-07.sky
```

| | since | which flights | what is told |
|---|---|---|---|
| `us` | October 1987 | domestic, of the larger airlines; since 2018 under the number on the ticket too | plan, gates, called off, diverted and to where; wheels, registration and type since 1995 |
| `br` | January 2000 | within, to and from Brazil | plan, gates, called off; until 2009 and in 2016 and 2017 most are without when they really went |
| `sf` | August 2019 | abroad, from and to San Francisco ([SFO Flight Operations](https://data.sf.gov/d/43zc-xw3x)) | wheels at San Francisco, registration, type; nothing planned |

An airport's flights of one day are one piece of the file, so looking one up costs two small reads. What a row holds stands at the top of the script. The type is looked up by the registration in the airlines' own yearly lists ([`fleet.py`](fleet.py), 2006 to 2025): 98 flights of a hundred have one in July 2016, 75 in January 2003, 51 in July 1995; of aircraft gone before 2006 nobody has an open list.

What an airline reported as a registration is not always one. Until 2017 American wrote the number on the nose: N783AA was an A321 that flew New York to Los Angeles, and is the name of a 777. Where the number leads to one aircraft, that is what you find; else no registration, and the type if the nose tells it. Where an airline put one aircraft in two places at once, as SkyWest did with many in 2003, neither flight keeps it. New months come every Wednesday, as they are published: six to eight weeks after the month is over.

Beside what the receivers heard on 14 October 2026: of 19,713 American flights flown, 18,743 were heard leaving that airport within the hour with the same registration; nine in ten take-offs agree within 0.7 minutes and nine in ten landings within 1.0.

San Francisco writes down the minute on its runway, and not the day a flight is known by. That is worked out from the hour the number left at in that month, and about midnight from the usual times below; where neither tells, the flight is left out. Of the 869 in eight days of June 2025 that receivers heard as well, 858 were the same aircraft, nine in ten within three minutes.

## The usual times

When each flight number leaves and lands these weeks, worked out anew every morning by [`times.py`](times.py) from the last three weeks:

```
https://github.com/billpwchan/flyprint/releases/download/sky/times/times.json.gz
```

Gzipped JSON: `{ asOf, from, airlines, times: { "CX": "657 HKGSIN 0900 1310+0 A333 1234567 p;…" } }`. An entry is a number, the two airports, when it leaves and lands on their own clocks, how many days later, the aircraft, the days of the week it was seen on (1 is Monday), and how it is known: `p` printed by the airport, `h` heard at both ends, `d` or `a` heard only as it left or landed. The busiest leg of a number comes first.

`airlines` are those that fly to a timetable and are not in [`airlines.json`](airlines.json) yet: `{ "BOX": ["3S", "Aerologic", "2026-12-06"] }`, the two characters it sells under or nothing, its name, and the first day it was seen.

It is what a number does these weeks, not a promise for a day. The minute on a ticket is worked out from the wheels: beside the times Hong Kong's airport prints, half of the departures are within 5 minutes and nine in ten within 15, half of the landings within 9 and nine in ten within 24.

## The usual ways

The way each route of 3,000 km or more is flown these weeks, worked out anew every Monday by [`ways.py`](ways.py) from flights of up to 18 different days:

```
https://github.com/billpwchan/flyprint/releases/download/sky/ways/ways.json.gz
```

Gzipped JSON: `{ asOf, from, routes, ways: { "HKGLHR": { days, same, apart, distance, gaps, way } } }`; `routes` is how many there are. `way` is some two dozen points, `[longitude, latitude, share of the flight's time in thousandths]`, with a great circle between each two, and `distance` its length in kilometres. `gaps` are the stretches nobody heard, `[from, to, kilometres]`: there the line is only drawn across. `same` of the `days` went this way, nowhere 500 km from it, and `apart` is how many kilometres the middle one of them was off at its farthest. What else there is to know stands at the top of the script.

An airline that goes another way than most has its own entry: `"PEKFRA"` is over Russia, as Air China flies it, and `"PEKFRA LH"` round it, 1,150 km longer. Where an airline goes another way and too little is known of that, its entry is `null`.

Judged on 33 routes by flights of other days than those it was made from: where somebody heard them, its heading is 9 degrees off theirs on average, a great circle's 20. The difference is made by the routes that go round Russia: 4 degrees against 39 from Hong Kong to London. Where a gap is longer than 1,000 km it knows little more than a great circle does. Routes with a gap over six tenths of their length are left out: most across the Pacific.

At many airports nobody listens: in four weeks not one landing was heard at Shanghai Pudong, Chengdu or Hangzhou. Flights heard at one end only are taken where the [usual times](#the-usual-times) know by their number where they went. The last gap then reaches 1000, or the first begins at 0. Judged on 149 routes heard at both ends, with everything within 1,500 km of one of them hidden: 101 would have been told as the way most fly, and at their farthest they were 92 km from the true way in the middle case, over 300 km in eight, over 500 in two.

## How far to trust it

Beside a commercial source, half of the times agree within 0.4 minutes, nine in ten within one, and the aircraft was the same every time (17 flights of 17).

- Nobody hears an aircraft over an ocean, and few do over mainland China, Africa and parts of South-East Asia. Such a flight has one end, a gap in its path, or is not here. How much is heard where is in [HOW.md](../HOW.md#finding-one-flight-among-all-of-them).
- A day is UTC's. A flight over midnight is two rows, one in each file; `find.py` puts them together.
- One day is missing from the archive itself: 6 May 2026.
- In 2019 to 2021 the wheels are reckoned from where a flight was first and last heard. Beside known times, 11 of 12 departures agree within a minute and one is 34 minutes off; all of 12 landings agree within two.

## Licence

The files are a derivative database of adsb.lol's archive, under the [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) like it. If you use them, say that they come from adsb.lol. Those of 2019 to 2021 are under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) like the list they are made from: Xavier Olive, Martin Strohmeier and Jannis Lübbe, *Crowdsourced air traffic data from The OpenSky Network 2020*, v21.12. The usual times also hold the times printed by Hong Kong International Airport, from [DATA.GOV.HK](https://data.gov.hk/en-data/dataset/aahk-team1-flight-info). The flights on record are not under the ODbL: those of the United States are a work of its government, from the [Bureau of Transportation Statistics](https://www.transtats.bts.gov/), and in the public domain; those of Brazil are open data of [ANAC](https://www.gov.br/anac/pt-br/acesso-a-informacao/dados-abertos), free for everyone to use under [Decree 8.777/2016](https://www2.camara.leg.br/legin/fed/decret/2016/decreto-8777-11-maio-2016-783082-normaatualizada-pe.html), article 4. Say that they come from them. The code is MIT. Where the airports and airlines come from is in [NOTICE](../NOTICE).
