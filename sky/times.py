#!/usr/bin/env python3
"""The usual times: when each flight number leaves and lands these weeks, on
which days, and in what.

    python3 sky/times.py times.json.gz --routes standing-data [--before times.json.gz]

Worked out from three weeks of this repository's daily files, which know the
minute the wheels left the runway. A ticket has the minute it leaves the gate,
some twenty before: how much is measured at Hong Kong, whose airport publishes
its printed times, and those are taken as they stand. Where only one end of a
flight was heard, the other is the one its number is known to fly to
(vradarserver/standing-data, --routes).

Writes gzipped JSON, { asOf, from, airlines, times: { CX: "714 SINHKG 0125 0520+0 A333 1234567 p;…" } }:
number, the two airports, leaves, lands and how many days later, type, days of
the week it was seen on (1 is Monday), and p where the times are printed ones,
h where both ends were heard, d or a where only the departure or the arrival
was. The busiest leg of a number comes first.

An airline that has begun since sky/airlines.json was made gives itself away by flying. With `airlines` they come
along: { XUM: ["XU", "SUM Air", "2026-12-06"] }, the two characters it sells under or "", its name and the first day it
was seen. Its times are under those two, or under its three letters.

With --before, the last one published, nothing is written that has lost much of
what that one knew, or says something else for most of it: it exits 4 instead.
"""
import argparse
import collections
import concurrent.futures
import csv
import datetime
import glob
import gzip
import json
import math
import os
import re
import runpy
import statistics
import sys
import time
import urllib.request
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__))
FIND = runpy.run_path(os.path.join(HERE, "find.py"))
AIRPORTS, AIRLINES, contents, hours = FIND["AIRPORTS"], FIND["AIRLINES"], FIND["contents"], FIND["hours"]
UTC = datetime.timezone.utc
DAYS, FEWEST_DAYS = 21, 14
BOARD = "https://www.hongkongairport.com/flightinfo-rest/rest/flights/past?date={day}&lang=en&cargo=false&arrival={arrival}"
# From the printed time to the wheels leaving, and from the wheels to the printed time, in minutes: the middle of 330
# flights in Asia by a commercial record of them (2026-12). An airport whose printed times are known has its own.
OUT, IN = 18, 8
ZONES = {}


def zone(code):
    name = AIRPORTS[code][3]
    return ZONES.get(name) or ZONES.setdefault(name, ZoneInfo(name))


def numbers_of():
    """The airline a ticket names, by the three letters of a callsign. Those who fly for one big airline only fly
    under its numbers; those who fly for several keep their own."""
    own, sold = {}, collections.defaultdict(list)
    for name, codes in AIRLINES.items():
        for code in codes:
            sold[code].append(name)
        own.setdefault(codes[0], name)
    for code, names in sold.items():
        others = [name for name in names if AIRLINES[name][0] != code]
        if len(others) == 1:
            own[code] = others[0]
        elif code not in own:
            own[code] = names[0]
    return own


CARRIERS = numbers_of()


# What airlines fly people in, and freight: not the small ones with a designator of their own.
AIRLINER = re.compile(r"A19N|A[23]\d|AJ27|AT[47]|B[37]|BCS|C919|CRJ|DH8|E1[3479]|E45|E75|E[23]9|F70|F100|MD|SF34|SU95")
OFTEN, MANY = 7, 20


