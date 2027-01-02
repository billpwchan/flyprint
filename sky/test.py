"""python3 sky/test.py: made-up aircraft, nothing fetched from anywhere but this machine."""
import collections
import contextlib
import datetime
import gzip
import http.server
import importlib.util
import io
import itertools
import json
import math
import os
import random
import runpy
import sys
import tarfile
import tempfile
import threading
import unittest
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
# Under its own name, for its workers look what they are given up by it.
spec = importlib.util.spec_from_file_location("day", os.path.join(HERE, "day.py"))
day_py = sys.modules["day"] = importlib.util.module_from_spec(spec)
spec.loader.exec_module(day_py)
DAY = vars(day_py)
DAY["load_airports"]()
spec = importlib.util.spec_from_file_location("month", os.path.join(HERE, "month.py"))
month_py = importlib.util.module_from_spec(spec)
spec.loader.exec_module(month_py)
spec = importlib.util.spec_from_file_location("records", os.path.join(HERE, "records.py"))
records_py = importlib.util.module_from_spec(spec)
spec.loader.exec_module(records_py)
spec = importlib.util.spec_from_file_location("went", os.path.join(HERE, "went.py"))
went_py = importlib.util.module_from_spec(spec)
spec.loader.exec_module(went_py)
spec = importlib.util.spec_from_file_location("ways", os.path.join(HERE, "ways.py"))
ways_py = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ways_py)
MARCH = 1773100800  # 2026-03-10T00:00Z


def way(start, back=False, named=0, call="CRK9548"):
    """Out of Hong Kong over the sea, or back in; its callsign first said at the step `named`."""
    out = []
    for step in range(40):
        far = 39 - step if back else step
        out.append([start + step * 40, 22.31 - far * 0.09, 113.92 - far * 0.03, min(33000, 400 + far * 1700), 400, 0, 0, 0, {"flight": call} if step == named else None])
    return out


def heard(trace):
    return DAY["flights_in"]((json.dumps({"icao": "aaa001", "r": "B-LAA", "t": "A333", "timestamp": MARCH, "trace": trace}).encode(), 0, 1))


class Day(unittest.TestCase):
    def test_landed_where_nobody_hears(self):
        """An hour and a half of silence between is two flights, not one that came back to where it left."""
        rows = heard(way(1000) + way(12000, back=True, named=6, call="CRK9549"))
        self.assertEqual([(row[3], row[4], row[8]) for row in rows], [("CRK9548", "HKG", None), ("CRK9549", None, "HKG")])

    def test_private_and_unnamed(self):
        self.assertEqual(heard(way(1000, call="N123AB")), [])


def archive(count, seed):
    """A day as it is published: a tar of one file an aircraft, `count` of them."""
    laid = io.BytesIO()
    with tarfile.open(fileobj=laid, mode="w") as out:
        for index in range(count):
            data = json.dumps({"icao": f"{seed}{index:03}", "r": "B-LAA", "t": "A333", "timestamp": MARCH, "trace": way(1000 + index)}).encode()
            entry = tarfile.TarInfo(f"./traces/00/trace_full_{seed}{index:03}.json")
            entry.size = len(data)
            out.addfile(entry, io.BytesIO(data))
    return laid.getvalue()


class Copies(unittest.TestCase):
    """Copies of a day that are not what they should be, and a line that breaks."""

    @classmethod
    def setUpClass(cls):
        one, two = archive(40, "aaa"), archive(40, "bbb")
        cls.files = {"/whole.tar": one, "/seam.tar.aa": one[:100_000], "/seam.tar.ab": two[99_000:], "/half.tar": one[:100_000]}
        cls.asked = []

        class Server(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                data, begin = cls.files[self.path], int(self.headers["range"][6:-1])
                cls.asked.append((self.path, begin))
                self.send_response(206)
                self.send_header("content-length", str(len(data) - begin))
                self.end_headers()
                # Never more than so much at a time, whatever it promised.
                self.wfile.write(data[begin:begin + 70_000])

            def log_message(self, *said):
                pass

        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Server)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.before = day_py.FEWEST, day_py.PAUSE, day_py.assets_of
        day_py.FEWEST, day_py.PAUSE = 10, 0

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        day_py.FEWEST, day_py.PAUSE, day_py.assets_of = cls.before

    def asset(self, name):
        return {"name": name, "browser_download_url": f"http://127.0.0.1:{self.server.server_port}/{name}", "size": len(self.files["/" + name])}

    def make(self, **releases):
        day_py.assets_of = lambda url: [self.asset(name) for name in releases.get("prod" if "-prod-0" in url and "tmp" not in url else "staging" if "-staging-0" in url and "tmp" not in url else "", [])]
        with tempfile.TemporaryDirectory() as folder, contextlib.redirect_stdout(io.StringIO()) as said:
            sys.argv, kept = ["day.py", "2026-03-10", folder], sys.argv
            try:
                day_py.main()
                with open(os.path.join(folder, "sky", "2026", "2026-03-10.sky"), "rb") as made:
                    return made.read(), said.getvalue()
            finally:
                sys.argv = kept

    def test_a_broken_line_is_taken_up_where_it_broke(self):
        made, _ = self.make(prod=["whole.tar"])
        self.assertIn(("/whole.tar", 70_000), self.asked)
        self.assertEqual(made, self.make(prod=["whole.tar"])[0])

    def test_two_tries_in_one_release_are_two_copies(self):
        self.assertEqual([len(parts) for _, parts in day_py.tries_in([self.asset(name) for name in ("half.tar", "seam.tar.ab", "seam.tar.aa")])], [1, 2])

    def test_pieces_of_two_tries_give_way_to_a_whole_copy(self):
        made, said = self.make(prod=["seam.tar.aa", "seam.tar.ab"], staging=["whole.tar"])
        self.assertIn("seam.tar.aa is cut short", said)
        self.assertEqual(made, self.make(prod=["whole.tar"])[0])

    def test_no_whole_copy_is_no_day(self):
        with self.assertRaisesRegex(SystemExit, "no copy of it is whole"):
            self.make(prod=["seam.tar.aa", "seam.tar.ab"])


