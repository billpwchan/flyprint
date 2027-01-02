#!/usr/bin/env python3
"""The way long routes are usually flown, worked out from the last weeks.

    python3 ways.py [ways.json.gz] [how many routes]

A great circle says little of a flight of ten thousand kilometres: it goes round
closed countries, along the wind and down the ocean's tracks of that day. So for
every route of 3000 km or more some flights of different days are read out of
adsb.lol's archive. The one the others flew closest to stands for all; where nobody
heard it, others that went the same way fill in what was heard of them.

At many airports nobody listens, at most of China's for one. A flight heard at one
end only is taken where the usual times (times.py) know one place its number goes to
from there; the rest of its way is then a gap that reaches the airport.

What it writes is gzipped JSON:

    { asOf, from, routes, ways: { "HKGLHR": { days, same, apart, distance, gaps, way } } }

way    [longitude, latitude, share], the first at the airport it leaves and the last
       at the one it reaches. share: how much of its time in the air is over, in
       thousandths. Between two points it flies a great circle, nowhere more than
       some 15 km from where it was heard.
       "PEKFRA LH" is how one airline flies it that goes another way than most, and null
       where it does and too little is known of it: then the others' way is not its own.
routes how many entries there are in ways: fewer, and the file did not come whole.
distance  its length in kilometres.
apart  how far apart the days are, in kilometres: of each other day the greatest
       distance from this way, and of those the middle one.
days   how many days that was told from, this one among them.
same   how many of them went this way: nowhere 500 km or more from it. Where it is
       not most of them, the route is flown in more ways than one.
gaps   [from, to, kilometres], from and to in the same thousandths: where nobody was
       heard for twenty minutes or more, and the way is only the straight line over it.

A route is left out where fewer than three days were heard, or where one hole takes
more than six tenths of it, as on most ways over the open Pacific.
"""
import collections
import concurrent.futures
import datetime
import gzip
import itertools
import json
import math
import os
import random
import statistics
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import find  # noqa: E402
import times  # noqa: E402

LONG, DAYS, MOST, HOLE, SAME = 3000, 28, 6, 20 * 60, 500
PACE = 0.235  # km a second


def xyz(lng, lat):
    lng, lat = math.radians(lng), math.radians(lat)
    return math.cos(lat) * math.cos(lng), math.cos(lat) * math.sin(lng), math.sin(lat)


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def km(a, b):
    return 6371 * math.acos(max(-1.0, min(1.0, dot(a, b))))