def newcomers(days, folder, before):
    """Airlines the list has not got, out of who flies: on many days, in airliners, to a timetable, and by a name
    standing-data knows. One that flies whoever hires it has no number that comes again."""
    seen, taken = collections.defaultdict(lambda: collections.defaultdict(set)), set(CARRIERS.values())
    for day in days:
        for row in contents(day)[1]:
            found = re.match(r"^([A-Z]{3})\d{1,4}[A-Z]{0,2}$", row["call"] or "")
            if found and found[1] not in CARRIERS and AIRLINER.match(row["type"] or ""):
                seen[found[1]][row["call"], row["from"], row["to"]].add(day)
    told = {}
    with open(os.path.join(folder, "airlines", "schema-01", "airlines.csv"), encoding="utf-8-sig", newline="") as file:
        for row in csv.DictReader(file):
            if re.fullmatch("[A-Z]{3}", row["ICAO"] or "") and row["Name"]:
                told.setdefault(row["ICAO"], (row["IATA"] or "", row["Name"].strip()[:60]))
    # Whoever was found before stays, until the list has it.
    out = {letters: one for letters, one in before.items() if letters not in CARRIERS}
    taken.update(one[0] for one in out.values())
    for letters, ways in sorted(seen.items()):
        flights, again = sum(map(len, ways.values())), sum(len(on) for on in ways.values() if len(on) >= 3)
        on = set().union(*ways.values())
        if letters in out or letters not in told or len(on) < OFTEN or flights < MANY or again * 2 < flights:
            continue
        code, name = told[letters]
        # The table's two characters are often those of an airline that is gone, or of one that is not: only what
        # nobody had is taken at its word. The others go by their three letters until somebody has looked.
        if not re.fullmatch("[A-Z0-9]{2}", code) or code in taken:
            code = ""
        taken.add(code)
        out[letters] = [code, name, min(on)]
    return out


def parted(name):
    """CX714 → CX, 714; XUM101 → XUM, 101"""
    return re.fullmatch(r"([A-Z]{3}|[A-Z0-9]{2})(\d+)", name).groups()


def number(call):
    found = re.match(r"^([A-Z]{3})0*(\d{1,4})$", call)
    code = found and CARRIERS.get(found[1])
    return f"{code}{found[2]}" if code and int(found[2]) else None


def listed(folder):
    """number → the legs of its route, out of a copy of standing-data."""
    def rows(kind):
        for path in sorted(glob.glob(os.path.join(folder, kind, "schema-01", "**", "*.csv"), recursive=True)):
            with open(path, encoding="utf-8-sig", newline="") as file:
                yield from csv.DictReader(file)
    codes = {row["ICAO"]: row["IATA"] for row in rows("airports") if re.fullmatch("[A-Z]{3}", row["IATA"] or "")}
    codes["LFSB"] = "BSL"  # EuroAirport has three codes
    airlines = {row["ICAO"]: row["IATA"] for row in rows("airlines") if re.fullmatch("[A-Z0-9]{2}", row["IATA"] or "") and re.fullmatch("[A-Z]{3}", row["ICAO"] or "")}
    known = collections.defaultdict(dict)
    for row in rows("routes"):
        stops = [codes.get(code) for code in row["AirportCodes"].split("-")]
        if row["Code"] in airlines and re.fullmatch(r"0*[1-9]\d{0,3}", row["Number"]) and len(stops) > 1 and None not in stops:
            known[row["Code"]].setdefault(int(row["Number"]), stops)
    legs = {}
    # Two airlines can share a designator, a cargo arm or a namesake gone: the busier one speaks first.
    for code in sorted(known, key=lambda code: (-len(known[code]), code)):
        for one, stops in known[code].items():
            legs.setdefault(f"{airlines[code]}{one}", [pair for pair in zip(stops, stops[1:]) if pair[0] in AIRPORTS and pair[1] in AIRPORTS])
    return legs


# ------------------------------------------------------------ the days
def season(day):
    """The day the timetable then in force began: timetables change on the last Sundays of March and October."""
    ends = []
    for year in (day.year - 1, day.year):
        for month in (3, 10):
            last = datetime.date(year, month, 31)
            ends.append(last - datetime.timedelta(days=last.isoweekday() % 7))
    return max(end for end in ends if end <= day)


def window(last):
    """Three weeks, but of one timetable once a week of the new one is there."""
    began = season(last)
    since = last - datetime.timedelta(days=DAYS - 1)
    if since < began and (last - began).days >= 6:
        since = began
    return [str(since + datetime.timedelta(days=more)) for more in range((last - since).days + 1)]


