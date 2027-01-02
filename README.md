<div align="center">
  <img src="docs/assets/mark.svg" width="76" alt="" />
  <h1>Flyprint</h1>
  <p><strong>Every flight you’ve taken, on one globe</strong><br />Replay any flight along its actual route, save it as a video, and follow gates and delays for the next one.</p>
  <p><a href="https://flyprint.org/?ref=gh-readme"><strong>Open flyprint.org</strong></a> · <a href="https://apps.apple.com/app/id6853458448?ct=gh-readme&amp;mt=8"><strong>App Store</strong></a> · <a href="#open-flight-data">Open flight data</a> · <a href="HOW.md">How it works</a> · <a href="README.zh-CN.md">简体中文</a></p>
</div>

<p align="center"><a href="https://flyprint.org/?ref=gh-readme"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/overview-en.webp" /><img src="docs/assets/hero-en.webp" width="960" alt="The front page of flyprint.org: dusk falls on a photographed globe and ten years of flights draw themselves over the city lights, 203 of them. Hong Kong is typed and every way out of it lights up; Tokyo, and one line is left; 4 December 2019, and the sun and the clouds of that day come out over it" /></picture></a></p>

Enter a flight number, or where you flew from and to, and choose the date. Past flights can be imported all at once from screenshots, e-tickets, a spreadsheet, or an export from Flighty, Flightradar24 or OpenFlights. [No account needed](https://flyprint.org/import?ref=gh-readme).

<p align="center"><a href="https://flyprint.org/flights/DEMO-265?hl=en&amp;fly=1&amp;ref=gh-readme"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/refly-still-en.webp" /><img src="docs/assets/refly-en.webp" width="72%" alt="A flight being replayed: Amsterdam to Cape Town on 4 December 2025, up through the cloud over Geneva, across the Sahara in the afternoon, into the sunset seen from the right-hand window, and down to Cape Town at night" /></picture></a>&nbsp;<a href="https://flyprint.org/flights/DEMO-265?hl=en&amp;ref=gh-readme"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/card-flight-en.webp" /><img src="docs/assets/film-en.webp" width="25.3%" alt="The same flight saved as a vertical video: out of Amsterdam, over the Sahara, sunset at 18:23, down to Cape Town at night, ending on a card with the route and the times" /></picture></a></p>
<p align="center"><sub>A replay follows the actual route, with that day’s clouds and sunlight. On the right is the same flight saved as a 22-second video, which you can make on your phone. <a href="https://flyprint.org/flights/DEMO-265?hl=en&amp;fly=1&amp;ref=gh-readme">Replay this flight</a></sub></p>

<p align="center"><a href="https://flyprint.org/?year=2025&amp;hl=en&amp;ref=gh-readme"><img src="docs/assets/trips-en.webp" width="860" alt="Three screens of a phone: the trips of 2025, each with a photograph of where it went, Barcelona, Cape Town, Marrakech, Copenhagen, Nice and London; the page of the trip to Cape Town, under Table Mountain at sunset; and every city this traveller has flown to as a wall of photographs" /></a></p>
<p align="center"><sub>Flights are gathered into trips, each with a photograph of the place, and another one every time you go back. Photographs from Wikimedia Commons, <a href="https://flyprint.org/sources/photographs?hl=en">by these photographers</a>.</sub></p>

<p align="center"><img src="docs/assets/places-en.webp" width="960" alt="The Places page: on a globe at night the countries and provinces this traveller has been to lie in daylight. Beside it are all 24 countries and regions, each cut out of the satellite picture, with the year of the first visit" /></p>
<p align="center"><sub>Countries and regions you have visited are shown in daylight, the rest of the world at night.</sub></p>

<p align="center"><img src="docs/assets/year-film-en.webp" width="188" alt="A year of flights crossing the night globe one after another while the counts climb" />&nbsp;&nbsp;<img src="docs/assets/card-places-en.webp" width="188" alt="The picture of the places somebody has been to: 24 countries and regions under a globe where they are lit" />&nbsp;&nbsp;<img src="docs/assets/card-flight-en.webp" width="188" alt="The picture of one flight: Amsterdam to Cape Town, from daylight into the night" />&nbsp;&nbsp;<img src="docs/assets/card-two-en.webp" width="188" alt="The picture of two travellers: 56 flights together" /></p>
<p align="center"><sub>Share a 14-second review of your year, the places you have visited, a single flight, or the flights two people have taken together. Images and videos are made in your browser.</sub></p>

## Open flight data

[`sky/`](sky/README.md) covers airline flights picked up by receivers around the world since 17 February 2023. Look up when a flight actually left and landed, which aircraft flew it, and the route it took. No API key, account or installation needed.

```console
$ python3 sky/find.py LH454 2026-12-24 --path lh454.geojson

DLH454 FRA-SFO   D-AIXE   A359
  left   2026-12-24 10:30  Frankfurt
  landed 2026-12-24 12:53  San Francisco
  way    1,726 points in lh454.geojson
```

![The world's airline flights of one day as thin lines on black, dense over North America and Europe, blue where they flew by night, gold along the edge of the polar night](docs/assets/sky-day.webp)

<sub>The 55,158 flights recorded at both take-off and landing on 23 December 2026, coloured by the sky along the way. Data from [adsb.lol](https://adsb.lol) and its volunteers, under the ODbL. There are few receivers in mainland China, so hardly any flights are shown there.</sub>

## How it works

[HOW.md](HOW.md) gives an overview of the design: how a single flight is found among all the world’s flights at no cost, how images from two satellites are matched to look like one, and how a home city is worked out from flights alone.

## What is open

- **The flight data**, and the tools that build and search it: in this repository, updated every morning.
- **Flyprint 1.5.1**, the last open-source version: [source code](https://github.com/billpwchan/flyprint/tree/v1.5.1) under the MIT licence, with a Docker image you can [host yourself](https://github.com/billpwchan/flyprint/tree/v1.5.1#self-host).

Newer versions are available at [flyprint.org](https://flyprint.org/?ref=gh-readme). The app for iPhone, iPad and Apple Watch is on the [App Store](https://apps.apple.com/app/id6853458448?ct=gh-readme&mt=8).

## Feedback

If you find a mistake, a missing feature or a flight that looks wrong, [open an issue](https://github.com/billpwchan/flyprint/issues/new/choose) or email [hello@flyprint.org](mailto:hello@flyprint.org). Issues are public, so please do not include your own bookings.

<sub>Made by [Bill Chan](https://billpwchan.art/?ref=gh-flyprint) with Claude Code. The travellers in the pictures are fictional. Sources and licences: [NOTICE](NOTICE).</sub>
