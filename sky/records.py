#!/usr/bin/env python3
"""Flights as governments keep them: every one, with what it was planned to do and what it did.

    python3 records.py us 2016-07 [folder]

Receivers have been heard since 2019. Before that, and beside them, some countries publish each flight
their airlines flew:

us   the Bureau of Transportation Statistics, every domestic flight of the larger airlines since October 1987
     (Airline On-Time Performance, transtats.bts.gov, a work of the United States government and in the public
     domain). Wheels and aircraft since 1995; before that, when it left its gate and reached the other.
br   the civil aviation agency ANAC, every flight of an airline within, to and from Brazil since January 2000
     (Voo Regular Ativo, www.gov.br/anac, open data). When it left its gate and reached the other, no aircraft;
     until some years ago many were written down without when they really went.

A month is one small file, <country>-<month>.sky, in the release `sky/records`:

    4 bytes   how long the head is, big-endian
    head      gzipped JSON: { country, month, from, airports: { "ATL": [at, [size of day 1, of day 2, …]] },
              numbers: [at, [size of day 1, …]], airlines, feeders }
    blocks    gzipped JSON, one after another

A block is what left one airport on one day, by its own calendar. Its rows:

    [number, to, plan out, plan in, out, off, on, in, tail, flown as, fate, came down at, type]

number is the airline's two letters and the digits, or its three where it never had two. The six times are minutes after 00:00 UTC of that date, null where nobody wrote them down. out and in are at the
gate, off and on are the wheels. fate: "" flown, or nobody said otherwise, "C" called off, "D" diverted; then `came down at` is where, unless it
got where it was going after all. `flown as` is the number of whoever flew it, where that is another airline. tail and
type are what fleet.py makes of the registration reported: American wrote the number on the nose until 2017, and where
that does not tell which aircraft it was, tail is "".
The block of a day under `numbers` tells where a number went: { "UA1741": "ABQDEN DENSFO" }.
airlines: whose numbers there are in it. feeders: airlines that fly for others, and whose passengers hold a ticket with the same digits under another name.
Before 2018 nobody wrote down whose.

An airport is under the code it has now, whatever it was called then (codes.json). Where it begins, `at` is counted from the end of the head; its days follow each other, and a day with nothing
is 0 long.
"""
import collections
import csv
import datetime
import gzip
import http.cookiejar
import io
import json
import os
import re
import struct
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fleet  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
AGENT = {"User-Agent": "flyprint-sky/1.0 (+https://github.com/billpwchan/flyprint; hello@flyprint.org)"}
with open(os.path.join(HERE, "codes.json"), encoding="utf8") as codes, open(os.path.join(HERE, "airlines.json"), encoding="utf8") as airlines:
    CODES, AIRLINES = json.load(codes), {letters: two for two, threes in json.load(airlines).items() for letters in threes}
ZONES = {code: zone for zone, all in CODES["zones"].items() for code in all.split()}
ICAO, NOW = CODES["icao"], CODES["now"]
with open(os.path.join(HERE, "fleet.json"), encoding="utf8") as known:
    AIRCRAFT = fleet.registered(json.load(known))
UTC = datetime.timezone.utc


def fetch(url, whole):
    """A file of theirs, taken up again where it broke off. False: there is none."""
    path = whole + ".part"
    for pause in (10, 60, 180, 600, None):
        have = os.path.getsize(path) if os.path.exists(path) else 0
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={**AGENT, **({"Range": f"bytes={have}-"} if have else {})}), timeout=90) as answer, open(path, "ab" if answer.status == 206 else "wb") as out:
                long = answer.headers.get("Content-Range", "").rpartition("/")[2] or answer.headers.get("Content-Length")
                while piece := answer.read(1 << 20):
                    out.write(piece)
            if long and os.path.getsize(path) < int(long):
                raise OSError("cut short")
            os.replace(path, whole)
            return True
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return False
            if pause is None:
                raise
        except OSError:
            if pause is None:
                raise
        time.sleep(pause)


