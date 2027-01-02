#!/usr/bin/env python3
"""The way long routes are usually flown, worked out from the last weeks.

    python3 ways.py [ways.json.gz] [how many routes]

A great circle says little of a flight of ten thousand kilometres: it goes round
closed countries, along the wind and down the ocean's tracks of that day. So for
every route of 3000 km or more some flights of different days are read out of
adsb.lol's archive. The one the others flew closest to stands for all; where nobody
heard it, others that went the same way fill in what was heard of them.

What it writes is gzipped JSON:

    { asOf, from, routes, ways: { "HKGLHR": { days, same, apart, distance, gaps, way } } }

way    [longitude, latitude, share], the first at the airport it leaves and the last
       at the one it reaches. share: how much of its time in the air is over, in
       thousandths. Between two points it flies a great circle, nowhere more than
       some 15 km from where it was heard.
routes how many there are in ways: fewer, and the file did not come whole.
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

LONG, DAYS, MOST, HOLE, SAME = 3000, 28, 6, 20 * 60, 500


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


def flown(days):
    """Every flight of those days heard at both ends, by route. One over midnight is put together of its two halves."""
    parts, routes, halves = {}, collections.defaultdict(list), {}
    for day in days:
        found = find.contents(day)
        if not found:
            halves = {}
            continue
        parts[day], rows = found
        for row in rows:
            if row["off"] is None and (row["hex"], row["call"]) in halves:
                first = halves[row["hex"], row["call"]]
                if 3600 < row["on"] - first["off"] < 20 * 3600:
                    routes[first["from"], row["to"]].append({**first, "to": row["to"], "on": row["on"], "at": first["at"] + row["at"]})
            elif row["off"] and row["on"]:
                routes[row["from"], row["to"]].append(row)
        halves = {(row["hex"], row["call"]): row for row in rows if row["off"] and not row["on"]}
    return parts, routes


def track(flight, parts):
    """Its fixes, one in two minutes: seconds since it left, and where. The airports stand at both ends."""
    out, last = [(0, find.AIRPORTS[flight["from"]][:2])], None
    for at, lng, lat, *_ in find.way(flight, parts):
        here = xyz(lng, lat)
        # A fix no aircraft could have reached since the last one is somebody's mistake.
        if at <= flight["off"] or at >= flight["on"] or last and (at - last[0] < 120 or km(here, last[1]) > 40 + (at - last[0]) * 0.36):
            continue
        out.append((at - flight["off"], (lng, lat)))
        last = at, here
    out.append((flight["on"] - flight["off"], find.AIRPORTS[flight["to"]][:2]))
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
        piece = min(pieces(way[i], way[i + 1], others), key=left, default=None)
        if piece and left(piece) < hole[2] - 200:
            way = way[:i + 1] + piece + way[i + 1:]
        else:
            done.add(hole[0])


def usual(flights, parts, rnd):
    """The way of one route, or why there is none."""
    by_day = collections.defaultdict(list)
    for flight in flights:
        by_day[flight["at"][0][0]].append(flight)
    days, whole = rnd.sample(sorted(by_day), len(by_day)), []
    while True:
        for day in days[:MOST]:
            try:
                way = track(rnd.choice(by_day[day]), parts)
            except (OSError, ValueError, KeyError, EOFError):
                continue
            if len(way) > 20:
                whole.append(way)
        days = days[MOST:]
        if len(whole) < 3:
            if days:
                continue
            return "heard on fewer than three days"
        lines = [line_of(way) for way in whole]
        apart = [[0.0] * len(lines) for _ in lines]
        for i, j in itertools.combinations(range(len(lines)), 2):
            apart[i][j] = apart[j][i] = between(lines[i], lines[j])
        middle = [statistics.median(row[:i] + row[i + 1:]) for i, row in enumerate(apart)]
        # Of two as good the one with less unheard.
        best = min(range(len(whole)), key=lambda i: middle[i] + sum(hole[2] for hole in unheard(whole[i])) / 10)
        way = filled(whole[best], [other for i, (other, away) in enumerate(zip(whole, apart[best])) if i != best and away < SAME])
        widest = max((hole[2] for hole in unheard(way)), default=0)
        # More days are read where these leave much unheard, and only there.
        if widest < 1000 or not days or len(whole) >= 3 * MOST:
            break
    if widest > 0.6 * sum(km(xyz(*a[1]), xyz(*b[1])) for a, b in zip(way, way[1:])):
        return "mostly unheard"
    holes, line, way = unheard(way), line_of(way), fewer(way, 15, 24)
    def share(at):
        return round(at / way[-1][0] * 1000)
    away = [0 if i == best else between(line, other) for i, other in enumerate(lines)]
    return {"days": len(whole), "same": sum(far < SAME for far in away), "apart": round(statistics.median(away[:best] + away[best + 1:])),
            "distance": round(sum(km(xyz(*a[1]), xyz(*b[1])) for a, b in zip(way, way[1:]))),
            "gaps": [[share(a), share(b), round(wide)] for a, b, wide in holes], "way": [[round(lng, 2), round(lat, 2), share(at)] for at, (lng, lat) in way]}


def main():
    path, most = sys.argv[1] if len(sys.argv) > 1 else "ways.json.gz", int(sys.argv[2]) if len(sys.argv) > 2 else 6000
    today = datetime.datetime.now(datetime.timezone.utc).date()
    parts, routes = flown([str(today - datetime.timedelta(days=back)) for back in range(DAYS, 0, -1)])
    long = {route: flights for route, flights in routes.items() if all(code in find.AIRPORTS for code in route) and km(*(xyz(*find.AIRPORTS[code][:2]) for code in route)) >= LONG}
    chosen = sorted(long, key=lambda route: (-len(long[route]), route))[:most]
    print(f"{len(parts)} days, {len(long)} long routes, the {len(chosen)} most flown", flush=True)
    with concurrent.futures.ThreadPoolExecutor(12) as pool:
        found = dict(zip(chosen, pool.map(lambda route: usual(long[route], parts, random.Random("".join(route))), chosen)))
    ways = {"".join(route): way for route, way in sorted(found.items()) if isinstance(way, dict)}
    print(len(ways), "ways;", collections.Counter(why for why in found.values() if isinstance(why, str)))
    with open(path, "wb") as out:
        out.write(gzip.compress(json.dumps({"asOf": max(parts), "from": min(parts), "routes": len(ways), "ways": ways}, separators=(",", ":")).encode(), 9, mtime=0))
    # Where the archive could not be read, last week's stay.
    return 0 if len(ways) > len(chosen) / 2 else 1


if __name__ == "__main__":
    sys.exit(main())
