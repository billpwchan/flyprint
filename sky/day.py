#!/usr/bin/env python3
"""Every airline flight heard on one day, from adsb.lol's open archive.

adsb.lol publishes what its receivers heard of every aircraft, a day at a time
(github.com/adsblol/globe_history_<year>, ODbL 1.0). A day is two to four
gigabytes; it is read as it comes down and never kept. What stays is one row a
flight: callsign, registration, type, and at each end the airport and the
minute, where a receiver was near enough to hear it.

    python3 day.py 2026-12-24 [folder]

Two things come of it, in [folder]. `sky/2026/2026-12-24.sky` is the day's table
of contents: every flight in the world that was heard, by airport, and where in
the archive the way each took lies, so that one path is had by asking for its
few kilobytes and not for the day. See write_sky. `heard.sqlite` gathers the
days one after another, for questions about many of them.

Leaves with 3 where the archive has no such day. A day is UTC's, so a flight over midnight comes as two rows, one on each day;
whoever reads them puts them together. Nothing here is about a passenger.
"""
import datetime
import gzip
import http.client
import io
import json
import math
import multiprocessing
import os
import re
import sqlite3
import struct
import sys
import tarfile
import threading
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
STORE = os.environ.get("HEARD_DIR", "heard")
FEET = 0.3048
AIRLINE = re.compile(r"^[A-Z]{3}\d[A-Z0-9]{0,4}$")

# ---------------------------------------------------------------- airports
AIRPORTS, GRID = {}, {}
FEWEST = 5000  # aircraft: no day has fewer
PAUSE = 1  # seconds before the first new try, doubled each time


def load_airports():
    """The airports airlines fly to, with how high they lie in feet, in one-degree boxes."""
    with open(os.path.join(HERE, "airports.json"), encoding="utf8") as places:
        table = json.load(places)
    for code, (lng, lat, feet, *_) in table.items():
        AIRPORTS[code] = (lng, lat, float(feet))
        GRID.setdefault((math.floor(lat), math.floor(lng)), []).append(code)


def km(lng1, lat1, lng2, lat2):
    east = ((lng2 - lng1 + 540) % 360 - 180) * math.cos(math.radians((lat1 + lat2) / 2))
    return math.hypot(east, lat2 - lat1) * 111.2


def near(lng, lat, reach):
    best, least = None, reach
    for y in range(math.floor(lat) - 1, math.floor(lat) + 2):
        for x in range(math.floor(lng) - 1, math.floor(lng) + 2):
            for code in GRID.get((y, (x + 180) % 360 - 180), ()):
                away = km(lng, lat, *AIRPORTS[code][:2])
                if away < least:
                    best, least = code, away
    return best, least


# ---------------------------------------------------------------- one aircraft
def end_of(points, index, step):
    """The airport at one end of a flight and the minute its wheels left it or
    met it. step 1 looks from the start, -1 from the end."""
    count = len(points)
    first = index
    # Heard on the ground there: the last such fix before it is in the air.
    ground = None
    at = index
    while 0 <= at < count and points[at][3] == "ground":
        ground = at
        at += step
    if ground is not None and 0 <= at < count:
        t, lat, lng = points[ground][:3]
        code, _ = near(lng, lat, 8)
        if code:
            gap = abs(points[at][0] - t)
            wheels = points[at][0] if gap > 90 else (t + points[at][0]) / 2
            return code, wheels, points[first][0], 2
    # Not on the ground, but low and close.
    at = index
    while 0 <= at < count and not isinstance(points[at][3], (int, float)):
        at += step
    if not 0 <= at < count:
        return None
    t, lat, lng, alt = points[at][:4]
    code, away = near(lng, lat, 60)
    if not code:
        return None
    above = max(0.0, (alt - AIRPORTS[code][2]) * FEET)
    if above > 2400 or away > 6 + above / 1000 * 27:
        return None
    # It has to go up from here, or come down to it.
    later = at + step * 6
    if 0 <= later < count and isinstance(points[later][3], (int, float)) and points[later][3] < alt - 200:
        return None
    # Some eleven metres a second up, and four down.
    return code, t - step * above / (11 if step == 1 else 4), None, 1