def flights(days):
    """Every row of those days, those cut at midnight put together."""
    held = collections.defaultdict(list)
    for day in days:
        for row in contents(day)[1]:
            half = not row["from"] and next((other for other in held[row["hex"], row["call"]] if other["from"] and other["to"] is None and fits(other, row)), None)
            if half:
                half.update({"to": row["to"], "on": row["on"]})
            else:
                held[row["hex"], row["call"]].append(row)
    return [row for some in held.values() for row in some]


def fits(row, rest):
    if row["from"] == rest["to"] or rest["on"] is None or row["off"] is None:
        return False
    usual, took = hours(row["from"], rest["to"]), (rest["on"] - row["off"]) / 3600
    return usual * 0.5 < took < max(usual * 2, usual + 3)


# ------------------------------------------------------------ what is printed
def sheet(day, way):
    for wait in (2, 10, 60, 0):
        try:
            with urllib.request.urlopen(urllib.request.Request(BOARD.format(day=day, arrival="true" if way == "arr" else "false"), headers={"user-agent": "flyprint-sky"}), timeout=30) as answer:
                return day, way, [item for part in json.load(answer) if part["date"] == day for item in part["list"]]
        except (OSError, ValueError, KeyError, TypeError) as error:
            said = error
        time.sleep(wait)
    raise SystemExit(f"Hong Kong's board of {day}: {said}")


def printed(days):
    """number, from, to → { day: (dep or arr, the printed time) }, at Hong Kong."""
    known = collections.defaultdict(dict)
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        sheets = list(pool.map(lambda job: sheet(*job), [(day, way) for day in days for way in ("dep", "arr")]))
    for day, way, items in sheets:
        for item in items:
            ends = item.get("destination") or item.get("origin") or []
            # Only the first stop out and the last one in are flown directly.
            end = ends[0 if way == "dep" else -1] if ends else None
            if end not in AIRPORTS:
                continue
            for told in item["flight"]:
                name = re.sub(r"^(..)\s*0*", r"\1", told["no"].replace(" ", ""))
                # 691D is the 691 of the day before, still to come.
                if re.match(r"^[A-Z0-9]{2}[1-9]\d{0,3}$", name):
                    known[(name, "HKG", end) if way == "dep" else (name, end, "HKG")][day] = (way, minute(item["time"]))
    return known


# ------------------------------------------------------------ the usual
def minute(said):
    return int(said[:2]) * 60 + int(said[3:5])


def clock(minutes):
    minutes = int(round(minutes)) % 1440
    return f"{minutes // 60:02d}{minutes % 60:02d}"


def middle(values):
    """The usual minute of the day among some, going round midnight, and how many are about it."""
    apart = lambda one, other: (other - one + 720) % 1440 - 720
    best = min(values, key=lambda one: sum(abs(apart(one, other)) for other in values))
    close = [apart(best, value) for value in values if abs(apart(best, value)) <= 90]
    return (best + statistics.median(close)) % 1440, len(close) / len(values)


def block(origin, destination):
    """Minutes in the air for a distance, where nobody timed it."""
    (a, b), (c, d) = AIRPORTS[origin][:2], AIRPORTS[destination][:2]
    p, q = math.radians(b), math.radians(d)
    h = math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(math.radians(c - a) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h)) / 13.6 + 22