class Month(unittest.TestCase):
    """A line of the OpenSky Network's list."""

    def said(self, **more):
        line = {"callsign": "CRK238  ", "aircraft_uid": "5c32489e-3adb-40e4-a071-c951e80af1de", "typecode": "A333", "origin": "VHHH", "destination": "ZSSS",
                "firstseen": "2026-03-10 01:00:00+00:00", "lastseen": "2026-03-10 03:10:00+00:00", "latitude_1": "22.31", "longitude_1": "113.92", "altitude_1": "-305",
                "latitude_2": "31.2", "longitude_2": "121.3", "altitude_2": "243"}
        return [tuple(row[at] for at in (0, 3, 4, 5, 8, 9)) for row in month_py.flights_in([{**line, **more}])]

    def test_wheels(self):
        # Two hundred and forty metres up, a minute before it is down.
        self.assertEqual(self.said(), [("5c32489e3a", "CRK238", "HKG", MARCH + 3600, "SHA", MARCH + 3 * 3600 + 600 + 60)])

    def test_one_end(self):
        self.assertEqual(self.said(destination="")[0][4:], (None, None))
        self.assertEqual(self.said(altitude_1="9000")[0][2:4], (None, None))

    def test_beside_another(self):
        # Coming into Changi over Paya Lebar; and an airfield beside Denver that no airline flies to.
        self.assertEqual(self.said(destination="WSSS", latitude_2="1.36", longitude_2="103.91", altitude_2="400")[0][4], "SIN")
        self.assertEqual(self.said(destination="60CO", latitude_2="39.85", longitude_2="-104.7", altitude_2="1900")[0][4], "DEN")

    def test_no_flight(self):
        self.assertEqual(self.said(callsign="N123AB"), [])
        self.assertEqual(self.said(destination="VHHH", latitude_2="22.31", longitude_2="113.92"), [])
        self.assertEqual(self.said(origin="", destination=""), [])