def minutes(said):
    return round(float(said)) if said else None


def plus(at, more):
    return None if at is None or more is None else at + more


def since(day, local, zone):
    """A clock on a wall as minutes after 00:00 UTC of that date."""
    return round((local.replace(tzinfo=ZoneInfo(zone)).astimezone(UTC) - datetime.datetime.combine(day, datetime.time(), UTC)).total_seconds() / 60)


# ---- The United States
BTS = "https://transtats.bts.gov/PREZIP/On_Time_{}_{}.zip"
# The nineties are not among those files: there the form of the same page asks the database, and names the columns otherwise.
FORM = "https://www.transtats.bts.gov/DL_SelectFields.aspx?gnoyr_VQ=FGJ&QO_fu146_anzr=b0-gvzr"
COLUMNS = {"FL_DATE": "FlightDate", "OP_UNIQUE_CARRIER": "Reporting_Airline", "OP_CARRIER": "IATA_CODE_Reporting_Airline", "TAIL_NUM": "Tail_Number", "OP_CARRIER_FL_NUM": "Flight_Number_Reporting_Airline", "ORIGIN": "Origin", "DEST": "Dest", "CRS_DEP_TIME": "CRSDepTime", "DEP_TIME": "DepTime", "DEP_DELAY": "DepDelay", "TAXI_OUT": "TaxiOut", "TAXI_IN": "TaxiIn", "CANCELLED": "Cancelled", "DIVERTED": "Diverted", "CRS_ELAPSED_TIME": "CRSElapsedTime", "ACTUAL_ELAPSED_TIME": "ActualElapsedTime", "AIR_TIME": "AirTime"}
# They fly for the big airlines, under their names and numbers.
FEEDERS = ["9E", "9L", "AX", "C5", "CP", "DH", "EM", "EV", "G7", "KS", "MQ", "OH", "OO", "PT", "QX", "RP", "RU", "XE", "XJ", "YV", "YX", "ZW"]


def asked(year, number, whole):
    """The month out of the bureau's database, by the form on its page."""
    for pause in (30, 120, 600, None):
        try:
            browser = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
            browser.addheaders = list(AGENT.items())
            page = browser.open(FORM, timeout=90).read().decode("latin-1")
            fields = {name: re.search(f'name="{name}"[^>]*value="([^"]*)"', page)[1] for name in ("__VIEWSTATE", "__VIEWSTATEGENERATOR", "__EVENTVALIDATION")}
            fields |= {"cboGeography": "All", "cboYear": year, "cboPeriod": number, "btnDownload": "Download"} | dict.fromkeys(COLUMNS, "on")
            answer = browser.open(FORM, urllib.parse.urlencode(fields).encode(), timeout=600).read()
            if not zipfile.is_zipfile(io.BytesIO(answer)):
                raise OSError("no zip came")
            with open(whole + ".part", "wb") as out:
                out.write(answer)
            os.replace(whole + ".part", whole)
            return True
        except (OSError, TypeError):
            if pause is None:
                raise
        time.sleep(pause)


def states(month, folder):
    """Every flight of a month: its day, where it left, and its row."""
    year, number = (int(part) for part in month.split("-"))
    # Since 2018 they tell the ticket's airline as well as who flew it.
    sold = year >= 2018
    path = os.path.join(folder, f"us-{month}.zip")
    if not os.path.exists(path) and not (asked(year, number, path) if 1990 <= year <= 1999 else fetch(BTS.format("Marketing_Carrier_On_Time_Performance_Beginning_January_2018" if sold else "Reporting_Carrier_On_Time_Performance_1987_present", f"{year}_{number}"), path)):
        return
    with zipfile.ZipFile(path) as packed:
        name = next(name for name in packed.namelist() if name.endswith(".csv"))
        for row in csv.DictReader(io.TextIOWrapper(packed.open(name), encoding="latin-1")):
            if "FL_DATE" in row:
                row = {COLUMNS.get(name, name): said for name, said in row.items()}
                row["FlightDate"] = datetime.datetime.strptime(row["FlightDate"].split()[0], "%m/%d/%Y").date().isoformat()
            yield from state(row, sold)


