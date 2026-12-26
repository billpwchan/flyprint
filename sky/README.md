# The sky, by day

A small table of contents for [adsb.lol's open archive](https://github.com/adsblol): every airline flight its volunteers heard, one file a day, from 17 February 2023 to yesterday.

The archive is one to four gigabytes a day. If you want one flight, you want a few kilobytes of it. A file here is about two megabytes, says which flights left and reached each airport and when, and where in the archive each aircraft's day lies, so that its path can be had with one range request.

```
https://github.com/billpwchan/flyprint/releases/download/sky/2026/2026-12-24.sky
```

## A file

| Bytes | |
| --- | --- |
| 0–3 | length of the head, big-endian |
| head | gzipped JSON: `{ day, parts: [[url, size], …], airports: { "HKG": [at, long], … } }` |
| the rest | one gzipped JSON block an airport, at `at` bytes after the head, `long` bytes long |

A block is a list of flights: `[callsign, hex, registration, type, from, off, to, on, place, size]`. `off` and `on` are seconds after midnight UTC, when the wheels left and met the runway. An end nobody heard is `null`. `place` and `size` are the aircraft's trace among `parts` laid end to end; it is a gzipped readsb trace.

So one flight takes four range requests: the head, the airport's block, and its trace, sometimes over the seam of two parts.

## What it cannot tell

- Nobody hears an aircraft over an ocean, and few do over mainland China, Africa and parts of South-East Asia. Such a flight has one end, or is not here.
- A day is UTC's. A flight over midnight is two rows, one in each file.
- A callsign is not always the flight number: many European airlines fly under letters.
- An end is worked out from the last fixes before the ground, to about a minute where a receiver stands near.

## Making a day

```bash
python3 -I sky/day.py 2026-12-24 heard   # heard/sky/2026/2026-12-24.sky
```

The [workflow](https://github.com/billpwchan/flyprint/actions/workflows/sky.yml) makes yesterday's every morning, and any span of days by hand. Flyprint reads them when `SKY_URL` is `https://github.com/billpwchan/flyprint/releases/download/sky`.

## Licence

The files are a derivative database of adsb.lol's archive, under the [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) like it. If you use them, say that they come from adsb.lol. The code is MIT. Airport positions come from [mwgg/Airports](https://github.com/mwgg/Airports) (MIT), heights from [OurAirports](https://ourairports.com/data/) (public domain).