def aside(p, a, b):
    """How far p lies from the great circle's piece from a to b, in kilometres."""
    n = (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
    long = math.sqrt(dot(n, n))
    if long < 1e-9:
        return km(p, a)
    off = dot(p, n) / long
    foot = tuple(p[i] - off * n[i] / long for i in range(3))
    between = dot(a, b) * math.sqrt(dot(foot, foot))
    return 6371 * abs(math.asin(max(-1.0, min(1.0, off)))) if dot(foot, a) >= between and dot(foot, b) >= between else min(km(p, a), km(p, b))


def flown(days, legs):
    """Every flight of those days heard at both ends, by route, and those heard at one. One over midnight is put
    together of its two halves. Where nobody listens at an airport, as at most of China's, the timetable says by the
    flight's number which it was: `legs`, number → its (from, to). The rest of it may be in the next day's archive, or
    the day's before, where that aircraft was heard on any flight."""
    parts, routes, lone, halves, before = {}, collections.defaultdict(list), collections.defaultdict(list), {}, {}

    def other_end(row, at):
        could = [leg for leg in legs.get(times.number(row["call"]), ()) if leg[0] == row["from"] or leg[1] == row["to"]]
        if len(could) == 1:
            lone[could[0]].append({**row, "from": could[0][0], "to": could[0][1], "at": at})

    for day in days:
        found = find.contents(day)
        if not found:
            halves, before = {}, {}
            continue
        parts[day], rows = found
        heard = {row["hex"]: row["at"] for row in rows}
        for row in rows:
            if row["off"] is None and (row["hex"], row["call"]) in halves:
                first = halves.pop((row["hex"], row["call"]))
                if 3600 < row["on"] - first["off"] < 20 * 3600:
                    routes[first["from"], row["to"]].append({**first, "to": row["to"], "on": row["on"], "at": first["at"] + row["at"]})
            elif row["off"] and row["on"]:
                routes[row["from"], row["to"]].append(row)
            elif row["on"] and len(parts) > 1:
                other_end(row, row["at"] + before.get(row["hex"], []))
        # Those of the day before that came down nowhere.
        for row in halves.values():
            other_end(row, row["at"] + heard.get(row["hex"], []))
        before, halves = heard, {(row["hex"], row["call"]): row for row in rows if row["off"] and not row["on"]}
    return parts, routes, lone


def timetable():
    """number → the routes it flies, out of the usual times (sky/times.py)."""
    legs = collections.defaultdict(set)
    for code, lines in json.loads(gzip.decompress(find.read(f"{find.FILES}/times/times.json.gz")))["times"].items():
        for line in lines.split(";"):
            number, ends = line.split(" ")[:2]
            legs[code + number].add((ends[:3], ends[3:]))
    return legs


def track(flight, parts):
    """Its fixes, one in two minutes: seconds since it left, and where. The airports stand at both ends. Where only one
    of them heard it, it left or came down as an airliner's pace has it from the nearest fix."""
    ends = [find.AIRPORTS[flight[end]][:2] for end in ("from", "to")]
    off, on = flight["off"], flight["on"]
    # No longer than such a flight takes: what the aircraft flew next, or before, is another.
    most = km(*(xyz(*end) for end in ends)) * 1.1 / PACE + 3600
    off, on = off or on - most, on or off + most
    out, last = [], None
    for at, lng, lat, *_ in find.way({**flight, "off": off, "on": on}, parts):
        here = xyz(lng, lat)
        # A fix no aircraft could have reached since the last one is somebody's mistake.
        if at <= off or at >= on or last and (at - last[0] < 120 or km(here, last[1]) > 40 + (at - last[0]) * 0.36):
            continue
        out.append((at, (lng, lat)))
        last = at, here
    if not out:
        return []
    if not flight["off"]:
        off = out[0][0] - round(km(xyz(*ends[0]), xyz(*out[0][1])) * 1.04 / PACE + 600)
    if not flight["on"]:
        on = out[-1][0] + round(km(xyz(*out[-1][1]), xyz(*ends[1])) * 1.04 / PACE + 600)
    out = [(0, ends[0]), *((at - off, point) for at, point in out), (on - off, ends[1])]
    # Faster than any airliner to or from an airport: one of its two times is wrong, and the shares with it.
    return out if all(km(xyz(*a[1]), xyz(*b[1])) < 15 + (b[0] - a[0]) * 0.33 for a, b in (out[:2], out[-2:])) else []


def unheard(way):
    """The holes in it: from when to when, and how far apart their two sides are."""
    return [(a[0], b[0], km(xyz(*a[1]), xyz(*b[1]))) for a, b in zip(way, way[1:]) if b[0] - a[0] >= HOLE]


def line_of(way):
    """What two ways are compared by: the points that matter, and how wide the holes are that begin at some of them."""
    return fewer(way), {a: wide for a, _, wide in unheard(way)}


def between(one, other):
    return max(greatest(one[0], *other), greatest(other[0], *one))


def fewer(way, close=10, most=10 ** 9):
    """The points that matter: every other lies within `close` km of the line through them. More is allowed until `most` are enough."""
    line, holes = [xyz(*point) for _, point in way], unheard(way)
    fixed = sorted({0, len(way) - 1} | {i for i, (at, _) in enumerate(way) if any(at in hole[:2] for hole in holes)})
    while True:
        kept, todo = set(fixed), list(zip(fixed, fixed[1:]))
        while todo:
            a, b = todo.pop()
            off, at = max(((aside(line[i], line[a], line[b]), i) for i in range(a + 1, b)), default=(0, a))
            if off > close:
                kept.add(at)
                todo += [(a, at), (at, b)]
        if len(kept) <= most or len(kept) == len(fixed):
            return [way[i] for i in sorted(kept)]
        close *= 1.5


def greatest(way, other, holes):
    """The farthest `way` gets from `other`, away from the airports' own turns. Over a hole of `other` its line may be a
    quarter of the hole's width off and still be the same way; what goes beyond that went another."""
    line, far, near = [xyz(*point) for _, point in other], 0, 0
    ends = xyz(*way[0][1]), xyz(*way[-1][1])
    for _, point in way[1:-1]:
        p = xyz(*point)
        if min(km(p, ends[0]), km(p, ends[1])) < 300:
            continue
        # They go the same way: what is nearest lies a little further on each time.
        away, near = min((aside(p, line[i], line[i + 1]), i) for i in range(max(0, near - 3), len(line) - 1))
        far = max(far, away - holes.get(other[near][0], 0) / 4)
    return far


def beside(p, line, times):
    """When an aircraft on that line was beside p."""
    _, i = min((aside(p, line[i], line[i + 1]), i) for i in range(len(line) - 1))
    a, b = km(p, line[i]), km(p, line[i + 1])
    return times[i] + (times[i + 1] - times[i]) * a / ((a + b) or 1)


def pieces(a, b, others):
    """What the others were heard of between two points of a way, each as if it had been flown between the two."""
    (since, start), (until, end) = (a[0], xyz(*a[1])), (b[0], xyz(*b[1]))
    for way, line, times in others:
        first, last = beside(start, line, times), beside(end, line, times)
        if last - first < HOLE / 2:
            continue
        piece, at, here = [], since, start
        for (then, point), there in zip(way, line):
            if first < then < last:
                then = since + (then - first) * (until - since) / (last - first)
                # As fast as an aircraft goes, from the one side and on to the other.
                if then > at and until > then and 0.13 < km(here, there) / (then - at) < 0.36 and km(there, end) / (until - then) < 0.36:
                    piece.append((then, point))
                    at, here = then, there
        if piece:
            yield piece


def usual_there(piece, a, b, others):
    """Whether it may stand for all. Where few are heard, as over Kazakhstan, one that goes nearly straight is believed.
    One that goes round is not, unless a good part of the others were heard there too: over an ocean those are heard
    who came by a receiver, such as the two of fourteen by way of Iceland. And no hole is crossed by a detour: a piece
    of another way, set into this one, goes there and back."""
    start, end = xyz(*a[1]), xyz(*b[1])
    line = [start, *(xyz(*point) for _, point in piece), end]
    long, wide = sum(km(p, q) for p, q in zip(line, line[1:])), km(start, end)
    if long > 1.15 * wide + 30:
        return False
    off, far = max((aside(p, start, end), p) for p in line[1:-1])
    return off < 200 or long < 1.05 * wide or sum(any(km(far, p) < 150 for p in line) for _, line, _ in others) >= max(2, len(others) / 4)


def filled(way, others):
    """`way`, and in its holes what was heard of the others: each time the one that leaves the least unheard."""
    others, done = [(other, [xyz(*point) for _, point in other], [at for at, _ in other]) for other in others], set()
    while True:
        hole = next((hole for hole in sorted(unheard(way), key=lambda hole: -hole[2]) if hole[0] not in done), None)
        if not hole:
            return way
        i = next(i for i, (at, _) in enumerate(way) if at == hole[0])

        def left(piece):
            return max((wide for *_, wide in unheard([way[i], *piece, way[i + 1]])), default=0)
        piece = min((piece for piece in pieces(way[i], way[i + 1], others) if usual_there(piece, way[i], way[i + 1], others)), key=left, default=None)
        if piece and left(piece) < hole[2] - 200:
            way = way[:i + 1] + piece + way[i + 1:]
        else:
            done.add(hole[0])


def turned(a, b, c):
    """By how many degrees the way turns at b."""
    u, v, w = km(a, b), km(b, c), km(a, c)
    return 180 - math.degrees(math.acos(max(-1, min(1, (u * u + v * v - w * w) / (2 * u * v))))) if u and v else 0


def straight(way):
    """Without the corners no airliner flies far from an airport. Where GPS is jammed one seems to stand still or to
    leap back, and two flights put together do not quite meet: the shorter side of such a corner goes."""
    ends = xyz(*way[0][1]), xyz(*way[-1][1])
    while True:
        short = fewer(way, 15, 24)
        line = [xyz(*point) for _, point in short]
        corners = [(turned(*line[i - 1:i + 2]), i) for i in range(1, len(line) - 1) if min(km(line[i], end) for end in ends) > 300]
        sharp, i = max(corners, default=(0, 0))
        if sharp < 75:
            return way
        (before, _), (at, _), (after, _) = short[i - 1:i + 2]
        left = km(line[i - 1], line[i]) < km(line[i], line[i + 1])
        way = [fix for fix in way if not (before < fix[0] <= at if left else at <= fix[0] < after)]


def airline(flight):
    """The airline a ticket names, or the callsign's letters where none sells tickets under it."""
    return times.CARRIERS.get(flight["call"][:3], flight["call"][:3])


def read(flights, parts, rnd, days, least=20):
    """One flight of each of those days, where its way can be had: whose it was, and the way."""
    for day in days:
        flight = rnd.choice([flight for flight in flights if flight["at"][0][0] == day])
        for _ in range(2):
            try:
                way = track(flight, parts)
                break
            except (OSError, ValueError, KeyError, EOFError):
                way = []
        if len(way) > least:
            yield airline(flight), way


def days_of(flights):
    return sorted({flight["at"][0][0] for flight in flights})


def shuffled(days, rnd):
    return rnd.sample(days, len(days))


def shape(ways):
    """One way for all of them: the one the others are closest to, its holes filled. Three ways at least."""
    lines = [line_of(way) for way in ways]
    apart = [[0.0] * len(lines) for _ in lines]
    for i, j in itertools.combinations(range(len(lines)), 2):
        apart[i][j] = apart[j][i] = between(lines[i], lines[j])
    middle = [statistics.median(row[:i] + row[i + 1:]) for i, row in enumerate(apart)]
    # Of two as good the one with less unheard.
    best = min(range(len(ways)), key=lambda i: middle[i] + sum(hole[2] for hole in unheard(ways[i])) / 10)
    return straight(filled(ways[best], [other for i, (other, away) in enumerate(zip(ways, apart[best])) if i != best and away < SAME]))


def widest(way):
    return max((hole[2] for hole in unheard(way)), default=0)


def told(way, ways):
    """What the file says of a way, and of how the others lie to it. None: too much of it is guessed."""
    line, holes, short = line_of(way), unheard(way), fewer(way, 15, 24)
    long = sum(km(xyz(*a[1]), xyz(*b[1])) for a, b in zip(short, short[1:]))
    if widest(way) > 0.6 * long:
        return None
    away = sorted(between(line, line_of(other)) for other in ways)
    def share(at):
        return round(at / way[-1][0] * 1000)
    # The nearest of them is the one it was made from.
    return {"days": len(ways), "same": sum(far < SAME for far in away), "apart": round(statistics.median(away[1:])), "distance": round(long),
            "gaps": [[share(a), share(b), round(wide)] for a, b, wide in holes], "way": [[round(lng, 2), round(lat, 2), share(at)] for at, (lng, lat) in short]}


def gathered(flights, parts, rnd):
    """Ways of some of their days, and the one for all of them. None where there is nothing to tell."""
    days, ways = shuffled(days_of(flights), rnd), []
    while days:
        ways += read(flights, parts, rnd, days[:MOST])
        days = days[MOST:]
        if len(ways) >= 3:
            way = shape([way for _, way in ways])
            # More days are read where these leave much unheard, and only there.
            if not days or widest(way) < 1000 or len(ways) >= 3 * MOST:
                return (ways, way) if told(way, [way for _, way in ways]) else None
    return None


def usual(flights, lone, parts, rnd):
    """The ways of one route: under "" the one most fly, under an airline's code its own, or None where it flies another
    and too little is known of that. Empty where there is nothing to tell. Those heard at one end only (`lone`) speak
    where too few were heard at both."""
    found = gathered(flights, parts, rnd) or lone and gathered([*flights, *lone], parts, rnd)
    if not found:
        return {}
    (ways, way), by = found, {}
    for flight in [*flights, *lone]:
        by.setdefault(airline(flight), ([], []))[flight["off"] is None or flight["on"] is None].append(flight)
    by = {name: whole if len(days_of(whole)) >= 3 else whole + half for name, (whole, half) in by.items()}
    line, others = line_of(way), {}
    for name, own in by.items() if len(by) > 1 else ():
        mine, days = [way for whose, way in ways if whose == name], shuffled(days_of(own), rnd)
        def elsewhere():
            return 2 * sum(between(line, line_of(way)) >= SAME for way in mine) > len(mine)
        if len(mine) < 2:
            # Ten fixes, an hour or so, are enough to see where it turns to.
            mine = [way for _, way in itertools.islice(read(own, parts, rnd, days, 10), 2)]
        if mine and elsewhere():
            # Another way, as it seems: then by more of its days.
            if len(mine) < MOST:
                mine = [way for _, way in itertools.islice(read(own, parts, rnd, days, 10), MOST)]
            if elsewhere():
                others[name] = told(shape(mine), mine) if len(mine) >= 3 else None
    if others:
        rest = [way for whose, way in ways if whose not in others]
        if len(rest) >= 3:
            ways, way = [("", way) for way in rest], shape(rest)
    return {"": told(way, [way for _, way in ways]), **others}


def main():
    path, most = sys.argv[1] if len(sys.argv) > 1 else "ways.json.gz", int(sys.argv[2]) if len(sys.argv) > 2 else 8000
    today = datetime.datetime.now(datetime.timezone.utc).date()
    parts, routes, lone = flown([str(today - datetime.timedelta(days=back)) for back in range(DAYS, 0, -1)], timetable())
    long = {route: [*routes[route], *lone[route]] for route in {*routes, *lone} if all(code in find.AIRPORTS for code in route) and km(*(xyz(*find.AIRPORTS[code][:2]) for code in route)) >= LONG}
    chosen = sorted((route for route in long if len(days_of(long[route])) >= 3), key=lambda route: (-len(long[route]), route))[:most]
    print(f"{len(parts)} days, {len(long)} long routes, the {len(chosen)} most flown", flush=True)
    with concurrent.futures.ProcessPoolExecutor(6 * (os.cpu_count() or 2)) as pool:
        found = dict(zip(chosen, pool.map(usual, [routes[route] for route in chosen], [lone[route] for route in chosen], itertools.repeat(parts), [random.Random("".join(route)) for route in chosen], chunksize=8)))
    ways = {"".join(route) + (name and f" {name}"): way for route, told_of in sorted(found.items()) if told_of.get("") for name, way in sorted(told_of.items()) if name in ("", *times.AIRLINES)}
    print(len(ways), "ways;", sum(bool(told_of.get("")) for told_of in found.values()), "routes,", sum(len(told_of) > 1 for told_of in found.values()), "with an airline that goes another way")
    with open(path, "wb") as out:
        out.write(gzip.compress(json.dumps({"asOf": max(parts), "from": min(parts), "routes": len(ways), "ways": ways}, separators=(",", ":")).encode(), 9, mtime=0))
    # Where the archive could not be read, last week's stay.
    return 0 if len(ways) > len(chosen) / 2 else 1


if __name__ == "__main__":
    sys.exit(main())
