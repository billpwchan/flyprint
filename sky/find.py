#!/usr/bin/env python3
"""How an airline flight really went: when its wheels left the ground and met it
again, which aircraft it was, and the way it took.

    python3 find.py LH454 2026-12-24
    python3 find.py LH454 2026-12-24 --path lh454.geojson      (or .kml, .csv)
    python3 find.py FRA-SFO 2026-12-24                         every flight between two airports

The date is the one at the airport it left from. A callsign (DLH454) will do as
well as a flight number, and is needed where an airline flies under letters. Nothing to install, no key: it reads this repository's
daily files, two megabytes each, and one aircraft's day out of adsb.lol's open
archive. Data: adsb.lol and its volunteers, ODbL 1.0; for 2019 to 2021 the OpenSky
Network, CC BY 4.0, which tells the times and not the way.
"""
import argparse
import datetime
import gzip
import json
import math
import os
import re
import struct
import sys
import tempfile
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__))
FILES = os.environ.get("SKY_URL", "https://github.com/billpwchan/flyprint/releases/download/sky")
KEPT = os.path.join(tempfile.gettempdir(), "flyprint-sky")
UTC = datetime.timezone.utc
with open(os.path.join(HERE, "airports.json"), encoding="utf8") as places, open(os.path.join(HERE, "airlines.json"), encoding="utf8") as lines:
    AIRPORTS, AIRLINES = json.load(places), json.load(lines)


def read(url, start=None, size=None):
    headers = {"user-agent": "flyprint-sky"}
    if start is not None:
        headers["range"] = f"bytes={start}-{start + size - 1}"
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as answer:
        return answer.read(size) if size else answer.read()


def contents(day):
    """One day's file: the parts of the archive it points into, and its flights. None where there is no such day."""
    path = os.path.join(KEPT, f"{day}.sky")
    if not os.path.exists(path):
        try:
            whole = read(f"{FILES}/{day[:4]}/{day}.sky")
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            raise
        os.makedirs(KEPT, exist_ok=True)
        with open(path + ".partial", "wb") as out:
            out.write(whole)
        os.replace(path + ".partial", path)
    with open(path, "rb") as kept:
        whole = kept.read()
    begins = 4 + struct.unpack(">I", whole[:4])[0]
    head = json.loads(gzip.decompress(whole[4:begins]))
    midnight = int(datetime.datetime.fromisoformat(day + "T00:00:00+00:00").timestamp())
    rows = []
    for at, size in head["airports"].values():
        for call, hexed, tail, kind, origin, off, destination, on, place, long in json.loads(gzip.decompress(whole[begins + at:begins + at + size])):
            rows.append({"call": call, "hex": hexed, "tail": tail, "type": kind, "from": origin, "to": destination,
                         "off": None if off is None else midnight + off, "on": None if on is None else midnight + on, "at": [(day, place, long)]})
    return head["parts"], rows


def matching(said):
    """Whether a row is what was asked for: a route, a callsign or a flight number."""
    said = said.upper().replace(" ", "")
    route = re.fullmatch(r"([A-Z]{3})-([A-Z]{3})", said)
    if route:
        return lambda row: row["from"] in (route[1], None) and row["to"] in (route[2], None)
    if re.fullmatch(r"[A-Z]{3}\d[A-Z0-9]*", said):
        return lambda row: row["call"] == said
    number = re.fullmatch(r"([A-Z][A-Z0-9]|[0-9][A-Z])0*(\d{1,4})", said)
    if not number or number[1] not in AIRLINES:
        sys.exit(f"{said}: not a flight number I know the airline of. Its callsign will do too, such as DLH454.")
    under = re.compile(f"(?:{'|'.join(AIRLINES[number[1]])})0*{number[2]}")
    return lambda row: under.fullmatch(row["call"])


def clock(instant, airport):
    return datetime.datetime.fromtimestamp(instant, ZoneInfo(AIRPORTS[airport][3]) if airport in AIRPORTS else UTC)


def hours(origin, destination):
    """About how long it takes from one airport to the other."""
    (lng1, lat1), (lng2, lat2) = ([math.radians(part) for part in AIRPORTS[code][:2]] for code in (origin, destination))
    away = 6371 * math.acos(min(1, math.sin(lat1) * math.sin(lat2) + math.cos(lat1) * math.cos(lat2) * math.cos(lng1 - lng2)))
    return away / 820 + 0.4