def stops(part):
    """A flight, or two where it went down unheard between: it came back to where it left, or took far longer than
    the way is, with a long silence in it."""
    quiet = max(range(1, len(part)), key=lambda at: part[at][0] - part[at - 1][0]) if len(part) > 10 else 0
    if not quiet or part[quiet][0] - part[quiet - 1][0] < 2700:
        return [part]
    start, stop = end_of(part, 0, 1), end_of(part, len(part) - 1, -1)
    if not start or not stop:
        return [part]
    hours, away = (stop[1] - start[1]) / 3600, km(*AIRPORTS[start[0]][:2], *AIRPORTS[stop[0]][:2])
    return [part[:quiet], part[quiet:]] if start[0] == stop[0] or away / max(hours, 0.1) < 350 and hours > 3 else [part]


def flights_in(job):
    blob, place, size = job
    try:
        data = json.loads(gzip.decompress(blob) if blob[:2] == b"\x1f\x8b" else blob)
    except Exception:
        return []
    base, trace = data.get("timestamp"), data.get("trace") or []
    if not base or len(trace) < 5 or data.get("dbFlags", 0) & 1:
        return []
    # Cut where one flight ends and the next begins. The new callsign may come some minutes after the silence it
    # changed in: the cut is at the silence.
    parts, part, call, silence = [], [], "", None
    before = None
    for item in trace:
        said = (item[8] or {}).get("flight", "").strip() if item[8] else ""
        gap = item[0] - before if before is not None else 0
        turned = said and call and said != call
        if part and gap > 2700:
            silence = len(part)
        if part and item[6] & 2:
            parts.append(part)
            part, call, silence = [], "", None
        elif part and turned and silence and (silence == len(part) or item[0] - part[silence][0] < 1800):
            parts.append(part[:silence])
            part, call, silence = [(*point[:5], "") for point in part[silence:]], "", None
        if said:
            call = said
        part.append((item[0], item[1], item[2], item[3], item[4], call))
        before = item[0]
    if part:
        parts.append(part)
    out = []
    for part in [piece for part in parts for piece in stops(part)]:
        air = [point for point in part if isinstance(point[3], (int, float))]
        if len(air) < 5 or max(point[3] for point in air) < 4000:
            continue
        calls = {}
        for point in air:
            if point[5]:
                calls[point[5]] = calls.get(point[5], 0) + 1
        if not calls:
            continue
        name = max(calls, key=calls.get)
        if not AIRLINE.match(name):
            continue
        start, stop = end_of(part, 0, 1), end_of(part, len(part) - 1, -1)
        first, last = air[0], air[-1]
        whole = lambda at: None if at is None else int(base + at)
        out.append((
            data.get("icao", ""), data.get("r") or "", data.get("t") or "", name,
            start[0] if start else None, whole(start[1]) if start else None, whole(start[2]) if start else None, start[3] if start else 0,
            stop[0] if stop else None, whole(stop[1]) if stop else None, whole(stop[2]) if stop else None, stop[3] if stop else 0,
            whole(first[0]), round(first[1], 3), round(first[2], 3), int(first[3]),
            whole(last[0]), round(last[1], 3), round(last[2], 3), int(last[3]), place, size,
        ))
    return out


# ---------------------------------------------------------------- one day
def assets_of(url):
    """The files of one release, or none where there is no such release. Being told to wait is not a no."""
    token = os.environ.get("GH_TOKEN")
    asked = urllib.request.Request(url, headers={"authorization": f"Bearer {token}"} if token else {})
    for wait in (5, 60, 300, 900, 0):
        try:
            return json.load(urllib.request.urlopen(asked, timeout=30))["assets"]
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return []
            said = error
        except OSError as error:
            said = error
        if wait:
            time.sleep(wait)
    raise SystemExit(f"{url}: {said}")


