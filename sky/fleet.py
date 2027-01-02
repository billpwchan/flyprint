#!/usr/bin/env python3
"""Which aircraft stood behind a registration, for the years before anybody here was listening.

The flights on record (records.py) name the registration, not the type. American airlines hand in a list of their
aircraft every year since 2006 (Schedule B-43 Inventory, Bureau of Transportation Statistics, public domain), in
words of their own: "B737-823 PASSENGER", "SUPER 80", "CE-208B".

    python3 fleet.py inventory.zip [days heard, as day.py writes them]

writes fleet.json: { types: { "B738": "N101AA N102AA:1999 …" }, called }, under the letters the world of
aviation uses for a type, with the year the aircraft first flew under it where that is after 1995, and both years where
the registration stood for more than one: "N101AA:2006-2011". Beside what was heard of 15,000 of them since 2023 the
words are right 993 times of a thousand.

Two airlines did not always report a registration. Southwest left the letters off, N683 for N683SW. American gave what
was painted on the nose with its own letters behind it: N403AA is the MD-80 403, registered N403A, N4XEAA is one of
TWA's old ones. What looks like a registration there can be another aircraft's: N783AA was an A321, and is a 777's name.
`called` holds the numbers that stand for one aircraft in the airline's own lists, with the years it was there:
{ "AA": { "403": "N403A:1982-2017" }, "WN": { "683": "N683SW:1985-2011" } }; for the rest of American's the nose tells
the type at most (registered). The inventory is had by hand, once
a year at most, from transtats.bts.gov (Air Carrier Financial, Schedule B-43 Inventory, all years, zipped).
"""
import collections
import csv
import datetime
import gzip
import io
import json
import os
import re
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
# What the words mean, the first that fits. They are read without blanks, hyphens and slashes.
WORDS = [(re.compile(pattern), icao) for pattern, icao in [
    (r"737(MAX8|8MAX|8200|MX8)|7378\d*MAX|B38M|^737MAX$|^MAX8", "B38M"), (r"737(MAX9|9MAX|MX9)|7379\d*MAX|B39M|^MAX9", "B39M"), (r"737MAX7|7377\d*MAX", "B37M"), (r"ATR7|AT72", "AT72"), (r"ATR4|AT42", "AT43"),
    (r"737[BC]?1", "B731"), (r"737[BC]?2", "B732"), (r"737[BC]?3", "B733"), (r"737[BC]?4", "B734"), (r"737[BC]?5", "B735"), (r"737[BC]?6", "B736"), (r"737[BC]?7", "B737"), (r"737[BC]?8", "B738"), (r"737[BC]?9", "B739"),
    (r"717", "B712"), (r"7572|7575|757[AP]", "B752"), (r"7573", "B753"), (r"7271", "B721"), (r"727", "B722"), (r"7672", "B762"), (r"7673", "B763"), (r"7674", "B764"),
    (r"777(200LR|F|2LR|FS2)|777200F", "B77L"), (r"7772", "B772"), (r"7773", "B77W"), (r"7878", "B788"), (r"7879", "B789"), (r"78710|78X", "B78X"),
    (r"7471", "B741"), (r"7472", "B742"), (r"7473", "B743"), (r"7474", "B744"), (r"7478", "B748"),
    (r"319.*NEO|A19N|A319.?17\d", "A19N"), (r"320.*NEO|A20N|32027[1-3]|32025[1-3]", "A20N"), (r"321.*(NEO|LR)|A21N|32127[1-2]|32125[1-3]", "A21N"),
    (r"A?318", "A318"), (r"A?319", "A319"), (r"A3201/2|A?320", "A320"), (r"A?321", "A321"), (r"A300|3006|30B4", "A306"), (r"A310", "A310"),
    (r"3302", "A332"), (r"3303", "A333"), (r"3309", "A339"), (r"3509", "A359"), (r"A220?1|BD5001A10|CS100|2201", "BCS1"), (r"BD5001A11|CS300|2203", "BCS3"),
    (r"MD1[01]1?F?|^MD11", "MD11"), (r"DC10", "DC10"), (r"MD90", "MD90"), (r"MD8[0-8]|SUPER80|DC98|DC9/?MD80|DC/MD80", "MD80"), (r"DC9", "DC9"), (r"DC8", "DC8"), (r"DC3", "DC3"), (r"DC6", "DC6"),
    (r"145XR|E45X", "E45X"), (r"(EMB|ERJ|E)R?J?145|EMB14[05]|ERJ14[05]|^145", "E145"), (r"(EMB|ERJ|E)13\d|^135", "E135"), (r"ERJ?170200|170200|175", "E75L"), (r"170", "E170"), (r"190", "E190"), (r"195", "E195"), (r"EMB?120|^E120", "E120"), (r"EMB?110", "E110"),
    (r"CRJ5|CRJ7|RJ700|2C10|2C11|CL6002C1|CRJ550", "CRJ7"), (r"CRJ9|RJ900|2D24|2D15", "CRJ9"), (r"CRJ|RJ[12]00|2B19|CL65|CL6002B", "CRJ2"),
    (r"DHC?84|Q400|DASH84|84\d\d$|8Q4", "DH8D"), (r"DHC?83|Q300|DASH83", "DH8C"), (r"DHC?82|Q200|DASH82", "DH8B"), (r"DHC?8|DASH8", "DH8A"), (r"DHC?7", "DHC7"), (r"DHC?6", "DHC6"), (r"DHC?3", "DHC3"), (r"DHC?2", "DHC2"),
    (r"^72[25]", "AT72"), (r"^42[35]", "AT43"), (r"SF?340|^340", "SF34"), (r"SD3?30", "SH33"), (r"SD3?60|SHORTS?360", "SH36"),
    (r"BAE?1461|146100", "B461"), (r"BAE?1462|146200", "B462"), (r"BAE?1463|146300", "B463"), (r"RJ85", "RJ85"), (r"J(ET)?S(TREAM)?41|BAE?41|^41", "JS41"), (r"J(ET)?S(TREAM)?3|BAE?3[12]|^31", "JS31"),
    (r"1900", "B190"), (r"BE?99|^99", "BE99"), (r"F28.*100|F100|F28MK0?100|FOKKER100", "F100"), (r"F28", "F28"), (r"F27|FH227", "F27"), (r"328JET|DO?328J", "J328"), (r"DO?328", "D328"), (r"DO?228", "D228"), (r"SA22[67]|METRO", "SW4"),
    (r"C?E?208", "C208"), (r"C?E?408", "C408"), (r"C?E?402", "C402"), (r"PC12", "PC12"), (r"BN2", "BN2P"), (r"L1011|1011", "L101"), (r"L188|188", "L188"), (r"CV?580", "CVLT"), (r"PA31", "PA31"),
]]
# What is heard of an aircraft that the words cannot tell apart.
SAME = {"MD81": "MD80", "MD82": "MD80", "MD83": "MD80", "MD87": "MD80", "MD88": "MD80", "E75S": "E75L", "AT75": "AT72", "AT76": "AT72", "AT73": "AT72", "AT45": "AT43", "AT46": "AT43", "DC91": "DC9", "DC93": "DC9", "DC94": "DC9", "DC95": "DC9", "DC87": "DC8", "DC86": "DC8", "B77F": "B77L", "MD1F": "MD11", "MD10": "DC10"}