class Find(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        find = cls.find = runpy.run_path(os.path.join(HERE, "find.py"))
        find["contents"].__globals__["KEPT"] = cls.folder.name
        row = lambda call, hexed, origin, off, destination, on: (hexed, "D-AAAA", "A359", call, origin, off, None, 2, destination, on, *[None] * 10, 0, 0)
        ten, night = MARCH, MARCH + 86400
        days = {
            "2026-03-09": [], "2026-03-12": [],
            "2026-03-10": [row("DLH454", "aaa1", "FRA", ten + 35000, "SFO", ten + 75000), row("DLH400", "aaa2", "FRA", ten + 80000, None, None), row("SHT4K", "aaa3", "LHR", ten + 40000, "JFK", ten + 68000)],
            # Far too late to be the same flight's landing.
            "2026-03-11": [row("DLH400", "aaa2", None, None, "JFK", night + 25000), row("DLH454", "aaa1", None, None, "SFO", night + 80000)],
        }
        for day, rows in days.items():
            DAY["write_sky"](cls.folder.name, day, [["https://example.com/a.tar", 1]], rows)

    @classmethod
    def tearDownClass(cls):
        cls.folder.cleanup()

    def ends(self, said, date="2026-03-10"):
        return [(row["call"], row["from"], row["to"]) for row in self.find["flights"](said, date)[0]]

    def test_by_number_callsign_and_route(self):
        self.assertEqual(self.ends("LH454"), [("DLH454", "FRA", "SFO")])
        self.assertEqual(self.ends("dlh454"), [("DLH454", "FRA", "SFO")])
        self.assertEqual(self.ends("LHR-JFK"), [("SHT4K", "LHR", "JFK")])

    def test_over_midnight(self):
        self.assertEqual(self.ends("LH400"), [("DLH400", "FRA", "JFK")])

    def test_nobody_heard(self):
        self.assertEqual(self.ends("LH455"), [])


class Ways(unittest.TestCase):
    """The usual way of a long route, out of flights that were not heard everywhere."""

    # From Hong Kong to London by way of the Caspian, a fix every two minutes at 250 m/s.
    BY = [(113.9, 22.3), (77.0, 43.7), (51.6, 42.0), (26.0, 44.9), (-0.5, 51.5)]

    POLE = [BY[0], (150.0, 62.0), (-150.0, 72.0), (-20.0, 66.0), BY[-1]]

    def flight(self, by, *holes):
        way, at = [(0, by[0])], 0
        for a, b in zip(by, by[1:]):
            x, y = ways_py.xyz(*a), ways_py.xyz(*b)
            steps = round(ways_py.km(x, y) / 30)
            angle = ways_py.km(x, y) / 6371
            for k in range(1, steps + 1):
                p = [(math.sin((1 - k / steps) * angle) * x[i] + math.sin(k / steps * angle) * y[i]) / math.sin(angle) for i in range(3)]
                at += 120
                way.append((at, (math.degrees(math.atan2(p[1], p[0])), math.degrees(math.asin(p[2])))))
        return [fix for fix in way if not any(a * at < fix[0] < b * at for a, b in holes)]

    def told(self, ways, calls=()):
        flights, held = [{"at": [(f"2026-03-{day:02}", 0, 1)], "way": way, "call": call, "off": 1, "on": 2} for day, (way, call) in enumerate(itertools.zip_longest(ways, calls, fillvalue="CCA931"), 1)], ways_py.track
        ways_py.track = lambda flight, parts: flight["way"]
        try:
            return ways_py.usual(flights, [], {}, random.Random(1))
        finally:
            ways_py.track = held

    def test_holes_are_filled(self):
        # Nobody was heard all the way; between them nothing is missing but what none of them has.
        told = self.told([self.flight(self.BY, (0.1, 0.5)), self.flight(self.BY, (0.4, 0.8)), self.flight(self.BY, (0.05, 0.2), (0.4, 0.5))])[""]
        self.assertEqual((told["days"], told["same"]), (3, 3))
        self.assertAlmostEqual(told["distance"], sum(ways_py.km(ways_py.xyz(*a), ways_py.xyz(*b)) for a, b in zip(self.BY, self.BY[1:])), delta=60)
        self.assertEqual([(round(a, -1), round(b, -1)) for a, b, _ in told["gaps"]], [(400, 500)])
        line = [ways_py.xyz(lng, lat) for lng, lat, _ in told["way"]]
        for lng, lat in self.BY[2:]:
            self.assertLess(min(ways_py.aside(ways_py.xyz(lng, lat), a, b) for a, b in zip(line, line[1:])), 20)
        self.assertEqual([share for *_, share in told["way"]], sorted(share for *_, share in told["way"]))

    def test_the_odd_one_is_not_all(self):
        # Of eight over an ocean nobody hears, one went far to the north, where somebody did.
        ends = (-8.9, 52.7), (-73.8, 40.6)
        north = [ends[0], (-25.0, 61.0), (-50.0, 48.0), ends[1]]
        plain = self.flight([ends[0], (-50.0, 48.0), ends[1]], (0.1, 0.6))
        told = self.told([plain] * 7 + [self.flight(north, (0.1, 0.25), (0.35, 0.6))])[""]
        self.assertLess(max(lat for _, lat, _ in told["way"]), 56)
        self.assertEqual(len(told["gaps"]), 1)

    def test_an_end_nobody_hears(self):
        # Flights to Shanghai: heard from London to the Caspian and never again; their number says where they went.
        midnight, rows, way = 1772323200, [], self.flight([(-0.5, 51.5), (51.6, 42.0), (77.0, 43.7), (121.8, 31.1)], (0.55, 1.1))
        for day in range(4):
            off = midnight + day * 86400 + 30000
            rows.append([{"hex": "4ca1", "call": "CCA938", "from": "LHR", "to": None, "off": off, "on": None, "at": [(f"2026-03-{day + 1:02}", 0, 1)]},
                         {"hex": "4ca2", "call": "CCA1", "from": "LHR", "to": None, "off": off, "on": None, "at": [(f"2026-03-{day + 1:02}", 0, 1)]}])
        held = ways_py.find.contents, ways_py.find.way
        ways_py.find.contents = lambda day: ({}, rows[int(day[-2:]) - 1])
        ways_py.find.way = lambda flight, parts: [(flight["off"] + at, *point, 0, 0) for at, point in way[1:]]
        try:
            _, whole, lone = ways_py.flown([f"2026-03-0{day}" for day in range(1, 5)], {"CA938": {("LHR", "PVG"), ("PVG", "LHR")}, "CA1": {("LHR", "PEK"), ("LHR", "PVG")}})
            self.assertEqual((dict(whole), {route: len(flights) for route, flights in lone.items()}), ({}, {("LHR", "PVG"): 3}))
            # What is left of it lies in the next day's archive.
            self.assertEqual([[day for day, *_ in flight["at"]] for flight in lone["LHR", "PVG"]][0], ["2026-03-01", "2026-03-02"])
            told = ways_py.usual([], lone["LHR", "PVG"], {}, random.Random(1))[""]
        finally:
            ways_py.find.contents, ways_py.find.way = held
        self.assertEqual((told["days"], told["same"], told["gaps"][-1][1]), (3, 3, 1000))
        self.assertAlmostEqual(told["way"][-1][0], 121.8, 1)

    def test_one_that_goes_nearly_straight_is_believed(self):
        # Of eight over a land where hardly anybody listens one was heard, a little off the straight line.
        ends = (113.9, 22.3), (44.9, 41.7)
        quiet, heard = self.flight(ends, (0.1, 0.9)), self.flight([ends[0], (78.0, 43.5), ends[1]], (0.1, 0.45), (0.6, 0.9))
        told = self.told([quiet] * 7 + [heard])[""]
        self.assertEqual(len(told["gaps"]), 2)
        self.assertLess(min(ways_py.km(ways_py.xyz(78.0, 43.5), ways_py.xyz(lng, lat)) for lng, lat, _ in told["way"]), 100)

    def test_a_leap_back_is_no_way(self):
        # Over the Gulf the fixes of one that was jammed lie behind it.
        way = [(at * 600, (float(lng), 25.0)) for at, lng in enumerate(range(40, 70))]
        jammed = way[:15] + [(way[14][0] + 300, (53.2, 25.6))] + way[15:]
        def sharpest(way):
            line = [ways_py.xyz(*point) for _, point in ways_py.fewer(way, 15, 24)]
            return max((ways_py.turned(*line[i - 1:i + 2]) for i in range(1, len(line) - 1)), default=0)
        self.assertGreater(sharpest(jammed), 90)
        self.assertLess(sharpest(ways_py.straight(jammed)), 75)
        self.assertEqual(ways_py.straight(way), way)

    def test_two_ways(self):
        # Two days over the pole are not the same way, and the one most flew is told.
        told = self.told([self.flight(self.BY)] * 3 + [self.flight(self.POLE)] * 2)[""]
        self.assertEqual((told["days"], told["same"], told["gaps"]), (5, 3, []))
        self.assertLess(max(lat for _, lat, _ in told["way"]), 55)

    def test_nobody_knows(self):
        self.assertEqual(self.told([self.flight(self.BY, (0.1, 0.9))] * 4), {})
        self.assertEqual(self.told([self.flight(self.BY)] * 2), {})

    def test_an_airline_of_its_own(self):
        # Lufthansa's freighters fly as GEC and are its own; one day of another airline is too little to tell its way.
        ways = [self.flight(self.BY)] * 5 + [self.flight(self.POLE)] * 4
        told = self.told(ways, ["CCA931"] * 5 + ["DLH723", "GEC8401", "DLH723", "BAW38"])
        self.assertEqual((sorted(told), told["BA"]), (["", "BA", "LH"], None))
        self.assertEqual([(told[name]["days"], told[name]["same"]) for name in ("", "LH")], [(5, 5), (3, 3)])
        self.assertGreater(max(lat for _, lat, _ in told["LH"]["way"]), 65)


class Records(unittest.TestCase):
    """What governments publish of each flight."""
    SAID = {"FlightDate": "2016-07-03", "Origin": "PBI", "Dest": "DEN", "Tail_Number": "N-76515", "CRSDepTime": "2350", "CRSElapsedTime": "250.00", "DepTime": "0010", "DepDelay": "20.00", "TaxiOut": "12.00", "AirTime": "222.00", "TaxiIn": "6.00", "ActualElapsedTime": "240.00", "Cancelled": "0.00", "Diverted": "0.00"}

    def told(self, sold=False, **other):
        who = {"IATA_Code_Marketing_Airline": "UA", "Flight_Number_Marketing_Airline": "4011", "IATA_Code_Operating_Airline": "OO", "Flight_Number_Operating_Airline": "4011"} if sold else {"IATA_CODE_Reporting_Airline": "UA", "Flight_Number_Reporting_Airline": "1741"}
        return list(records_py.state({**self.SAID, **who, **other}, sold))

    def test_american(self):
        (day, origin, row), = self.told()
        # Ten to midnight in Florida is ten to four in the morning, UTC; the airport is under the code it has now.
        self.assertEqual((day, origin), (datetime.date(2016, 7, 3), "DJT"))
        self.assertEqual(row, ["UA1741", "DEN", 1670, 1920, 1690, 1702, 1924, 1930, "N76515", "", "", "", "B738"])
        self.assertEqual(self.told(sold=True)[0][2][9], "OO4011")

    def test_american_otherwise(self):
        self.assertEqual(self.told(Cancelled="1.00", DepTime="", DepDelay="")[0][2][4:11], [None, None, None, None, "N76515", "", "C"])
        away = self.told(Diverted="1.00", AirTime="", TaxiIn="", ActualElapsedTime="", DivReachedDest="0.00", Div1Airport="OKC", Div2Airport="PBI")[0][2]
        self.assertEqual((away[6], away[7], away[10], away[11]), (None, None, "D", "DJT"))
        there = self.told(Diverted="1.00", AirTime="", DivReachedDest="1.00", DivActualElapsedTime="500.00")[0][2]
        self.assertEqual((there[6], there[7], there[10], there[11]), (None, 2190, "D", ""))
        self.assertEqual(self.told(Origin="UCA"), [(None, "UCA", None)])
        # Before 1995 nobody told of the wheels.
        self.assertEqual(self.told(Tail_Number="", TaxiOut="", TaxiIn="", AirTime="")[0][2][4:9], [1690, None, None, 1930, ""])

    def brazilian(self, **other):
        names = {"who": "ICAO Empresa Aérea", "number": "Número Voo", "origin": "ICAO Aeródromo Origem", "to": "ICAO Aeródromo Destino", "plan": "Partida Prevista", "out": "Partida Real", "due": "Chegada Prevista", "home": "Chegada Real", "fate": "Situação Voo"}
        said = {"who": "TAM", "number": "08085", "origin": "LPPT", "to": "SBGR", "plan": "2026-09-30 21:30:00", "out": "2026-09-30 21:42:00", "due": "2026-10-01 07:30:00", "home": "2026-10-01 07:25:00", "fate": "REALIZADO", **other}
        return list(records_py.brazilian({names[key]: value for key, value in said.items()}))

    def test_brazilian(self):
        (day, origin, row), = self.brazilian()
        # Brasília's clocks: half past nine there is half past one the next day in Lisbon, half past midnight UTC.
        self.assertEqual((day, origin), (datetime.date(2026, 10, 1), "LIS"))
        self.assertEqual(row, ["LA8085", "GRU", 30, 630, 42, None, None, 625, "", "", "", "", ""])
        self.assertEqual(self.brazilian(who="VRG", plan="01/07/2016 22:39", due="", out="", home="")[0][2][:5], ["RG8085", "GRU", 99, None, None])
        self.assertEqual(self.brazilian(who="TTL")[0][2][0], "TTL8085")
        self.assertEqual(self.brazilian(fate="CANCELADO")[0][2][4:11], [None, None, None, None, "", "", "C"])
        # A year written wrong is no flight of a year.
        self.assertEqual(self.brazilian(home="2027-10-01 07:25:00")[0][2][4:8], [None, None, None, None])
        self.assertEqual(self.brazilian(origin="SBUY"), [(None, "SBUY", None)])

    def test_file(self):
        flights = {"ATL": {1: [["DL2", "JFK", 700, 820, 701, 712, 801, 809, "N1", "", "", ""], ["DL1", "JFK", None, None, 90, None, None, 200, "", "", "", ""]], 31: [["DL2", "JFK", 700, 820, None, None, None, None, "", "", "C", ""]]}, "JFK": {1: [["DL2", "BOS", 900, 960, 900, 910, 950, 955, "N1", "9E2", "", ""], ["TTL5", "BOS", 900, 960, 900, 910, 950, 955, "N1", "", "", ""]]}}
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "us-2016-07.sky")
            self.assertEqual(records_py.write(path, "us", "2016-07", flights), os.path.getsize(path))
            with open(path, "rb") as file:
                whole = file.read()
        long = int.from_bytes(whole[:4], "big")
        head, rest = json.loads(gzip.decompress(whole[4:4 + long])), whole[4 + long:]
        def block(place, day):
            at = place[0] + sum(place[1][:day - 1])
            return json.loads(gzip.decompress(rest[at:at + place[1][day - 1]]))
        self.assertEqual([row[0] for row in block(head["airports"]["ATL"], 1)], ["DL1", "DL2"])
        self.assertEqual(block(head["airports"]["ATL"], 31), flights["ATL"][31])
        self.assertEqual(block(head["numbers"], 1), {"9E2": "JFKBOS", "DL1": "ATLJFK", "DL2": "ATLJFK JFKBOS", "TTL5": "JFKBOS"})
        self.assertEqual(head["airlines"], ["9E", "DL", "TTL"])
        self.assertEqual((len(head["airports"]["JFK"][1]), sum(head["airports"]["JFK"][1][1:])), (31, 0))

    def test_fleet(self):
        fleet = records_py.fleet
        self.assertEqual([fleet.worded(said) for said in ("B737-823 PASSENGER", "SUPER 80", "CE-208B", "ATR42-320", "757-27B", "B767-322ER PAX", "THE BOEING 777-222", "0")], ["B738", "MD80", "C208", "AT43", "B752", "B763", "B772", ""])
        self.assertEqual([fleet.worded("737-8", made) for made in (2006, 2018)], ["B738", "B38M"])
        row = lambda tail, serial, year, model, made: {"TAIL_NUMBER": tail, "SERIAL_NUMBER": serial, "YEAR": str(year), "MODEL": model, "MANUFACTURE_YEAR": str(made)}
        known = fleet.aircraft([row("N1AA", "500", 2006, "MD-80", 1990), row("N1AA", "0500", 2010, "SUPER 80", 1990), row("N1AA", "900", 2019, "737-8", 2018), row("2BB", "7", 2023, "A-320-PSGR", 2022)], {"N2BB": "A20N"})
        self.assertEqual(known, {"N1AA": [["MD80", 1990, 2010], ["B38M", 2019, 2019]], "N2BB": [["A20N", 2023, 2023]]})
        ask = fleet.typed({"MD80": "N1AA:1990-2010 N3CC", "B38M": "N1AA:2019-2019", "A20N": "N2BB:2023"})
        self.assertEqual([ask("N1AA", 2003), ask("N1AA", 2019), ask("N1AA", 2015), ask("N2BB", 2003), ask("N2BB", 2026), ask("N3CC", 1999), ask("N9", 2000)], ["MD80", "B38M", "", "", "A20N", "MD80", ""])

    def test_what_was_meant(self):
        fleet = records_py.fleet
        row = lambda airline, tail, model, *years: [{"CARRIER": airline, "TAIL_NUMBER": tail, "MODEL": model, "SERIAL_NUMBER": tail, "MANUFACTURE_YEAR": str(years[0]), "YEAR": str(year)} for year in years[1:]]
        rows = [*row("AA", "N403A", "MD-82", 1982, 2006, 2016), *row("AA", "N9403W", "MD-83", 1997, 2006, 2016), *row("AA", "N7519A", "MD-82", 1990, 2006), *row("AA", "N421AA", "MD-82", 1983, 2006, 2010), *row("AA", "N421AN", "A321-253NX", 2019, 2020),
                *row("AA", "N783AN", "777-223", 2001, 2006, 2025), *row("AA", "N345AN", "767-323", 1992, 2006, 2016), *row("WN", "N683SW", "737-3G7", 1987, 2006, 2011), *row("WN", "N683", "737-3G7", 1987, 2007), *row("DL", "N3752", "737-832", 2001, 2006)]
        known = fleet.aircraft(rows, {})
        types = collections.defaultdict(list)
        for tail, spans in known.items():
            for kind, first, last in spans:
                types[kind].append(f"{tail}:{first}-{last}")
        meant = fleet.registered({"called": fleet.nicknames(rows, known), "types": {kind: " ".join(tails) for kind, tails in types.items()}})
        early, joined, late = datetime.date(2006, 7, 3), datetime.date(2016, 10, 1), datetime.date(2019, 6, 1)
        for airline, said, day, it in [
            ("AA", "N403AA", early, ("N403A", "MD80")), ("AA", "N519AA", early, ("N7519A", "MD80")), ("AA", "N421AA", early, ("N421AA", "MD80")), ("AA", "N345AA", early, ("N345AN", "B763")),
            # An A321 on the nose, a 777 on paper; two fleets with one number; TWA's old ones and the 737s, with letters.
            ("AA", "N783AA", datetime.date(2016, 7, 3), ("", "")), ("AA", "N403AA", joined, ("", "")), ("AA", "N4XEAA", early, ("", "MD80")), ("AA", "N3DLAA", joined, ("", "B738")), ("AA", "N7LAAA", joined, ("", "B77W")),
            ("AA", "N783AN", late, ("N783AN", "B772")), ("AA", "N421AN", datetime.date(2020, 1, 1), ("N421AN", "A21N")),
            ("WN", "N683", early, ("N683SW", "B733")), ("WN", "N8885", early, ("", "")), ("DL", "N3752", early, ("N3752", "B738")), ("G4", "190NV", late, ("N190NV", "")), ("B6", "NJB", early, ("", "")), ("OO", "", early, ("", "")), ("UA", "N-76515", late, ("N76515", "")),
        ]:
            self.assertEqual(meant(airline, said, day), it, (airline, said, day))

    def test_two_places_at_once(self):
        row = lambda off, on, tail: ["OO1", "DEN", off, on, off, off, on, on, tail, "", "", "", "CRJ2"]
        flights = {"SLC": {1: [row(600, 690, "N1SW"), row(1430, 1500, "N2SW"), row(None, None, "N1SW")]}, "LAX": {1: [row(650, 720, "N1SW"), row(700, 800, "N1SW"), row(800, 900, "N1SW")], 2: [row(50, 100, "N2SW"), row(200, 300, "N2SW")]}}
        self.assertEqual(records_py.apart(flights), 5)
        left = {place: {day: [(one[8], one[12]) for one in rows] for day, rows in days.items()} for place, days in flights.items()}
        kept, lost = lambda tail: (tail, "CRJ2"), ("", "")
        self.assertEqual(left, {"SLC": {1: [lost, lost, kept("N1SW")]}, "LAX": {1: [lost, lost, kept("N1SW")], 2: [lost, kept("N2SW")]}})

    def test_the_nineties(self):
        said = {"FL_DATE": "7/1/1995 12:00:00 AM", "OP_UNIQUE_CARRIER": "AA", "OP_CARRIER": "AA", "TAIL_NUM": "N3AAAA", "OP_CARRIER_FL_NUM": "1522", "ORIGIN": "MIA", "DEST": "ORD", "CRS_DEP_TIME": "0730", "DEP_TIME": "0731", "DEP_DELAY": "1.00", "TAXI_OUT": "32.00", "TAXI_IN": "8.00", "CANCELLED": "0.00", "DIVERTED": "0.00", "CRS_ELAPSED_TIME": "181.00", "ACTUAL_ELAPSED_TIME": "188.00", "AIR_TIME": "148.00"}
        with tempfile.TemporaryDirectory() as folder:
            with zipfile.ZipFile(os.path.join(folder, "us-1995-07.zip"), "w") as packed:
                packed.writestr("T_ONTIME_REPORTING.csv", ",".join(said) + "\n" + ",".join(f'"{one}"' for one in said.values()) + "\n")
            self.assertEqual(list(records_py.states("1995-07", folder)), [(datetime.date(1995, 7, 1), "MIA", ["AA1522", "ORD", 690, 871, 691, 723, 871, 879, "", "", "", "", "B738"])])

    def test_a_runway_tells_the_day_a_flight_is_known_by(self):
        # As San Francisco writes them: the minute on its own runway, by its own clock.
        def one(way, at, number, other, tail="BKQN", kind="A35K"):
            return {"flight_date_time": at + ":00.000", "operation_type": way, "flight_no": number, "tail_number": tail, "aircraft_type": kind, "other_port": other}
        times = {"CX": "870 SFOHKG 2355 0600+2 A35K 1234567 h;872 HKGSFO 0035 2100-1 A35K 1234567 h", "QR": "738 SFODOH 1710 1845+1 A35K 1234567 h"}
        rows = [one("D", f"2022-06-{day:02d}T00:{minute:02d}", "CPA870", "HKG") for day, minute in ((11, 14), (12, 21), (13, 9))]
        rows += [one("A", "2022-06-10T20:41", "CPA872", "HKG"), one("D", "2022-06-10T17:40", "QTR38C", "DOH", "A7ANI"), one("D", "2022-06-10T12:00", "UAL100", "EWR"), one("D", "2022-06-10T12:00", "N123AB", "YVR"), one("A", "2022-06-10T12:00", "UAL7", "??")]
        said = list(records_py.franciscan(rows, times))
        self.assertEqual([(str(day), origin, row[0], row[1]) for day, origin, row in said if day], [("2022-06-10", "SFO", "CX870", "HKG"), ("2022-06-11", "SFO", "CX870", "HKG"), ("2022-06-12", "SFO", "CX870", "HKG"), ("2022-06-11", "HKG", "CX872", "SFO"), ("2022-06-10", "SFO", "QR738", "DOH")])
        # 00:14 in San Francisco is 07:14 in Greenwich, of the day after the one it was to leave on.
        self.assertEqual(said[1][2] if said[0][0] is None else said[0][2], ["CX870", "HKG", None, None, None, 1440 + 7 * 60 + 14, None, None, "BKQN", "", "", "", "A35K"])
        self.assertEqual(sum(day is None for day, _, _ in said), 1)
        # Nobody knows its usual hour, and it is about midnight: it is left out.
        self.assertEqual([row for day, _, row in records_py.franciscan(rows[:3], {}) if day], [])

    def test_due(self):
        today, every = datetime.date(2027, 1, 2), records_py.due(10_000, set(), datetime.date(2027, 1, 2))
        months = " ".join(every).split()
        self.assertEqual((months[0][3:], len(months), {month[:2] for month in months}), ("2026-11", 470 + 323 + 88, {"us", "br", "sf"}))
        # All there: the last two of each are made again.
        self.assertEqual(sorted(" ".join(records_py.due(10_000, {month + ".sky" for month in months}, today)).split()), ["br-2026-10", "br-2026-11", "sf-2026-10", "sf-2026-11", "us-2026-10", "us-2026-11"])


