#!/usr/bin/env python3
"""side.json out of what measure.py wrote: for each route, which window has Mount Fuji."""
import collections
import json
import statistics

TOKYO = {"HND", "NRT"}
runs, days = [json.loads(line) for line in open("runs.jsonl")], [json.loads(line) for line in open("days.jsonl")]
routes, heard, on = collections.defaultdict(list), collections.Counter(), collections.Counter()
for run in runs:
    routes[run["from"], run["to"]].append(run)
for day in days:
    for route, flights in day["heard"].items():
        heard[route] += flights
        on[route] += 1


def spread(values):
    values = sorted(values)
    return {"p25": round(values[len(values) // 4]), "median": round(statistics.median(values)), "p75": round(values[3 * len(values) // 4])}


def row(a, b, flights):
    whole = [run for run in flights if "km" in run]
    measured, near = len(whole) + sum(bool(run.get("far")) for run in flights), [run for run in whole if run["km"] <= 150]
    told = {"from": a, "to": b, "heard": heard[f"{a}-{b}"], "measured": measured}
    if measured < 20:
        return {**told, "answer": None, "why_no_side": "fewer than 20 flights measured"}
    told["passes_within_150km_pct"] = round(100 * len(near) / measured)
    if whole:
        told["nearest_km"] = spread([run["km"] for run in whole])
    seen = [run for run in near if run["min_L"] + run["min_R"] >= 1]
    if len(seen) < 20:
        return {**told, "answer": None, "why_no_side": "fewer than 20 of the measured flights had it in view within 150 km"}
    left = round(100 * sum(run["min_L"] > run["min_R"] for run in seen) / len(seen))
    told["fuji_side"] = {"left_pct": left, "right_pct": 100 - left, "flights": len(seen), "minutes_in_view": spread([max(run["min_L"], run["min_R"]) for run in seen]),
                         "also_on_the_other_side_pct": round(100 * sum(min(run["min_L"], run["min_R"]) >= 2 for run in seen) / len(seen))}
    sided, landing = [run for run in near if run["side"]], b in TOKYO or b == "KIX" and a not in TOKYO
    left_then = round(100 * sum(run["side"] == "L" for run in sided) / len(sided))
    told["at_the_nearest"] = {"left_pct": left_then, "right_pct": 100 - left_then, "km": round(statistics.median(run["km"] for run in near)),
                              "minutes_before_landing" if landing else "minutes_after_takeoff": round(statistics.median(run["before_on" if landing else "after_off"] for run in near)),
                              "altitude_m": round(statistics.median(run["alt_ft"] * 0.3048 for run in near if isinstance(run["alt_ft"], (int, float))))}
    more, side = max(left, 100 - left), "left" if left > 50 else "right"
    return {**told, "answer": side if more >= 90 else f"mostly {side}" if more >= 70 else "either"}


out = [row(a, b, flights) for (a, b), flights in sorted(routes.items(), key=lambda entry: (entry[0][0] in TOKYO, entry[0]))]
side = {
    "source": "adsb.lol globe history, ODbL 1.0",
    "mountain": [35.3606, 138.7274],
    "days": f"every tenth day from {min(day['day'] for day in days)} to {max(day['day'] for day in days)}; up to two flights a day of each route, drawn at random",
    "flights_measured": sum(route["measured"] for route in out),
    "left_out": dict(collections.Counter(run["why"] for run in runs if "why" in run and not run.get("far"))),
    "fuji_side": "which cabin window has the mountain: the side on which it stood longer, 30 to 150 degrees off the nose, within 150 km, above 3000 ft",
    "at_the_nearest": "the single moment it was nearest, in the air; Haneda itself is 98 km from it, so on flights that never come nearer this is the runway; for which seat to take use fuji_side",
    "answer": "the side that had it on 90 flights of 100 or more; 'mostly' from 70; 'either' below that",
    "not_said": "whether it could be seen: clouds, haze and night are not in it",
    "routes": out,
}
with open("side.json", "w") as file:
    file.write(json.dumps(side, indent=1) + "\n")
for route in out:
    print(f"{route['from']}-{route['to']}", route["measured"], route.get("passes_within_150km_pct"), (route.get("fuji_side") or {}).get("left_pct"), route["answer"])