def learn(days, table):
    """number, from, to → the minutes its wheels left and landed, how long it was in the air, types and weekdays."""
    legs = collections.defaultdict(lambda: {"off": [], "on": [], "long": [], "type": collections.Counter(), "week": set(), "last": ""})
    for row in flights(days):
        name, origin, destination, off, on = number(row["call"]), row["from"], row["to"], row["off"], row["on"]
        if not name or not (origin or destination) or origin == destination:
            continue
        if not (origin and destination):
            # The other end from the table, where only one leg could be it.
            could = [leg for leg in table.get(name, ()) if (leg[0] == origin if origin else leg[1] == destination)]
            if len(could) != 1:
                continue
            origin, destination = could[0]
        leg, when = legs[name, origin, destination], None
        if off is not None:
            when = datetime.datetime.fromtimestamp(off, zone(origin))
            leg["off"].append(when.hour * 60 + when.minute)
        if on is not None:
            down = datetime.datetime.fromtimestamp(on, zone(destination))
            leg["on"].append(down.hour * 60 + down.minute)
            when = when or datetime.datetime.fromtimestamp(on - block(origin, destination) * 60, zone(origin))
        if off is not None and on is not None and 0 < on - off < 20 * 3600:
            leg["long"].append((on - off) / 60)
        if row["type"]:
            leg["type"][row["type"]] += 1
        leg["week"].add(when.isoweekday())
        leg["last"] = max(leg["last"], when.date().isoformat())
    # One landing elsewhere in two weeks is a diversion, not the route.
    seen, most = lambda leg: max(len(leg["off"]), len(leg["on"])), collections.Counter()
    for (name, origin, destination), leg in legs.items():
        for end in ((name, 0, origin), (name, 1, destination)):
            most[end] = max(most[end], seen(leg))
    return {key: leg for key, leg in legs.items() if seen(leg) * 6 > max(most[key[0], 0, key[1]], most[key[0], 1, key[2]])}


def measured(legs, boards):
    """How long after the printed time the wheels leave at Hong Kong, and how long before it they land."""
    late, early = [], []
    for key, told in boards.items():
        for way, side, some in (("dep", "off", late), ("arr", "on", early)):
            times, real = [at for one, at in told.values() if one == way], legs[key][side] if key in legs else []
            if times and len(real) >= 3:
                (plan, held), (usual, share) = middle(times), middle(real)
                if held > 0.8 and share > 0.7:
                    some.append((usual - plan + 720) % 1440 - 720)
    return late, early


def table_of(days, legs, boards, out, into):
    entries = collections.defaultdict(list)
    noon = datetime.datetime.fromisoformat(f"{days[len(days) // 2]}T12:00:00+00:00")
    five = lambda value: round(value / 5) * 5
    for key in {*legs, *boards}:
        (name, origin, destination), leg, told = key, legs.get(key), boards.get(key, {})
        after, before = out if origin == "HKG" else OUT, into if destination == "HKG" else IN
        dep, arr = ([at for one, at in told.values() if one == way] for way in ("dep", "arr"))
        long = statistics.median(leg["long"]) + after + before if leg and leg["long"] else None
        leaves = middle(dep)[0] if dep else five(middle(leg["off"])[0] - after) if leg and leg["off"] else None
        lands = middle(arr)[0] if arr else five(middle(leg["on"])[0] + before) if leg and leg["on"] else None
        how = "p" if dep and arr or (dep or arr) and long else "h" if leaves is not None and lands is not None else "d" if leaves is not None else "a"
        # How many minutes the clocks at both ends differ, on a day in the middle.
        shift = (noon.astimezone(zone(destination)).utcoffset() - noon.astimezone(zone(origin)).utcoffset()).total_seconds() / 60
        span = long or block(origin, destination) + after + before
        leaves = five(lands - shift - span) % 1440 if leaves is None else leaves
        lands = five(leaves + span + shift) % 1440 if lands is None else lands
        # How many days later it lands: what fits how long it takes.
        later = round((leaves + span + shift - lands) / 1440)
        week = sorted((leg["week"] if leg else set()) | {datetime.date.fromisoformat(day).isoweekday() for day in told})
        kind = leg["type"].most_common(1)[0][0] if leg and leg["type"] else "-"
        last = max([leg["last"]] if leg else [""], default="") if not told else max([leg["last"] if leg else "", *told])
        busy = len(leg["off"]) + len(leg["on"]) if leg else 0
        code, digits = parted(name)
        entries[code].append((int(digits), -busy, last, f"{digits} {origin}{destination} {clock(leaves)} {clock(lands)}{later:+d} {kind} {''.join(map(str, week))} {how}"))
    return {code: ";".join(entry[3] for entry in sorted(entries[code])) for code in sorted(entries)}