def copies_of(day):
    """Every copy of the day there is, the fullest first: they keep two, and one
    release may hold a day twice, whole and in pieces, from two tries. A copy
    whose pieces are not of one try breaks off at the seam; then the next will do."""
    dotted, copies = day.replace("-", "."), []
    # Its own year first: whoever asks for many days is counted by the question.
    for year in (day[:4], str(int(day[:4]) + 1), str(int(day[:4]) - 1)):
        # The first weeks were called a test, and some had more than one try.
        for copy in ("prod", "staging") if day > "2023-04-01" else ("prod", "staging", "test"):
            for turn in ("-0", "-0tmp") if day > "2023-04-01" else ("-0", "-1", "-2"):
                url = f"https://api.github.com/repos/adsblol/globe_history_{year}/releases/tags/v{dotted}-planes-readsb-{copy}{turn}"
                copies += tries_in(assets_of(url))
        if copies:
            break
    ordered = []
    while copies:
        best = copies[0]
        for other in copies[1:]:
            if other[0] > best[0] * 1.02:
                best = other
        copies.remove(best)
        ordered.append(best)
    return ordered


def tries_in(assets):
    laid = sorted((item["browser_download_url"], item["size"]) for item in assets if ".tar" in item["name"] and item["size"])
    whole, pieces = [part for part in laid if part[0].endswith(".tar")], [part for part in laid if not part[0].endswith(".tar")]
    return [(sum(size for _, size in parts), parts) for parts in (whole, pieces) if parts]


COLUMNS = "hex, tail, type, call, origin, off, out_, origin_sure, destination, on_, in_, destination_sure, first, first_lat, first_lng, first_alt, last, last_lat, last_lng, last_alt, place, size"


def open_store(path):
    db = sqlite3.connect(path, timeout=120)
    db.executescript(f"""PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS heard (day TEXT NOT NULL, {', '.join(name.strip() for name in COLUMNS.split(','))});
      CREATE INDEX IF NOT EXISTS heard_day ON heard(day, hex);
      CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, bytes INTEGER, aircraft INTEGER, flights INTEGER, seconds INTEGER, at INTEGER);""")
    # A store from before the places were kept.
    if "place" not in {row[1] for row in db.execute("PRAGMA table_info(heard)")}:
        db.executescript("ALTER TABLE heard ADD COLUMN place; ALTER TABLE heard ADD COLUMN size;")
    return db


class Laid(io.RawIOBase):
    """The parts laid end to end, taken up again at the same byte where a connection broke off or fell silent."""

    def __init__(self, parts):
        self.parts, self.at, self.answer, self.failed = list(parts), 0, None, 0

    def readable(self):
        return True

    def readinto(self, into):
        while self.parts:
            url, size = self.parts[0]
            if self.at == size:
                self.parts, self.at, self.answer = self.parts[1:], 0, None
                continue
            said = "broken off"
            try:
                if self.answer is None:
                    self.answer = urllib.request.urlopen(urllib.request.Request(url, headers={"range": f"bytes={self.at}-"}), timeout=60)
                    if self.at and self.answer.status != 206:
                        raise OSError("cannot be taken up in the middle")
                got = self.answer.readinto(memoryview(into)[:size - self.at])
                if got:
                    self.at, self.failed = self.at + got, 0
                    return got
            except (OSError, http.client.HTTPException) as error:
                said = error
            self.answer, self.failed = None, self.failed + 1
            if self.failed > 6:
                raise OSError(f"{url} at {self.at}: {said}")
            time.sleep(PAUSE * 2 ** self.failed)
        return 0


def blobs(archive, room):
    # No more in hand than the workers can keep up with: a day does not fit in memory.
    for member in archive:
        if member.isfile() and "/trace_full_" in member.name:
            if not room.acquire(timeout=600):
                raise OSError("nobody is taking them any more")
            yield archive.extractfile(member).read(), member.offset_data, member.size