def bare(said):
    return re.sub(r"[^A-Z0-9]", "", said.upper())


def worded(model, made=0):
    """What an airline calls it, under the letters everybody uses. made: the year, for a 737-8 is a MAX since 2017, and was an 800 before."""
    said = re.sub(r"^(THE)?(BOEING|AIRBUS(INDUSTRIES?)?|MCDONNELLDOUGLAS|DOUGLAS|BOMBARDIER|CANADAIR|EMBRAER|CESSNA|FOKKER|SAAB|DEHAVILLAND)", "", bare(model)) or bare(model)
    if made >= 2017 and re.fullmatch(r"B?737[89]", said):
        return "B38M" if said.endswith("8") else "B39M"
    return next((icao for pattern, icao in WORDS if pattern.search(said)), "")


def aircraft(rows, heard):
    """{ registration: [[type, first year, last year], …] } out of the inventory's rows."""
    one = collections.defaultdict(lambda: collections.defaultdict(list))
    for row in rows:
        tail = bare(row["TAIL_NUMBER"])
        tail = tail if tail.startswith("N") else "N" + tail
        if re.fullmatch(r"N[1-9]\d{0,4}[A-Z]{0,2}", tail):
            made = int(row["MANUFACTURE_YEAR"]) if row["MANUFACTURE_YEAR"].isdigit() else 0
            one[tail][bare(row["SERIAL_NUMBER"]).lstrip("0")].append((int(row["YEAR"]), worded(row["MODEL"], made), made))
    known = {}
    for tail, serials in one.items():
        spans = []
        for said in serials.values():
            years, types, made = [year for year, _, _ in said], collections.Counter(kind for _, kind, _ in said if kind), min((built for _, _, built in said if built > 1940), default=0)
            last = max(years)
            kind = heard.get(tail) if last >= 2022 and tail in heard else types.most_common(1)[0][0] if types else ""
            if kind:
                # On one of the first lists, it had flown since it was made, or for who knows how long. The year of make
                # is put up by some when they take an aircraft over: the earliest holds.
                spans.append([SAME.get(kind, kind), min(made, min(years)) if min(years) < 2010 else min(years), last])
        joined = []
        for span in sorted(spans, key=lambda span: span[1]):
            if joined and joined[-1][0] == span[0]:
                joined[-1][2] = max(joined[-1][2], span[2])
            else:
                joined.append(span)
        if joined:
            known[tail] = joined
    return known


