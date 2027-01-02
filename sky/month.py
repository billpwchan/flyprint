#!/usr/bin/env python3
"""The days of 2019 to 2021, from the OpenSky Network's list of flights.

adsb.lol's archive begins on 2023-02-17. For the three years of the pandemic the
OpenSky Network published every flight its receivers heard, a file a month
(Xavier Olive, Martin Strohmeier and Jannis Lübbe, "Crowdsourced air traffic data
from The OpenSky Network 2020", v21.12, doi.org/10.5281/zenodo.5815448, CC BY 4.0).

    python3 month.py 2020-04 [folder]

writes the same small file a day as day.py does, without a place in an archive,
for the list has no tracks: how long its aircraft lies there is 0. The list tells
where and how high each flight was first and last heard; the wheels are reckoned
from that as day.py reckons them where nobody heard the ground. Against known
times it is right to a minute or two.

A flight that was in the air at midnight is under the day it left, its landing
counted on past the day's end.
"""
import csv
import datetime
import gzip
import io
import json
import os
import re
import sys
import time
import urllib.request

import day as daily

RECORD = "https://zenodo.org/api/records/5815448"
AGENT = {"User-Agent": "flyprint-sky/1.0 (https://github.com/billpwchan/flyprint)"}


def ask(url):
    for pause in (10, 60, 300, None):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=60)
        except OSError:
            if pause is None:
                raise
            time.sleep(pause)


with open(os.path.join(daily.HERE, "icao.json"), encoding="utf8") as codes:
    ICAO = json.load(codes)


def end_at(said, lat, lng, metres, at, step):
    """The airport beside where a flight was first or last heard, and when its wheels left it or met it. said: the one
    the list names, which it knows from the way down to it: over Paya Lebar on the way into Changi the nearest is not
    the one. Many it names are airfields beside an airport that no airline flies to: then it is the nearest here."""
    try:
        lat, lng, metres = float(lat), float(lng), float(metres)
    except ValueError:
        return None
    code = ICAO.get(said)
    code, away = (code, daily.km(lng, lat, *daily.AIRPORTS[code][:2])) if code else daily.near(lng, lat, 60)
    if not code:
        return None
    above = max(0.0, metres - daily.AIRPORTS[code][2] * daily.FEET)
    if above > 2400 or away > 6 + above / 1000 * 27:
        return None
    return code, round(at - step * above / (11 if step == 1 else 4))


def flights_in(rows):
    for row in rows:
        call = row["callsign"].strip()
        if not daily.AIRLINE.match(call):
            continue
        first, last = (datetime.datetime.fromisoformat(row[name]).timestamp() for name in ("firstseen", "lastseen"))
        # Where they found no airport at an end, the way did not go up from there or down to it.
        start = end_at(row["origin"], row["latitude_1"], row["longitude_1"], row["altitude_1"], first, 1) if row["origin"] else None
        stop = end_at(row["destination"], row["latitude_2"], row["longitude_2"], row["altitude_2"], last, -1) if row["destination"] else None
        if start and stop and (start[0] == stop[0] or stop[1] - start[1] < 600):
            continue
        if start or stop:
            uid = next((row[name] for name in ("aircraft_uid", "icao24") if row.get(name)), "")
            yield (uid.replace("-", "")[:10], "", row["typecode"], call, start and start[0], start and start[1], None, 0, stop and stop[0], stop and stop[1], None, 0, 0, 0)


def main():
    month, folder = sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else daily.STORE
    daily.load_airports()
    first = datetime.date.fromisoformat(month + "-01")
    after = (first + datetime.timedelta(days=32)).replace(day=1)
    files = {re.search(r"_(\d{6})\d\d_", file["key"])[1]: file["links"]["self"] for file in json.load(ask(RECORD))["files"] if file["key"].startswith("flightlist_")}
    days, read = {}, 0
    # A flight is in the file of the day it landed: the last night's are in the next month's.
    for name, until in ((first, None), (after, after + datetime.timedelta(days=2))):
        url = files.get(name.strftime("%Y%m"))
        if not url:
            continue
        with ask(url) as answer, gzip.open(answer) as unpacked:
            def lines():
                for row in csv.DictReader(io.TextIOWrapper(unpacked, encoding="utf8")):
                    if until and row["day"][:10] >= until.isoformat():
                        return
                    nonlocal read
                    read += 1
                    yield row
            for flight in flights_in(lines()):
                day = datetime.datetime.fromtimestamp(flight[5] or flight[9], datetime.timezone.utc).date()
                if day.year == first.year and day.month == first.month:
                    days.setdefault(day.isoformat(), []).append(flight)
    for day, rows in sorted(days.items()):
        size = daily.write_sky(os.path.join(folder, "sky", day[:4]), day, [], rows)
        both = sum(1 for row in rows if row[4] and row[8])
        print(f"{day}: {len(rows)} flights, both ends of {both}, {size / 1e6:.1f} MB", flush=True)
    print(f"{month}: {read} read, {len(days)} days")
    return 0 if len(days) == (after - first).days else 4


if __name__ == "__main__":
    sys.exit(main())