def state(row, sold):
    origin, destination, tell = NOW.get(row["Origin"], row["Origin"]), NOW.get(row["Dest"], row["Dest"]), lambda name: (row.get(name) or "").strip()
    if origin not in ZONES or destination not in ZONES:
        yield None, origin if origin not in ZONES else destination, None
        return
    day = datetime.date.fromisoformat(row["FlightDate"])
    flew = (tell("IATA_Code_Operating_Airline") or tell("Operating_Airline"), tell("Flight_Number_Operating_Airline")) if sold else (tell("IATA_CODE_Reporting_Airline") or tell("Reporting_Airline"), tell("Flight_Number_Reporting_Airline"))
    own = (tell("IATA_Code_Marketing_Airline") or tell("Marketing_Airline_Network"), tell("Flight_Number_Marketing_Airline")) if sold else flew
    number, operated = (airline[:2] + str(int(digits)) if digits.isdigit() else "" for airline, digits in (own, flew))
    if not number or not tell("CRSDepTime"):
        return
    called_off, diverted = tell("Cancelled").startswith("1"), tell("Diverted").startswith("1")
    said = tell("CRSDepTime").zfill(4)
    plan = since(day, datetime.datetime.combine(day, datetime.time()) + datetime.timedelta(hours=int(said[:2]), minutes=int(said[2:])), ZONES[origin])
    due = plus(plan, minutes(tell("CRSElapsedTime")))
    out = None if called_off or not tell("DepTime") else plus(plan, minutes(tell("DepDelay")))
    off = plus(out, minutes(tell("TaxiOut")))
    on = plus(off, minutes(tell("AirTime")))
    home = plus(on, minutes(tell("TaxiIn")))
    home = plus(out, minutes(tell("ActualElapsedTime"))) if home is None else home
    down = ""
    if diverted:
        on, home = None, None
        if tell("DivReachedDest").startswith("1"):
            home = plus(out, minutes(tell("DivActualElapsedTime")))
        else:
            stops = [tell(f"Div{index}Airport") for index in range(1, 6)]
            down = next((NOW.get(stop, stop) for stop in reversed(stops) if stop), "")
    tail, kind = AIRCRAFT(flew[0][:2], tell("Tail_Number"), day)
    yield day, origin, [number, destination, plan, due, out, off, on, home, tail, operated if operated != number else "", "C" if called_off else "D" if diverted else "", down, kind]


