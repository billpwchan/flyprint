# Which side Mount Fuji is on

[`side.json`](side.json): for 87 directions in and out of Tokyo and Osaka, which window has the mountain, for how many minutes, and how near it is. Measured on 5,673 flights that were flown, not reckoned from a map: every tenth day of 2026, up to two flights a day in each direction. 2,849 of them are on the 42 directions between Tokyo and the rest of East Asia, South-East Asia and Japan that were measured first.

- `answer` is `left` or `right` where 90 flights of 100 had it there, `mostly …` from 70, `either` below. `null`: it was seldom within 150 km, and `why_no_side` says so.
- Clouds, haze and night are not in it: it tells where the mountain stood, not whether it showed.
- To and from Haneda the mountain is 98 km away at the runway already. Flights from across the Pacific come no nearer, and turn on their way in: there it may be on both sides.

`python3 measure.py 2026-01-03 36` measures again, `python3 table.py` makes the table. Each draws its flights at random, so the numbers move by a few.

Data: [adsb.lol](https://github.com/adsblol) and its volunteers, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), and so is the table.