class Numbers(unittest.TestCase):
    """Where a number went on each day of a month. The flights are made up."""

    def made(self, **days):
        with tempfile.TemporaryDirectory() as folder:
            for name, rows in days.items():
                by = collections.defaultdict(list)
                for call, aircraft, origin, off, destination, on in rows:
                    by[origin or destination].append([call, aircraft, "", "", origin, off, destination, on, 0, 0])
                blocks, airports, at = [], {}, 0
                for code, all in by.items():
                    blocks.append(gzip.compress(json.dumps(all).encode()))
                    airports[code] = [at, len(blocks[-1])]
                    at += len(blocks[-1])
                head = gzip.compress(json.dumps({"airports": airports}).encode())
                with open(os.path.join(folder, f"2024-{name[1:3]}-{name[3:]}.sky"), "wb") as out:
                    out.write(len(head).to_bytes(4, "big") + head + b"".join(blocks))
            days, blocks = went_py.made("2024-03", folder)
            went_py.write(os.path.join(folder, "month.sky"), "2024-03", days, blocks)
            with open(os.path.join(folder, "month.sky"), "rb") as file:
                whole = file.read()
        begins = 4 + int.from_bytes(whole[:4], "big")
        head = json.loads(gzip.decompress(whole[4:begins]))
        self.assertEqual([head["month"], head["days"], len(head["sizes"]), sum(head["sizes"])], ["2024-03", days, 500, len(whole) - begins])
        def went(digits):
            at = begins + sum(head["sizes"][:digits % 500])
            return json.loads(gzip.decompress(whole[at:at + head["sizes"][digits % 500]])).get(str(digits)) if head["sizes"][digits % 500] else None
        return days, went

    def test_days_are_the_airports_own(self):
        # 20:00 UTC of the 2nd is the 3rd in Hong Kong, and 02:00 of the 3rd the 2nd in New York.
        days, went = self.made(d0302=[("CPA0251", "a1", "HKG", 72000, "TPE", 78000)], d0303=[("CPA251", "a1", "HKG", 72000, "TPE", 78000), ("AAL1", "a2", "JFK", 7200, "MIA", 18000)], d0401=[("AAL1", "a2", "JFK", 7200, "MIA", 18000)])
        self.assertEqual(days, 0b110)
        self.assertEqual(went(251), [["CPA", "HKG", "TPE", 0b1100]])
        self.assertEqual(went(1), [["AAL", "JFK", "MIA", 1 << 1 | 1 << 30]])

    def test_one_in_the_air_at_midnight_is_one(self):
        _, went = self.made(d0303=[("CPA251", "a1", "HKG", 60000, None, None), ("CPA253", "a1", "HKG", 1000, None, None)], d0304=[("CPA251", "a1", None, None, "LHR", 20000), ("CPA253", "a9", None, None, "LHR", 20000)])
        self.assertEqual(went(251), [["CPA", "HKG", "LHR", 1 << 3]])
        # Another aircraft landed under the number: two halves, and nobody says they are one.
        self.assertEqual(went(253), [["CPA", None, "LHR", 1 << 3], ["CPA", "HKG", None, 1 << 2]])

    def test_what_is_no_flight_number(self):
        _, went = self.made(d0303=[("BAW9FM", "a1", "LHR", 1000, "FRA", 5000), ("ZZZ9", "a2", "LHR", 1000, "FRA", 5000), ("BAW9", "a3", "LHR", 1000, "LHR", 5000)])
        self.assertIsNone(went(9))


