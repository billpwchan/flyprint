<div align="center">
  <img src="docs/assets/mark.svg" width="76" alt="" />
  <h1>Flyprint</h1>
  <p><strong>Every flight you’ve taken, on one globe.</strong><br />Fly any of them again, and keep it as a video. Gate changes and delays for the next one show up as they happen.</p>
  <p><a href="https://flyprint.org/?ref=gh-readme"><strong>Open flyprint.org</strong></a> · <a href="#look-up-any-flight-yourself">Open flight data</a> · <a href="HOW.md">How it works</a> · <a href="README.zh-CN.md">简体中文</a></p>
</div>

<p align="center"><a href="https://flyprint.org/?ref=gh-readme"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/overview-en.webp" /><img src="docs/assets/hero-en.webp" width="960" alt="The front page of flyprint.org: dusk falls on a photographed globe and ten years of flights draw themselves over the city lights, 203 of them. Hong Kong is typed and every way out of it lights up; Tokyo, and one line is left; 4 December 2019, and the sun and the clouds of that day come out over it" /></picture></a></p>

Give it two cities or a flight number, then the day you flew. The globe goes there, and turns to that day. Keep adding, or drop in everything at once: screenshots, e-tickets, a spreadsheet, an export from Flighty, Flightradar24 or OpenFlights. You can start [without an account](https://flyprint.org/import?ref=gh-readme).

<p align="center"><a href="https://flyprint.org/flights/DEMO-265?hl=en&amp;fly=1&amp;ref=gh-readme"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/refly-still-en.webp" /><img src="docs/assets/refly-en.webp" width="72%" alt="A flight flown again: Amsterdam to Cape Town on 4 December 2025, up through the cloud over Geneva, across the Sahara in the afternoon, and into the sunset seen from the right-hand window" /></picture></a>&nbsp;<a href="https://flyprint.org/flights/DEMO-265?hl=en&amp;ref=gh-readme"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/card-flight-en.webp" /><img src="docs/assets/film-en.webp" width="25.3%" alt="The same flight kept as an upright video: out of Amsterdam, over the Sahara, sunset at 18:23, down to Cape Town at night, ending on a card with the route and the times" /></picture></a></p>
<p align="center"><sub>Fly it again: the way it really went, over the ground, the clouds and the sun of that day. On the right, the same flight kept as a video: 22 seconds, and your phone can make it. <a href="https://flyprint.org/flights/DEMO-265?hl=en&amp;fly=1&amp;ref=gh-readme">Try this one</a>.</sub></p>

<p align="center"><img src="docs/assets/places-en.webp" width="960" alt="The Places page: on a globe at night the countries and provinces this traveller has been to lie in daylight. Beside it are all 24 countries and regions, each cut out of the satellite picture, with the year of the first visit" /></p>
<p align="center"><sub>Where you have been lies in daylight. The rest of the world is still dark.</sub></p>

<p align="center"><img src="docs/assets/year-film-en.webp" width="188" alt="A year of flights crossing the night globe one after another while the counts climb" />&nbsp;&nbsp;<img src="docs/assets/card-places-en.webp" width="188" alt="The picture of the places somebody has been to: 24 countries and regions under a globe where they are lit" />&nbsp;&nbsp;<img src="docs/assets/card-flight-en.webp" width="188" alt="The picture of one flight: Amsterdam to Cape Town over a sunlit Africa" />&nbsp;&nbsp;<img src="docs/assets/card-two-en.webp" width="188" alt="The picture of two travellers: 56 flights together" /></p>
<p align="center"><sub>To send to somebody: a year in fourteen seconds, the places you have been, one flight, or everything you two have flown together. Made in your browser.</sub></p>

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