def write_sky(folder, day, parts, rows):
    """The day's table of contents. Four bytes say how long its head is; the
    head, gzipped JSON, names the archive's parts with their sizes and, for
    each airport, where its block begins after the head and how long it is. A
    block is gzipped JSON, one row a flight: callsign, address, registration,
    type, origin, wheels off, destination, wheels on (seconds into the day, null
    where nobody heard), and where its aircraft lies in the parts laid end to
    end. A flight is under the airport it left, or, where that was not heard,
    under the one it reached."""
    midnight = int(datetime.datetime.fromisoformat(day + "T00:00:00+00:00").timestamp())
    since = lambda at: None if at is None else at - midnight
    blocks = {}
    for row in rows:
        hexed, tail, kind, call, origin, off, _, _, destination, on = row[:10]
        if origin or destination:
            blocks.setdefault(origin or destination, []).append([call, hexed, tail, kind, origin, since(off), destination, since(on), row[-2], row[-1]])
    head, body, at = {}, [], 0
    for code in sorted(blocks):
        block = gzip.compress(json.dumps(sorted(blocks[code], key=lambda row: (row[0], row[8])), separators=(",", ":")).encode(), 9, mtime=0)
        head[code] = [at, len(block)]
        body.append(block)
        at += len(block)
    top = gzip.compress(json.dumps({"day": day, "parts": parts, "airports": head}, separators=(",", ":")).encode(), 9, mtime=0)
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, f"{day}.sky")
    with open(path + ".partial", "wb") as out:
        out.write(struct.pack(">I", len(top)) + top + b"".join(body))
    os.replace(path + ".partial", path)
    return os.path.getsize(path)


def read_copy(parts):
    """How many aircraft are in it, every flight they made, and whether it goes on to its end."""
    aircraft, rows, unread = 0, [], False
    workers = int(os.environ.get("HEARD_WORKERS", "8"))
    with multiprocessing.get_context("fork").Pool(workers) as pool, tarfile.open(fileobj=io.BufferedReader(Laid(parts), 1 << 20), mode="r|", bufsize=1 << 20) as archive:
        room = threading.BoundedSemaphore(workers * 64)
        for found_here in pool.imap_unordered(flights_in, blobs(archive, room), chunksize=8):
            room.release()
            aircraft += 1
            rows.extend(found_here)
        # An archive that makes no sense half way looks to tarfile like one that ends there.
        while more := archive.fileobj.read(1 << 20):
            unread = unread or bool(more.strip(b"\0"))
    return aircraft, rows, not unread and aircraft >= FEWEST


def main():
    day = sys.argv[1]
    folder = sys.argv[2] if len(sys.argv) > 2 else STORE
    os.makedirs(folder, exist_ok=True)
    load_airports()
    db = open_store(os.path.join(folder, "heard.sqlite"))
    if db.execute("SELECT 1 FROM days WHERE day = ?", (day,)).fetchone() and os.path.exists(os.path.join(folder, "sky", day[:4], f"{day}.sky")):
        print(f"{day} is here already")
        return
    copies = copies_of(day)
    if not copies:
        print(f"{day}: not in the archive, or not yet")
        raise SystemExit(3)
    for size, parts in copies:
        began = time.time()
        aircraft, rows, whole = read_copy(parts)
        if whole:
            break
        print(f"{day}: {parts[0][0].rsplit('/', 1)[1]} is cut short after {aircraft} aircraft", flush=True)
    else:
        raise SystemExit(f"{day}: no copy of it is whole")
    kept = write_sky(os.path.join(folder, "sky", day[:4]), day, parts, rows)
    with db:
        db.execute("DELETE FROM heard WHERE day = ?", (day,))
        db.executemany(f"INSERT INTO heard (day, {COLUMNS}) VALUES ({', '.join('?' * (len(COLUMNS.split(',')) + 1))})", [(day, *row) for row in rows])
        db.execute("INSERT OR REPLACE INTO days VALUES (?, ?, ?, ?, ?, ?)", (day, size, aircraft, len(rows), int(time.time() - began), int(time.time())))
    print(f"{day}: {len(rows)} flights of {aircraft} aircraft from {size / 1e9:.1f} GB in {time.time() - began:.0f} s, contents {kept / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