class Usual(unittest.TestCase):
    """times.py, over made-up days and a made-up board."""

    def setUp(self):
        self.times = runpy.run_path(os.path.join(HERE, "times.py"))

    def test_timetables(self):
        season, window, day = self.times["season"], self.times["window"], datetime.date.fromisoformat
        self.assertEqual([str(season(day(one))) for one in ("2026-03-28", "2026-03-29", "2026-10-24", "2026-10-25", "2027-01-05")], ["2025-10-26", "2026-03-29", "2026-03-29", "2026-10-25", "2026-10-25"])
        # Three weeks; the old timetable still while the new one is a few days old, then the new one alone.
        self.assertEqual([(window(day(one))[0], len(window(day(one)))) for one in ("2026-12-25", "2026-10-28", "2026-10-31", "2026-11-20")], [("2026-12-05", 21), ("2026-10-08", 21), ("2026-10-25", 7), ("2026-10-31", 21)])

    def test_whose_number(self):
        carriers = self.times["CARRIERS"]
        # Cathay's own; one that flies for British Airways alone; one that flies for several, and keeps its own.
        self.assertEqual([carriers["CPA"], carriers["CFE"], carriers["SKW"]], ["CX", "BA", "OO"])

    def test_learned(self):
        days = [f"2026-12-{day:02}" for day in range(7, 14)]
        row = lambda call, day, off, on, origin="HKG", to="SIN", hexed="aaa": {"call": call, "hex": hexed, "tail": "", "type": "A333", "from": origin, "to": to, "off": at(day, off) if off else None, "on": at(day, on) if on else None, "at": []}
        at = lambda day, clock: int(datetime.datetime.fromisoformat(f"{day}T{clock}:00+00:00").timestamp())
        rows = {day: [row("CPA657", day, "01:20", "05:00"), row("CPA735", day, None, "10:00", None, "SIN", "bbb"), row("CPA735", day, "23:50", None, "HKG", None, "ccc")] for day in days}
        # The other half of the one that flew over midnight; and one that came down elsewhere, once.
        for day, after in zip(days, days[1:]):
            rows[after].append(row("CPA735", after, None, "03:30", None, "SIN", "ccc"))
        rows[days[2]].append(row("CPA657", days[2], "01:20", "04:00", "HKG", "KUL", "ddd"))
        self.times["learn"].__globals__["contents"] = lambda day: ([], rows[day])
        legs = self.times["learn"](days, {"CX735": [("HKG", "SIN")]})
        self.assertEqual(sorted(legs), [("CX657", "HKG", "SIN"), ("CX735", "HKG", "SIN")])
        self.assertEqual([len(legs["CX735", "HKG", "SIN"][what]) for what in ("off", "on", "long")], [7, 13, 6])
        # Printed at Hong Kong as 09:00; the wheels leave twenty minutes later, and Singapore is worked out from them.
        table = self.times["table_of"](days, {("CX657", "HKG", "SIN"): legs["CX657", "HKG", "SIN"]}, {("CX657", "HKG", "SIN"): {day: ("dep", 540) for day in days}}, 20, 8)
        self.assertEqual(table, {"CX": "657 HKGSIN 0900 1310+0 A333 1234567 p"})

    def test_newcomers(self):
        days = [f"2026-12-{day:02}" for day in range(7, 17)]
        flight = lambda call, kind="A320": {"call": call, "type": kind, "from": "ICN", "to": "NRT"}
        # Three a day to a timetable, under free characters, under taken ones and under none; one that flies whoever
        # hires it; one the list has; one in small aircraft; one nobody can name.
        rows = lambda n: [flight(f"{who}{100 + leg}") for who in ("NEW", "OLD", "BAR", "CPA", "WHO") for leg in range(3)] + [flight(f"JET{n * 10 + leg}") for leg in range(3)] + [flight(f"FLY{leg}", "C172") for leg in range(3)]
        self.times["newcomers"].__globals__["contents"] = lambda day: ([], rows(int(day[-2:])))
        with tempfile.TemporaryDirectory() as folder:
            os.makedirs(os.path.join(folder, "airlines", "schema-01"))
            with open(os.path.join(folder, "airlines", "schema-01", "airlines.csv"), "w") as file:
                file.write("Code,Name,ICAO,IATA\nNEW,New Air,NEW,1!\nOLD,Old Letters,OLD,CX\nBAR,Bare,BAR,\nJET,Jets,JET,\nFLY,Flying Club,FLY,\nCPA,Cathay Pacific,CPA,CX\n".replace("1!", "0X"))
            before = {"SEA": ["", "Seen Before", "2026-11-01"], "CPA": ["CX", "Listed Since", "2026-11-01"]}
            found = self.times["newcomers"](days, folder, before)
        self.assertEqual(found, {"SEA": ["", "Seen Before", "2026-11-01"], "BAR": ["", "Bare", "2026-12-07"], "NEW": ["0X", "New Air", "2026-12-07"], "OLD": ["", "Old Letters", "2026-12-07"]})
        self.assertEqual([self.times["parted"](name) for name in ("CX714", "3U8", "NEW101")], [("CX", "714"), ("3U", "8"), ("NEW", "101")])

    def test_kept_back(self):
        table = lambda count, minute="00", day="2026-12-25": {"asOf": day, "times": {"CX": ";".join(f"{one} HKGSIN 09{minute} 1310+0 A333 1 h" for one in range(1, count + 1))}}
        worse, before = self.times["worse"], table(100)
        self.assertEqual([worse(before, table(90)), worse(before, table(100, "25"))], ["", ""])
        self.assertIn("80 legs", worse(before, table(80)))
        self.assertIn("same time", worse(before, table(100, "45")))
        self.assertIn("older", worse(before, table(100, day="2026-12-24")))


if __name__ == "__main__":
    unittest.main()
