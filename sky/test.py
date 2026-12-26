"""python3 sky/test.py: made-up aircraft, nothing fetched."""
import json
import os
import runpy
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
DAY = runpy.run_path(os.path.join(HERE, "day.py"))
DAY["load_airports"]()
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


if __name__ == "__main__":
    unittest.main()