def leaving(times):
    """number and leg → the minute it leaves."""
    return {(code, *entry.split(" ")[:2]): int(entry.split(" ")[2][:2]) * 60 + int(entry.split(" ")[2][2:]) for code, line in times.items() for entry in line.split(";")}


def worse(before, now):
    """What is wrong with these times beside the last ones, or nothing."""
    old, new = leaving(before["times"]), leaving(now["times"])
    both = [key for key in old if key in new]
    agree = sum(abs((new[key] - old[key] + 720) % 1440 - 720) <= 30 for key in both)
    if now["asOf"] < before["asOf"]:
        return f"of {now['asOf']}, older than {before['asOf']}"
    if len(new) < len(old) * 0.85:
        return f"{len(new)} legs, there were {len(old)}"
    # A new timetable moves many of them, and drops a good part.
    if len(both) < len(old) * 0.5 or agree < len(both) * 0.6:
        return f"{len(both)} of {len(old)} legs still there, {agree} of them at about the same time"
    return ""


def main():
    asks = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    asks.add_argument("out")
    asks.add_argument("--routes", required=True, help="a copy of vradarserver/standing-data")
    asks.add_argument("--before", help="the last ones, not to be lost by worse ones")
    asks.add_argument("--day", help="the last day looked at; otherwise the last there is")
    said = asks.parse_args()
    last = datetime.date.fromisoformat(said.day) if said.day else datetime.datetime.now(UTC).date() - datetime.timedelta(days=1)
    # The archive is a day or two late at times.
    while not contents(str(last)):
        last -= datetime.timedelta(days=1)
        if (datetime.datetime.now(UTC).date() - last).days > 10 and not said.day:
            raise SystemExit("no daily file of the last ten days")
    wanted = window(last)
    days = [day for day in wanted if contents(day)]
    if len(days) < min(FEWEST_DAYS, len(wanted)):
        raise SystemExit(f"only {len(days)} days of {len(wanted)} are there")
    before = {}
    if said.before:
        with gzip.open(said.before) as file:
            before = json.load(file)
    fresh = newcomers(days, said.routes, before.get("airlines", {}))
    CARRIERS.update({letters: code or letters for letters, (code, _, _) in fresh.items()})
    print(f"{len(fresh)} airlines the list has not got: " + ", ".join(f"{letters} {name}" for letters, (_, name, _) in list(fresh.items())[:40]))
    legs, boards = learn(days, listed(said.routes)), printed(days)
    late, early = measured(legs, boards)
    if min(len(late), len(early)) < 40:
        raise SystemExit(f"Hong Kong's printed times fit too few flights to measure by: {len(late)} and {len(early)}")
    out, into = statistics.median(late), -statistics.median(early)
    print(f"{len(days)} days, {days[0]} to {days[-1]}; the wheels leave {out:.0f} min after the printed time and land {into:.0f} before it")
    for what, some, usual in (("leaving", late, out), ("landing", early, -into)):
        off = sorted(abs(value - usual) for value in some)
        print(f"  {what}: half within {off[len(off) // 2]:.0f} min, nine in ten within {off[len(off) * 9 // 10]:.0f} ({len(off)} flights)")
        if off[len(off) // 2] > 15:
            raise SystemExit("so far apart they say nothing")
    now = {"asOf": days[-1], "from": days[0], "airlines": fresh, "times": table_of(days, legs, boards, out, into)}
    print(f"{sum(line.count(';') + 1 for line in now['times'].values())} legs of {len(now['times'])} airlines")
    if before:
        wrong = worse(before, now)
        if wrong:
            print(f"kept back: {wrong}")
            raise SystemExit(4)
    with open(said.out, "wb") as file:
        file.write(gzip.compress(json.dumps(now, separators=(",", ":")).encode() + b"\n", 9, mtime=0))
    print(f"{said.out}: {os.path.getsize(said.out) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
