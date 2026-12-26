# The sky, by day

[简体中文](README.zh-CN.md)

Which airline flights flew on any day since 17 February 2023: when the wheels of each left the ground and met it again, which aircraft it was, and the way it took. For the whole world, as far as [adsb.lol](https://adsb.lol)'s volunteers could hear it. Yesterday is added every morning.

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

## How far to trust it

Beside a commercial source, half of the times agree within 0.4 minutes, nine in ten within one, and the aircraft was the same every time (17 flights of 17).

- Nobody hears an aircraft over an ocean, and few do over mainland China, Africa and parts of South-East Asia. Such a flight has one end, a gap in its path, or is not here. How much is heard where is in [HOW.md](../HOW.md#finding-one-flight-among-all-of-them).
- A day is UTC's. A flight over midnight is two rows, one in each file; `find.py` puts them together.
- One day is missing from the archive itself: 6 May 2026.

## Licence

The files are a derivative database of adsb.lol's archive, under the [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) like it. If you use them, say that they come from adsb.lol. The code is MIT. Where the airports and airlines come from is in [NOTICE](../NOTICE).
