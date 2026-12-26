<div align="center">
  <h1>Flyprint</h1>
  <p><strong>Every flight leaves a print.</strong><br />The ones you have flown, kept. The next one, watched for you.</p>
  <p><a href="https://flyprint.org/?ref=gh-readme"><strong>Open flyprint.org</strong></a> · <a href="#look-up-any-flight-yourself">Open flight data</a> · <a href="HOW.md">How it works</a> · <a href="README.zh-CN.md">简体中文</a></p>
</div>

<p align="center"><a href="https://flyprint.org/?ref=gh-readme"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/overview-en.webp" /><img src="docs/assets/hero-en.webp" width="960" alt="The front page of flyprint.org: a flight from Amsterdam to Cape Town over a sunlit Africa, then an aircraft over the Urals at night on its way to Shanghai, then nine years of flights drawn on one globe" /></picture></a></p>

Give it a flight number and the day you flew, or two cities. The globe turns to that day. Keep adding, or drop in everything at once: screenshots, e-tickets, a spreadsheet, an export from Flighty, Flightradar24 or OpenFlights. You can start [without an account](https://flyprint.org/import?ref=gh-readme).

<p align="center"><img src="docs/assets/places-en.webp" width="960" alt="The Stats page: 203 flights and 417,521 km beside a night globe, the ground lit in a band under every route, and a list of cities with the nights spent in each" /></p>
<p align="center"><sub>Nine years at once: the cities, the nights in each, and every strip of the Earth that has passed under the wing.</sub></p>

<p align="center"><img src="docs/assets/two-en.webp" width="960" alt="Two travellers on one globe: 56 flights together, and before them the days both were in Beijing and in Bali without flying together" /></p>
<p align="center"><sub>Two people on one globe: where they crossed before their first flight together, and every one since.</sub></p>

<p align="center"><img src="docs/assets/year-film-en.webp" width="360" alt="A year of flights crossing the night globe one after another while the counts climb" /></p>
<p align="center"><sub>A year in fourteen seconds, made in your browser and yours to send.</sub></p>

## Look up any flight yourself

When did it really leave, which aircraft was it, and which way did it go? [`sky/`](sky/README.md) answers that for airline flights heard anywhere in the world since 17 February 2023. No key, no account, nothing to install.

```console
$ python3 sky/find.py LH454 2026-12-24 --path lh454.geojson

DLH454 FRA-SFO   D-AIXE   A359
  left   2026-12-24 10:30  Frankfurt
  landed 2026-12-24 12:53  San Francisco
  way    1,726 points in lh454.geojson
```

![The world's airline flights of one day as thin lines on black, dense over North America and Europe, blue where they flew by night, gold along the edge of the polar night](docs/assets/sky-day.webp)

<sub>55,158 flights heard at both ends on 23 December 2026, each in the colour of the sky it flew through. Data: [adsb.lol](https://adsb.lol) and its volunteers, ODbL. Few of them listen in mainland China, so it is almost empty here.</sub>

## How it works

[HOW.md](HOW.md) is the design from above: how one flight is found among all of them at no cost, how two satellites are made to look like one photograph, and how home is worked out from nothing but flights.

## What is open

- **The sky data** and its tools, here, made new every morning.
- **Flyprint 1.5.1**, the last version developed in the open: [source](https://github.com/billpwchan/flyprint/tree/v1.5.1) under the MIT licence, and a Docker image to [host yourself](https://github.com/billpwchan/flyprint/tree/v1.5.1#self-host).

Newer versions run at [flyprint.org](https://flyprint.org/?ref=gh-readme). An iPhone app is being made.

## Tell me

Something wrong, something missing, a flight that came out odd: [open an issue](https://github.com/billpwchan/flyprint/issues/new/choose) or write to [hello@flyprint.org](mailto:hello@flyprint.org). Please leave your own bookings out of public issues.

<sub>Made by [Bill Chan](https://billpwchan.art/?ref=gh-flyprint) with Claude Code. Travellers in the pictures are fictional. Sources and licences: [NOTICE](NOTICE).</sub>