# ---- Brazil
ANAC = "https://sistemas.anac.gov.br/dadosabertos/Voos%20e%20opera%C3%A7%C3%B5es%20a%C3%A9reas/Voo%20Regular%20Ativo%20%28VRA%29/{}/{:02d}%20-%20{}/VRA_{}{}.csv"
MONTHS = ["Janeiro", "Fevereiro", "Mar%C3%A7o", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"]
# Airlines of then whose letters no table of today has. TAM's own JJ became LA: it is under what it has now.
GONE = {"VRG": "RG", "VRN": "RG", "VSP": "VP", "RSL": "SL", "NES": "JH", "PTN": "P8", "WEB": "WJ", "RLE": "C7", "BRB": "7R", "PUA": "PU", "AZA": "AZ", "COA": "CO", "DSM": "4M", "LLB": "LB", "AUT": "AU", "RSU": "5L", "AWE": "US", "AEY": "I9", "BQB": "BQ", "TBA": "TR"}


def brazil(month, folder):
    """The months beside it as well: theirs go by Brasília's calendar, and a night out of Lisbon may lie in the next."""
    first = datetime.date.fromisoformat(month + "-01")
    for about in (first, first - datetime.timedelta(days=1), (first + datetime.timedelta(days=32)).replace(day=1)):
        path = os.path.join(folder, f"br-{about:%Y-%m}.csv")
        if not (os.path.exists(path) or fetch(ANAC.format(about.year, about.month, MONTHS[about.month - 1], about.year, about.month), path)):
            if about == first:
                return
            continue
        with open(path, encoding="utf-8-sig", newline="") as file:
            # The first line says when it was brought up to date.
            next(file)
            for row in csv.DictReader(file, delimiter=";"):
                # C, G and L carry cargo and mail.
                if row["Código Tipo Linha"] not in ("C", "G", "L"):
                    yield from brazilian(row)


def written(said):
    """2026-09-07 10:45:00, and in older years 01/07/2016 22:39."""
    for form in ("%Y-%m-%d %H:%M:%S", "%d/%m/%Y %H:%M"):
        try:
            return datetime.datetime.strptime(said, form)
        except ValueError:
            pass
    return None


def brazilian(row):
    origin, destination, airline = ICAO.get(row["ICAO Aeródromo Origem"]), ICAO.get(row["ICAO Aeródromo Destino"]), row["ICAO Empresa Aérea"]
    # One that never had two letters keeps its three.
    letters, digits = GONE.get(airline) or AIRLINES.get(airline) or airline, row["Número Voo"].strip()
    if not origin or not destination:
        yield None, row["ICAO Aeródromo Destino" if origin else "ICAO Aeródromo Origem"], None
        return
    times = [written(row[name]) for name in ("Partida Prevista", "Chegada Prevista", "Partida Real", "Chegada Real")]
    first = times[0] or times[2]
    if not first or not digits.isdigit() or origin == destination:
        return
    # Every clock is Brasília's, wherever the airport is.
    day = first.replace(tzinfo=ZoneInfo(BRASILIA)).astimezone(ZoneInfo(ZONES[origin])).date()
    plan, due, out, home = (since(day, at, BRASILIA) if at else None for at in times)
    # A date written wrong: nobody is a day late, or flies for one.
    if due is not None and plan is not None and not 0 < due - plan < 1440:
        due = None
    if out is not None and plan is not None and abs(out - plan) > 1440:
        out = home = None
    if out is not None and home is not None and not 0 < home - out < 1440:
        out = home = None
    called_off = row["Situação Voo"] == "CANCELADO"
    if called_off or row["Situação Voo"] != "REALIZADO":
        out = home = None
    if plan is None and out is None:
        return
    yield day, origin, [letters + str(int(digits)), destination, plan, due, out, None, None, home, "", "", "C" if called_off else "", "", ""]


BRASILIA = "America/Sao_Paulo"
COUNTRIES = {
    "us": (states, "1987-10", "US Bureau of Transportation Statistics, Airline On-Time Performance", FEEDERS),
    "br": (brazil, "2000-01", "ANAC (Brazil), Voo Regular Ativo", []),
}


def due(most, have, today):
    """What is not there yet and may be by now, the latest first, in parts of a dozen months."""
    months = []
    for country, (_, first, _, _) in COUNTRIES.items():
        at, all = datetime.date.fromisoformat(first + "-01"), []
        while at <= today - datetime.timedelta(days=45):
            all.append(f"{country}-{at:%Y-%m}")
            at = (at + datetime.timedelta(days=32)).replace(day=1)
        there = [month for month in all if month + ".sky" in have]
        months += [month for month in all if month not in there[:-2]]
    months = sorted(months, key=lambda month: month[3:], reverse=True)[:most]
    return [" ".join(months[index:index + 12]) for index in range(0, len(months), 12)]


def pack(value):
    return gzip.compress(json.dumps(value, separators=(",", ":")).encode(), 9, mtime=0)


def apart(flights):
    """No aircraft is in two places at once: where one is said to be, nobody knows which flight was really its, and neither keeps it. Returns how many lost theirs."""
    flew = collections.defaultdict(list)
    for days in flights.values():
        for day, rows in days.items():
            for row in rows:
                if row[8] and row[5] is not None and row[6] is not None:
                    flew[row[8]].append((day * 1440 + row[5], day * 1440 + row[6], row))
    wrong = {}
    for all in flew.values():
        all.sort(key=lambda one: one[:2])
        up = all[0]
        for one in all[1:]:
            if one[0] < up[1]:
                wrong[id(one[2])], wrong[id(up[2])] = one[2], up[2]
            up = max(up, one, key=lambda it: it[1])
    for row in wrong.values():
        row[8] = row[12] = ""
    return len(wrong)


def write(path, country, month, flights):
    """The file of a month, out of what left each airport on each day. Returns its size."""
    year, number = (int(part) for part in month.split("-"))
    long = (datetime.date(year + number // 12, number % 12 + 1, 1) - datetime.date(year, number, 1)).days
    blocks, at, airports, went = [], 0, {}, [collections.defaultdict(list) for _ in range(long)]
    def add(days):
        nonlocal at
        begins, sizes = at, []
        for rows in days:
            block = pack(rows) if rows else b""
            blocks.append(block)
            sizes.append(len(block))
            at += len(block)
        return [begins, sizes]
    for code in sorted(flights):
        days = [sorted(flights[code].get(day + 1, []), key=lambda row: (row[0], row[4] if row[2] is None else row[2])) for day in range(long)]
        for day, rows in enumerate(days):
            for row in rows:
                for number in filter(None, (row[0], row[9])):
                    if code + row[1] not in went[day][number]:
                        went[day][number].append(code + row[1])
        airports[code] = add(days)
    numbers = add([{number: " ".join(ends) for number, ends in sorted(day.items())} for day in went])
    _, _, source, feeders = COUNTRIES[country]
    lines = sorted({number.rstrip("0123456789") if len(number.rstrip("0123456789")) == 3 else number[:2] for day in went for number in day})
    head = pack({"country": country, "month": month, "from": source, "airports": airports, "numbers": numbers, "airlines": lines, "feeders": feeders})
    with open(path + ".new", "wb") as out:
        out.write(struct.pack(">I", len(head)) + head)
        out.writelines(blocks)
    os.replace(path + ".new", path)
    return os.path.getsize(path)


def main():
    if sys.argv[1] == "due":
        print("parts=" + json.dumps(due(int(sys.argv[2]), set(sys.stdin.read().split()), datetime.date.today())))
        return 0
    country, month, folder = sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "."
    flights, unknown, count, fates, wheels = collections.defaultdict(lambda: collections.defaultdict(list)), collections.Counter(), 0, collections.Counter(), 0
    os.makedirs(folder, exist_ok=True)
    with tempfile.TemporaryDirectory() as aside:
        # RECORDS: where what was fetched is kept for the next month; else nothing stays.
        for day, origin, row in COUNTRIES[country][0](month, os.environ.get("RECORDS", aside)):
            if not day:
                unknown[origin] += 1
                continue
            if f"{day:%Y-%m}" != month:
                continue
            flights[origin][day.day].append(row)
            count, wheels = count + 1, wheels + (row[5] is not None)
            fates[row[10] or "flown"] += 1
    if not count:
        print(f"{country} {month}: not there yet")
        return 3
    wrong = apart(flights)
    size = write(os.path.join(folder, f"{country}-{month}.sky"), country, month, flights)
    print(f"{country} {month}: {count} flights, {dict(fates)}, wheels of {wheels}, {len(flights)} airports, {size / 1e6:.1f} MB" + (f"; in two places at once: {wrong}" if wrong else "") + (f"; not known here: {dict(unknown.most_common(12))}" if unknown else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