def flights(said, date):
    """Every flight of that name, or on that route, that left on that date."""
    wanted, asked, parts, rows, missing = matching(said), datetime.date.fromisoformat(date), {}, [], []
    for day in (str(asked + datetime.timedelta(days=more)) for more in (-1, 0, 1, 2)):
        found = contents(day)
        if found:
            parts[day] = found[0]
            rows += [row for row in found[1] if wanted(row)]
        elif day <= str(asked + datetime.timedelta(days=1)):
            missing.append(day)
    # A day is UTC's: one that flew over midnight is here in two halves.
    def near(row, half):
        usual = hours(row["from"], half["to"])
        return usual * 0.5 < (half["on"] - row["off"]) / 3600 < max(usual * 2, usual + 3)
    whole, halves = [row for row in rows if row["off"]], [row for row in rows if not row["off"]]
    for row in whole:
        rest = next((half for half in halves if row["on"] is None and half["hex"] == row["hex"] and half["call"] == row["call"] and near(row, half)), None)
        if rest:
            row.update({"to": rest["to"], "on": rest["on"], "at": row["at"] + rest["at"]})
            halves.remove(rest)
    left = sorted((row for row in whole if clock(row["off"], row["from"]).date() == asked), key=lambda row: row["off"])
    # Nobody heard these leave. They landed that day.
    found = left + [half for half in halves if clock(half["on"], half["to"]).date() == asked]
    return [row for row in found if "-" not in said or row["from"] and row["to"]], parts, missing


def way(flight, parts):
    """The way it took: seconds since 1970, longitude, latitude, metres, km/h."""
    points = []
    for day, place, size in flight["at"]:
        blob, begins = b"", 0
        # The archive's day is cut into parts, and an aircraft may lie over the cut.
        for url, long in parts[day]:
            start, end = max(place, begins), min(place + size, begins + long)
            if start < end:
                blob += read(url, start - begins, end - start)
            begins += long
        trace = json.loads(gzip.decompress(blob) if blob[:2] == b"\x1f\x8b" else blob)
        for at, lat, lng, high, fast, *_ in trace["trace"]:
            at += trace["timestamp"]
            if (flight["off"] or 0) - 120 <= at <= (flight["on"] or 9e12) + 120:
                points.append((round(at), lng, lat, round(high * 0.3048) if isinstance(high, (int, float)) else 0, round((fast or 0) * 1.852)))
    return sorted(set(points))


def write(path, name, points):
    if path.endswith(".csv"):
        text = "time,longitude,latitude,metres,kmh\n" + "".join(f"{datetime.datetime.fromtimestamp(at, UTC):%Y-%m-%dT%H:%M:%SZ},{lng},{lat},{high},{fast}\n" for at, lng, lat, high, fast in points)
    elif path.endswith(".kml"):
        line = " ".join(f"{lng},{lat},{high}" for _, lng, lat, high, _ in points)
        text = f'<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><name>{name}</name><LineString><altitudeMode>absolute</altitudeMode><coordinates>{line}</coordinates></LineString></Placemark></kml>\n'
    else:
        text = json.dumps({"type": "Feature", "properties": {"name": name, "times": [at for at, *_ in points]}, "geometry": {"type": "LineString", "coordinates": [[lng, lat, high] for _, lng, lat, high, _ in points]}})
    with open(path, "w", encoding="utf8") as out:
        out.write(text)


def main():
    asks = argparse.ArgumentParser(description="How an airline flight really went.")
    asks.add_argument("flight", help="LH454, its callsign DLH454, or a route: FRA-SFO")
    asks.add_argument("date", help="the day it left, there: 2026-12-24")
    asks.add_argument("--path", metavar="FILE", help="write the way it took to FILE (.geojson, .kml or .csv)")
    said = asks.parse_args()
    found, parts, missing = flights(said.flight, said.date)
    if missing:
        print(f"No file for {', '.join(missing)}: there are 2019-01-01 to 2021-12-31, and from 2023-02-17 on each day from the morning after it.")
    if not found and missing:
        sys.exit(1)
    if not found:
        sys.exit("Nobody heard it, or it flew under another callsign: ask for its route, such as FRA-SFO. Few receivers stand in mainland China and in parts of Africa and South-East Asia.")
    for index, flight in enumerate(found):
        name = f"{flight['call']} {flight['from'] or '?'}-{flight['to'] or '?'}"
        print(f"\n{name}   {flight['tail'] or (flight['hex'] if flight['at'][0][2] else '')}   {flight['type']}")
        for word, code, at in (("left", flight["from"], flight["off"]), ("landed", flight["to"], flight["on"])):
            print(f"  {word:7}" + (f"{clock(at, code):%Y-%m-%d %H:%M}  {AIRPORTS[code][4]}" if at else "not heard"))
        if said.path and not flight["at"][0][2]:
            print("  way    not kept: for 2019 to 2021 there are only the times")
        elif said.path:
            points, (stem, ending) = way(flight, parts), os.path.splitext(said.path)
            path = said.path if len(found) == 1 else f"{stem}-{index + 1}{ending}"
            write(path, name, points)
            print(f"  way    {len(points):,} points in {path}")


if __name__ == "__main__":
    main()
