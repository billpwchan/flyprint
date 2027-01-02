#!/usr/bin/env python3
"""Where each flight number went on each day of a month, out of the daily tables of contents (day.py, month.py).

    python3 went.py 2024-06 <folder with the .sky files of its days, and of the day before and after> [folder]

Somebody knows their flight's number and its day, and the daily files are laid out by airport. This is the way in:
one file a month, <month>.sky, in the release `sky/numbers`:

    4 bytes   how long the head is, big-endian
    head      gzipped JSON: { month, days, sizes: [size of block 0, of block 1, …] }
    blocks    gzipped JSON, one after another

Block n holds the callsigns whose digits leave n when divided by 500, whoever flew them:
{ "4270": [["ENY", "MEM", "PHL", 24577], …] }: the letters, from, to, and the days it did, the lowest bit for the
first of the month, by the calendar of the airport it left. from or to is null where nobody heard that end; such a
flight's day is that of the other end. Only airlines that sell under a code of two letters are in it (airlines.json). `days` has the bits of the days there is a file of. Callsigns with letters
behind the digits are no flight numbers, and are left out.
"""
import collections
import datetime
import gzip
import json
import os
import re
import struct
import sys
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__))
BLOCKS, LONGEST = 500, 20 * 3600
NUMBER = re.compile(r"([A-Z]{3})0*([1-9]\d{0,3})")
with open(os.path.join(HERE, "airports.json"), encoding="utf8") as places:
    ZONES = {code: place[3] for code, place in json.load(places).items()}
with open(os.path.join(HERE, "airlines.json"), encoding="utf8") as lines:
    AIRLINES = {three for threes in json.load(lines).values() for three in threes}


def rows_of(path):
    """Every flight of a day's file."""
    with open(path, "rb") as file:
        whole = file.read()
    begins = 4 + struct.unpack(">I", whole[:4])[0]
    for at, size in json.loads(gzip.decompress(whole[4:begins]))["airports"].values():
        yield from json.loads(gzip.decompress(whole[begins + at:begins + at + size]))


def joined(flights):
    """[letters, digits, aircraft, from, off, to, on] …, where one that was in the air at midnight UTC, or over an ocean, is one again."""
    whole, left, landed = [], collections.defaultdict(list), collections.defaultdict(list)
    for one in flights:
        (whole if one[3] and one[5] else left[one[0], one[1], one[2]] if one[3] else landed[one[0], one[1], one[2]]).append(one)
    for key, all in left.items():
        down = sorted(landed.pop(key, []), key=lambda one: one[6])
        for one in sorted(all, key=lambda one: one[4], reverse=True):
            met = next((other for other in down if one[4] < other[6] < one[4] + LONGEST), None)
            if met and met[5] != one[3]:
                down.remove(met)
                one = [*one[:5], met[5], met[6]]
            whole.append(one)
        whole.extend(down)
    for down in landed.values():
        whole.extend(down)
    return whole


def made(month, folder):
    """The head's days and the blocks of a month."""
    year, number = (int(part) for part in month.split("-"))
    first = datetime.date(year, number, 1)
    long = (datetime.date(year + number // 12, number % 12 + 1, 1) - first).days
    days, flights = 0, []
    for index in range(-1, long + 1):
        day = first + datetime.timedelta(days=index)
        path = os.path.join(folder, f"{day}.sky")
        if not os.path.exists(path):
            continue
        if 0 <= index < long:
            days |= 1 << index
        midnight = int(datetime.datetime.combine(day, datetime.time(), datetime.timezone.utc).timestamp())
        for call, aircraft, _, _, origin, off, destination, on, *_ in rows_of(path):
            said = NUMBER.fullmatch(call)
            if said and said[1] in AIRLINES and origin != destination:
                flights.append([said[1], said[2], aircraft, origin if off is not None else None, None if off is None else midnight + off, destination if on is not None else None, None if on is None else midnight + on])
    ahead = {}

    def day_at(code, at):
        """Which day of the month it was there; of the clock's offset one a day is enough."""
        key = code, at // 86400
        if key not in ahead:
            ahead[key] = round(datetime.datetime.fromtimestamp(at, ZoneInfo(ZONES[code])).utcoffset().total_seconds())
        return (at + ahead[key]) // 86400 - (first - datetime.date(1970, 1, 1)).days

    went = collections.defaultdict(lambda: collections.defaultdict(int))
    for letters, digits, _, origin, off, destination, on in joined(flights):
        code, at = (origin, off) if origin else (destination, on)
        if code in ZONES and 0 <= (index := day_at(code, at)) < long:
            went[digits][letters, origin, destination] |= 1 << index
    blocks = [{} for _ in range(BLOCKS)]
    for digits in sorted(went, key=int):
        blocks[int(digits) % BLOCKS][digits] = [[*key, mask] for key, mask in sorted(went[digits].items(), key=lambda one: (one[0][0], -bin(one[1]).count("1"), one[0][1] or "", one[0][2] or ""))]
    return days, blocks


def write(path, month, days, blocks):
    pack = lambda value: gzip.compress(json.dumps(value, separators=(",", ":")).encode(), 9, mtime=0)
    packed = [pack(block) if block else b"" for block in blocks]
    head = pack({"month": month, "days": days, "sizes": [len(block) for block in packed]})
    with open(path + ".new", "wb") as out:
        out.write(struct.pack(">I", len(head)) + head + b"".join(packed))
    os.replace(path + ".new", path)
    return os.path.getsize(path)


def main():
    month, folder, to = sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "."
    days, blocks = made(month, folder)
    if not days:
        print(f"{month}: no day of it is there")
        return 3
    os.makedirs(to, exist_ok=True)
    size = write(os.path.join(to, f"{month}.sky"), month, days, blocks)
    print(f"{month}: {bin(days).count('1')} days, {sum(map(len, blocks))} numbers, {sum(len(rows) for block in blocks for rows in block.values())} ways, {size / 1e6:.1f} MB, a block {max(len(gzip.compress(json.dumps(block).encode())) for block in blocks) / 1e3:.1f} KB at most")
    return 0


if __name__ == "__main__":
    sys.exit(main())
