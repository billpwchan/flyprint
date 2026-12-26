"""python3 sky/test.py: made-up aircraft, nothing fetched from anywhere but this machine."""
import contextlib
import http.server
import importlib.util
import io
import json
import os
import runpy
import sys
import tarfile
import tempfile
import threading
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
# Under its own name, for its workers look what they are given up by it.
spec = importlib.util.spec_from_file_location("day", os.path.join(HERE, "day.py"))
day_py = sys.modules["day"] = importlib.util.module_from_spec(spec)
spec.loader.exec_module(day_py)
DAY = vars(day_py)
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