# What can be a registration of the United States at all.
VALID = re.compile(r"N[1-9](\d{0,4}|\d{0,3}[A-Z]|\d{0,2}[A-Z]{2})")


# American's noses. Where there are digits only, and the aircraft is of these types, they are the last three of its
# registration, and every number of a row is taken; the others have two letters, and those tell the type. Counted beside
# its lists: 77 with a 3 and 77 of the 737-800 in 2006, 20 with 7L and 20 of the 777-300 in 2017.
DIGITS = {"0": ("A306", "A319"), "2": ("MD80",), "3": ("B762", "B763"), "4": ("MD80",), "5": ("MD80",), "6": ("B752",)}
LETTERS = [("2", "F100"), ("3R", "B38M"), ("3", "B738"), ("4", "MD80"), ("5", "B752"), ("7L", "B77W"), ("7", "B772"), ("8A", "B788"), ("8L", "B789")]
# US Airways' aircraft got such numbers too in this month, and some numbers two aircraft; and since this one they are registrations.
JOINED, TRUE = datetime.date(2016, 10, 1), datetime.date(2018, 1, 1)


def nicknames(rows, known):
    """{ airline: { what it says: "the registration it means:first year-last year …" } }. known: what aircraft() found."""
    years = {"AA": collections.defaultdict(set), "WN": collections.defaultdict(set)}
    for row in rows:
        airline, tail = row["CARRIER"].strip(), bare(row["TAIL_NUMBER"])
        if airline in years and VALID.fullmatch(tail) and tail[-1].isalpha():
            years[airline][tail].add(int(row["YEAR"]))
    called = {}
    for airline, tails in years.items():
        meant = collections.defaultdict(list)
        for tail, seen in sorted(tails.items()):
            kinds, digits = [kind for kind, _, _ in known.get(tail, [])], re.sub(r"\D", "", tail)
            if airline == "AA":
                digits = digits[-3:]
                # TWA's MD-80s, N9403W and N948TW, came with letters on the nose.
                if "MD80" in kinds and re.fullmatch(r"N9\d{3}[A-Z]|N\d+TW", tail) or not any(kind in DIGITS.get(digits[:1], ()) for kind in kinds):
                    continue
            # Who stands on the first list had been there before; the others came in the year before they were listed.
            since = min((first for _, first, _ in known.get(tail, [])), default=2006) if min(seen) == 2006 else min(seen) - 1
            meant[digits].append(f"{tail}:{since}-{max(seen) + 1}")
        called[airline] = {said: " ".join(all) for said, all in sorted(meant.items())}
    return called


def registered(fleet):
    """Out of fleet.json, a question: the registration an airline meant by what it reported on a day, and the type; "" for what cannot be known."""
    kind = typed(fleet["types"])
    called = {airline: {said: [(tail, *map(int, years.split("-"))) for tail, years in (one.split(":") for one in all.split())] for said, all in names.items()} for airline, names in fleet["called"].items()}

    def meant(airline, said, day):
        tail = bare(said)
        tail = tail if tail.startswith("N") or not tail else "N" + tail
        nose = tail[1:-2] if airline == "AA" and day < TRUE and re.fullmatch(r"N\w{3}AA", tail) else ""
        if nose and not nose.isdigit():
            return "", next((its for first, its in LETTERS if nose.startswith(first)), "")
        if nose or airline == "WN" and tail[1:].isdigit():
            there = [one for one, since, last in called[airline].get(nose or tail[1:], ()) if since <= day.year <= last]
            one = there[0] if len(there) == 1 and not (nose and day >= JOINED) else ""
            # Southwest's own lists had them without letters too, with the type.
            return one, kind(one or ("" if nose else tail), day.year)
        return (tail, kind(tail, day.year)) if VALID.fullmatch(tail) else ("", "")
    return meant


def typed(types):
    """Out of fleet.json, a question: which type flew under a registration in a year, "" where nobody knows."""
    spans = collections.defaultdict(list)
    for kind, tails in types.items():
        for one in tails.split():
            tail, _, years = one.partition(":")
            first, _, last = years.partition("-")
            spans[tail].append((int(first or 0), int(last or 9999), kind))
    return lambda tail, year: next((kind for first, last, kind in spans.get(tail, ()) if first <= year <= last), "")


def main():
    sys.path.insert(0, HERE)
    heard = {}
    for path in sys.argv[2:]:
        with open(path, "rb") as file:
            whole = file.read()
        long = int.from_bytes(whole[:4], "big")
        head, begins = json.loads(gzip.decompress(whole[4:4 + long])), long + 4
        for at, size in head["airports"].values():
            for row in json.loads(gzip.decompress(whole[begins + at:begins + at + size])):
                if row[2].startswith("N") and row[3]:
                    heard[bare(row[2])] = row[3]
    with zipfile.ZipFile(sys.argv[1]) as packed:
        name = next(name for name in packed.namelist() if "B43" in name)
        rows = list(csv.DictReader(io.TextIOWrapper(packed.open(name), encoding="latin-1")))
    known, types = aircraft(rows, heard), collections.defaultdict(list)
    for tail, spans in sorted(known.items()):
        for kind, first, last in spans:
            types[kind].append(f"{tail}:{first}-{last}" if len(spans) > 1 else f"{tail}:{first}" if first > 1995 else tail)
    with open(os.path.join(HERE, "fleet.json"), "w", encoding="utf8") as out:
        names = ",\n".join(f'"{airline}": {json.dumps(all, separators=(",", ":"))}' for airline, all in nicknames(rows, known).items())
        kinds = ",\n".join(f'"{kind}": "{" ".join(tails)}"' for kind, tails in sorted(types.items()))
        out.write(f'{{"called": {{\n{names}\n}},\n"types": {{\n{kinds}\n}}}}\n')
    print(f"{len(known)} registrations, {len(types)} types, {len(heard)} heard")
    return rows, heard


if __name__ == "__main__":
    main()
