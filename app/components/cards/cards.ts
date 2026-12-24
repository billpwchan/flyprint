import type { Flight, Person } from "../../lib/data";
import { carrierAssets } from "../../lib/data";
import { describeSky, formatDuration, formatLegDate, formatNumber, ui } from "../../lib/copy";
import { isRough } from "../../lib/insights";
import { lightRGBA, skyAlong, type Sky } from "../../lib/daylight";
import { localModel } from "../../lib/fleet";
import { brandName, carrierName, type Locale } from "../../lib/i18n";
import { MARK } from "../../lib/mark.mjs";
import { bowsOf, sideOf } from "../../lib/network";
import { toneColor } from "../../lib/palette";
import { airportOfMetro, cityOf, coordinatesOf, countriesIn, countryOf, metroOf, positionOf } from "../../lib/places";
import { dayOf, dayText, residenceOf } from "../../lib/residence";
import { tripFacts } from "../../lib/titles";
import type { Trip } from "../../lib/trips";
import { FAR_KM, type Reunion, type Story } from "../../lib/between";
import { H, hasStrands, january, strandsOf, W, yearsOf } from "../pair/shape";
import { aircraftType } from "../../lib/aircraft/catalog";
import { draw as drawAircraft } from "../../lib/aircraft/profile";
import type { LngLat } from "../../lib/geo";
import { arcPath, CARD, drawDots, drawGround, drawStill, frame, layerLike, levelOf, lightArcs, loadWorld, pixelsOf, projector, strokeArc, traceArcs, viewOf, type ArcSpec, type DotSpec, type Still, type Traced } from "./globe";
import { ARC_SETTLE, ease, flown, FPS, planFilm, ramp } from "./timeline";
import { oldestFirst } from "../../lib/order";

// Pictures made to be sent: a year (or every year), a trip, a flight. Each is
// the night globe with the flights drawn as light, and time in the air shown
// as the colour of the sky outside the window. The same cards as the iOS app
// (ios/Flyprint/Features/Cards.swift), laid out on a 360 × 480 point card and
// printed at four times that, 1440 × 1920.

export type CardRequest = { kind: "year"; year: number | null } | { kind: "trip"; trip: Trip } | { kind: "flight"; flight: Flight; ordinal: number | null } | { kind: "pair"; pair: PairCard };
// Two people on one card: the flights they shared, and the distance between
// them over the years. Neither one's own flights are on it, unless they have
// never flown together: then the two that brought them nearest are.
export type PairCard = {
  id: string;
  names: [string, string];
  colors: { me: string; both: string; them: string };
  flown: Flight[];
  near: Flight[];
  story: Story;
  me: (string | undefined)[];
  them: (string | undefined)[];
  since: number;
  // The nearest they came before flying together, in words that suit either reader.
  crossing: { title: string; date: string } | null;
  crossed: number;
};
export type CardContext = { locale: Locale; owner: Person; flown: Flight[] };

type Ctx = CanvasRenderingContext2D & { letterSpacing?: string };
const SUN = "rgb(255, 209, 153)";
const t = (locale: Locale, hans: string, hant: string, en: string) => locale === "en" ? en : locale === "zh-Hant" ? hant : hans;
const white = (alpha: number) => `rgba(255, 255, 255, ${alpha})`;

// MARK: The sky, for print

// The app's sky colours, with night lifted enough to read on a dark card.
function cardSky(degrees: number) {
  const [r, g, b, a] = lightRGBA(degrees);
  const alpha = Math.min(1, Math.max(0.42, 0.42 + (0.58 * (a - 0.24)) / (0.86 - 0.24)));
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha.toFixed(3)})`;
}

type Stops = [number, string][];
// A flight whose time nobody wrote down has no sky to show, and stays a plain light.
const NO_SKY = "rgba(206, 214, 228, 0.5)";
function skyStops(sky: Sky | null): Stops {
  if (!sky || !sky.light.length) return [[0, NO_SKY], [1, NO_SKY]];
  const step = Math.max(1, Math.floor(sky.light.length / 24));
  return sky.light.filter((_, index) => index % step === 0 || index === sky.light.length - 1).map((point) => [point.at, cardSky(point.degrees)]);
}

function gradient(ctx: CanvasRenderingContext2D, stops: Stops, x0: number, y0: number, x1: number, y1: number) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [at, color] of stops) g.addColorStop(Math.min(1, Math.max(0, at)), color);
  return g;
}

const skyOf = (flight: Flight) => flight.departAt && flight.durationMinutes > 0
  ? skyAlong(coordinatesOf(flight.origin), coordinatesOf(flight.destination), flight.departAt, flight.durationMinutes)
  : null;

// What the colours mean, said only of flights that have them.
function skyNote(flights: Flight[], locale: Locale, words: { all: [string, string, string]; some: [string, string, string]; none: [string, string, string] }) {
  const timed = flights.filter((flight) => skyOf(flight)).length;
  return t(locale, ...words[timed === flights.length ? "all" : timed ? "some" : "none"]);
}
// Time worked out from the distance is said as such.
const aloftWords = (rough: boolean, said: string, locale: Locale) => rough ? t(locale, `约 ${said}`, `約 ${said}`, `about ${said}`) : said;

// MARK: Type

let family = "system-ui, sans-serif";
function font(ctx: Ctx, size: number, weight: number, tracking = 0) {
  ctx.font = `${weight} ${size}px ${family}`;
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${tracking}px`;
}
// Where a line's baseline sits under its top, as SwiftUI sets the system font.
const ascent = (size: number) => size * 0.952;
const lineHeight = (size: number) => size * 1.193;

function text(ctx: Ctx, value: string, x: number, baseline: number, size: number, weight: number, alpha: number, align: CanvasTextAlign = "left", tracking = 0) {
  font(ctx, size, weight, tracking);
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = white(alpha);
  ctx.fillText(value, x, baseline);
  return ctx.measureText(value).width;
}

function measure(ctx: Ctx, value: string, size: number, weight: number, tracking = 0) {
  font(ctx, size, weight, tracking);
  return ctx.measureText(value).width;
}

// A soft light around a small shape, in one colour: only the shape's blurred
// shadow is drawn (the shape itself is put far off the card), and added to
// what is under it, so neighbouring glows join without seams; or laid over it,
// where many marks stand close and their light must not pile up.
function glow(ctx: Ctx, shape: () => void, color: string, blur: number, strength: number, added = true) {
  const away = 4000, px = pixelsOf(ctx);
  ctx.save();
  ctx.globalCompositeOperation = added ? "lighter" : "source-over";
  ctx.shadowColor = color;
  ctx.shadowBlur = blur * 2 * px;
  ctx.shadowOffsetX = away * px;
  ctx.globalAlpha *= strength;
  ctx.translate(-away, 0);
  // Opaque, so the light's strength is the colour's own alpha alone.
  ctx.fillStyle = "#fff";
  shape();
  ctx.fill();
  ctx.restore();
}

// A glow under a bar of sky (level or upright), each stretch of it in its own
// colour, `thickness` across before the blur.
function glowAlong(ctx: Ctx, stops: Stops, from: [number, number], to: [number, number], thickness: number, blur: number, strength: number, added = true) {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const pieces = Math.max(1, Math.min(24, Math.round(length / 4)));
  const colorAt = (at: number) => stops.reduce((best, stop) => Math.abs(stop[0] - at) < Math.abs(best[0] - at) ? stop : best, stops[0])[1];
  const level = Math.abs(to[0] - from[0]) >= Math.abs(to[1] - from[1]);
  for (let i = 0; i < pieces; i++) {
    const a = i / pieces, b = (i + 1) / pieces;
    const x0 = from[0] + (to[0] - from[0]) * a, x1 = from[0] + (to[0] - from[0]) * b;
    const y0 = from[1] + (to[1] - from[1]) * a, y1 = from[1] + (to[1] - from[1]) * b;
    glow(ctx, () => {
      ctx.beginPath();
      if (level) ctx.rect(Math.min(x0, x1), y0 - thickness / 2, Math.abs(x1 - x0), thickness);
      else ctx.rect(x0 - thickness / 2, Math.min(y0, y1), thickness, Math.abs(y1 - y0));
    }, colorAt((a + b) / 2), blur, strength, added);
  }
}

// A soft copy of whatever `draw` paints in a box, in its own colours: drawn
// into a layer, blurred by halving it a few times and stretching it back
// (canvas filters aren't in every browser), then laid over the card.
function soft(ctx: Ctx, box: [number, number, number, number], sigma: number, strength: number, draw: (layer: CanvasRenderingContext2D) => void) {
  const s = pixelsOf(ctx), pad = sigma * 3;
  const halvings = Math.max(1, Math.round(Math.log2((sigma * s) / 0.7)));
  const k = 2 ** halvings;
  const w = Math.ceil(((box[2] + pad * 2) * s) / k) * k, h = Math.ceil(((box[3] + pad * 2) * s) / k) * k;
  const x = box[0] - pad, y = box[1] - pad;
  let layer = document.createElement("canvas");
  layer.width = w;
  layer.height = h;
  const l = layer.getContext("2d")!;
  l.setTransform(s, 0, 0, s, -x * s, -y * s);
  draw(l);
  const spent = [layer];
  for (let i = 0; i < halvings; i++) {
    const next = document.createElement("canvas");
    next.width = layer.width / 2;
    next.height = layer.height / 2;
    const c = next.getContext("2d")!;
    c.imageSmoothingQuality = "high";
    c.drawImage(layer, 0, 0, next.width, next.height);
    spent.push(next);
    layer = next;
  }
  ctx.save();
  ctx.globalAlpha *= strength;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(layer, x, y, w / s, h / s);
  ctx.restore();
  // Released at once: Safari caps the memory all canvases on a page may hold.
  for (const canvas of spent) canvas.width = canvas.height = 0;
}

// Where the sun came up or went down: a warm point in its own light.
function sunDot(ctx: Ctx, x: number, y: number, radius: number, blur = 2.2) {
  glow(ctx, () => { ctx.beginPath(); ctx.arc(x, y, radius * 2, 0, Math.PI * 2); }, "rgba(255, 209, 153, 0.9)", blur, 1);
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = SUN;
  ctx.fill();
}

// MARK: What every card shares

function brandMark(ctx: Ctx, x: number, y: number, width: number) {
  const k = width / 52;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.strokeStyle = MARK.colors.horizon;
  ctx.lineWidth = 0.8;
  ctx.stroke(new Path2D(MARK.horizon));
  const trail = ctx.createLinearGradient(MARK.home.x, 0, MARK.head.x, 0);
  trail.addColorStop(0, MARK.colors.trailFrom);
  trail.addColorStop(0.55, MARK.colors.trailMid);
  trail.addColorStop(1, MARK.colors.trailTo);
  ctx.fillStyle = trail;
  ctx.fill(new Path2D(MARK.trail));
  for (const [spot, colour] of [[MARK.home, MARK.colors.home], [MARK.head, MARK.colors.head]] as const) {
    ctx.beginPath();
    ctx.arc(spot.x, spot.y, spot.r, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.fill();
  }
  ctx.restore();
}

const HEADER = { top: 22, height: 17 * 44 / 52 };
function header(ctx: Ctx, locale: Locale, right: string) {
  const middle = HEADER.top + HEADER.height / 2;
  brandMark(ctx, CARD.margin, HEADER.top, 17);
  text(ctx, brandName[locale], CARD.margin + 23, middle + 3.5, 10, 600, 0.92);
  headerRight(ctx, right, 0.42);
}

function headerRight(ctx: Ctx, right: string, alpha: number) {
  text(ctx, right, CARD.width - CARD.margin, HEADER.top + HEADER.height / 2 + 2.8, 8, 500, alpha, "right");
}

// The canonical address, not whichever host this page happens to be open on.
function site() {
  const canonical = document.querySelector<HTMLMetaElement>('meta[property="og:url"]')?.content;
  return new URL(canonical || location.origin).host.replace(/^www\./, "");
}

const FOOTER_BASELINE = CARD.height - 20 - 1.6;
function footer(ctx: Ctx, note: string) {
  text(ctx, note, CARD.margin, FOOTER_BASELINE, 6.5, 500, 0.42);
  text(ctx, site(), CARD.width - CARD.margin, FOOTER_BASELINE, 6.5, 500, 0.42, "right");
}

// The globe behind a card, fading out under the card's own text.
function fades(ctx: Ctx, top: number, bottom: number) {
  const upper = ctx.createLinearGradient(0, 0, 0, top + 18);
  upper.addColorStop(0, "rgba(7, 8, 11, 0.92)");
  upper.addColorStop(1, "rgba(7, 8, 11, 0)");
  ctx.fillStyle = upper;
  ctx.fillRect(0, 0, CARD.width, top + 18);
  const from = bottom - 28, height = CARD.height - from;
  const lower = ctx.createLinearGradient(0, from, 0, CARD.height);
  lower.addColorStop(0, "rgba(7, 8, 11, 0)");
  lower.addColorStop(0.55, "rgba(7, 8, 11, 0.96)");
  lower.addColorStop(1, "rgba(7, 8, 11, 0.96)");
  ctx.fillStyle = lower;
  ctx.fillRect(0, from, CARD.width, height);
}

// MARK: Names on the globe

type Wanted = { code: string; text: string; at: LngLat; strong: boolean };
type Box = [number, number, number, number];

// The flights as drawn on the card, as points no more than 3 apart.
function traced(still: Still) {
  const { project } = viewOf(still.camera, still.middle);
  const points: [number, number][] = [];
  for (const arc of still.arcs) {
    let last: [number, number] | null = null;
    for (const p of arcPath(arc.from, arc.to, arc.bow)) {
      const point = project(p);
      if (point && last) {
        const steps = Math.ceil(Math.hypot(point[0] - last[0], point[1] - last[1]) / 3);
        for (let i = 1; i < steps; i++) points.push([last[0] + ((point[0] - last[0]) * i) / steps, last[1] + ((point[1] - last[1]) * i) / steps]);
      }
      if (point) points.push(point);
      last = point;
    }
  }
  return points;
}

type Placed = { code: string; text: string; x: number; baseline: number; size: number; weight: number; alpha: number };

// Each name beside its city where it fits: right, left, above, below; clear of
// the names already placed and of the card's own text, and off the flights'
// lines where any side allows it.
function placeNames(ctx: Ctx, wanted: Wanted[], still: Still, avoid: Box[], limit: number) {
  const project = projector(still);
  const taken = [...avoid];
  const line = traced(still);
  const placed: Placed[] = [];
  let count = 0;
  const hits = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const crossed = (box: Box) => line.reduce((count, [x, y]) => count + (x > box[0] && x < box[2] && y > box[1] && y < box[3] ? 1 : 0), 0);
  for (const item of wanted) {
    if (count >= limit) break;
    const dot = project(item.at);
    if (!dot) continue;
    const size = item.strong ? 9 : 8, weight = item.strong ? 600 : 500;
    const w = Math.ceil(measure(ctx, item.text, size, weight)), h = Math.ceil(lineHeight(size));
    const gap = 5;
    const spots: [number, number][] = [[dot[0] + gap + w / 2, dot[1]], [dot[0] - gap - w / 2, dot[1]], [dot[0], dot[1] - gap - h / 2], [dot[0], dot[1] + gap + h / 2]];
    const fits = spots.map(([x, y]) => ({ x, y, box: [x - w / 2 - 2, y - h / 2 - 1, x + w / 2 + 2, y + h / 2 + 1] as Box }))
      .filter(({ box }) => box[0] >= 12 && box[1] >= 12 && box[2] <= CARD.width - 12 && box[3] <= CARD.height - 12 && !taken.some((other) => hits(other, box)));
    // Where no side is clear, the one with the least light behind it.
    const pick = fits.map((spot) => ({ ...spot, light: crossed(spot.box) })).reduce<(typeof fits)[number] & { light: number } | null>((best, spot) => !best || spot.light < best.light ? spot : best, null);
    if (pick) {
      const { x, y, box } = pick;
      taken.push(box, [dot[0] - 3, dot[1] - 3, dot[0] + 3, dot[1] + 3]);
      placed.push({ code: item.code, text: item.text, x, baseline: y - h / 2 + ascent(size) - (h - size * 1.193) / 2, size, weight, alpha: item.strong ? 0.92 : 0.66 });
      count++;
    }
  }
  return placed;
}

function drawNames(ctx: Ctx, placed: Placed[], shown: (name: Placed) => number = () => 1) {
  const px = pixelsOf(ctx);
  for (const name of placed) {
    const alpha = shown(name);
    if (alpha <= 0) continue;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.shadowColor = "rgba(0, 0, 0, 0.9)";
    ctx.shadowBlur = 2.5 * 2 * px;
    // Dark behind the letters first, so a name over the brightest routes still reads.
    font(ctx, name.size, name.weight, 0);
    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = "rgba(6, 9, 14, 0.62)";
    ctx.strokeText(name.text, name.x, name.baseline);
    text(ctx, name.text, name.x, name.baseline, name.size, name.weight, name.alpha, "center");
    ctx.restore();
  }
}

function names(ctx: Ctx, wanted: Wanted[], still: Still, avoid: Box[], limit: number) {
  drawNames(ctx, placeNames(ctx, wanted, still, avoid, limit));
}

const bands = (top: number, bottom: number): Box[] => [[0, 0, CARD.width, top], [0, bottom - 4, CARD.width, CARD.height]];

// The flights as light on the globe, framed in the band between the card's text.
function still(flights: Flight[], owner: Person | ((flight: Flight) => string), top: number, bottom: number, directed: boolean, width: number): Still {
  const colorOf = typeof owner === "function" ? owner : () => toneColor(owner.tone);
  const bows = bowsOf(flights);
  const arcs: ArcSpec[] = flights.flatMap((flight) => {
    const from = positionOf(flight.origin), to = positionOf(flight.destination);
    return from && to ? [{ from, to, bow: bows.get(flight.id) ?? 0.07, color: colorOf(flight), alpha: directed ? 1 : 0.75, width }] : [];
  });
  const visits = new Map<string, number>();
  for (const flight of flights) for (const code of [flight.origin, flight.destination]) visits.set(code, (visits.get(code) ?? 0) + 1);
  const dots: DotSpec[] = [...visits].flatMap(([code, count]) => {
    const at = positionOf(code);
    return at ? [{ code, at, radius: directed ? 2.2 : count >= 10 ? 1.9 : 1.4, alpha: directed ? 1 : 0.8 }] : [];
  });
  const middle: [number, number] = [CARD.width / 2, (top + bottom) / 2 + 2];
  return { arcs, dots, camera: frame(arcs, middle, (bottom - top) / 2 - 6), middle, directed, glow: directed ? 6 : 5, glowGain: directed ? 0.24 : 0.2 };
}

// MARK: Words

function distance(km: number, locale: Locale) {
  if (locale !== "en") {
    if (km >= 10_000) return `${formatNumber(km / 10_000, locale, 1).replace(/\.0$/, "")} ${t(locale, "万公里", "萬公里", "")}`;
    return `${formatNumber(km, locale)} 公里`;
  }
  // No more figures than the distance is good for.
  const rounded = km >= 100_000 ? Math.round(km / 1000) * 1000 : km >= 10_000 ? Math.round(km / 100) * 100 : Math.round(km);
  return `${formatNumber(rounded, locale)} km`;
}

function sunsLine(rises: number, sets: number, locale: Locale) {
  if (!rises && !sets) return null;
  const rise = t(locale, `${rises} 次日出`, `${rises} 次日出`, rises === 1 ? "1 sunrise" : `${rises} sunrises`);
  const set = t(locale, `${sets} 次日落`, `${sets} 次日落`, sets === 1 ? "1 sunset" : `${sets} sunsets`);
  const both = rises && sets ? t(locale, `${rise}、${set}`, `${rise}、${set}`, `${rise} and ${set}`) : rises ? rise : set;
  return t(locale, `途中 ${both}`, `途中 ${both}`, `${both} on the way`);
}

// "2026年11月26日至27日" / "26–27 Nov 2026", the year said once.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// One day in few words: 2019.05.07, or the way English writes it.
function dayWhole(date: string, locale: Locale) {
  return locale === "en" ? span(date, date, locale) : date.replaceAll("-", ".");
}
function dayAlone(date: string, locale: Locale) {
  return locale === "en" ? `${Number(date.slice(8))} ${MONTHS[Number(date.slice(5, 7)) - 1]}` : date.slice(5).replace("-", ".");
}

function span(start: string, end: string, locale: Locale) {
  const [sy, sm, sd] = start.split("-").map(Number), [ey, em, ed] = end.split("-").map(Number);
  if (locale === "en") {
    if (start === end) return `${sd} ${MONTHS[sm - 1]} ${sy}`;
    if (sy === ey && sm === em) return `${sd}–${ed} ${MONTHS[sm - 1]} ${sy}`;
    if (sy === ey) return `${sd} ${MONTHS[sm - 1]} – ${ed} ${MONTHS[em - 1]} ${sy}`;
    return `${sd} ${MONTHS[sm - 1]} ${sy} – ${ed} ${MONTHS[em - 1]} ${ey}`;
  }
  if (start === end) return `${sy}年${sm}月${sd}日`;
  if (sy === ey && sm === em) return `${sy}年${sm}月${sd}日至${ed}日`;
  if (sy === ey) return `${sy}年${sm}月${sd}日至${em}月${ed}日`;
  return `${sy}年${sm}月${sd}日至${ey}年${em}月${ed}日`;
}

// The sun's line beside a figure: a warm dot, then the words, right-aligned.
function sunsRight(ctx: Ctx, line: string | null, baseline: number) {
  if (!line) return;
  const w = text(ctx, line, CARD.width - CARD.margin, baseline, 8, 500, 0.62, "right");
  sunDot(ctx, CARD.width - CARD.margin - w - 5.5, baseline - 2.8, 1.5);
}

// MARK: A year

type Mark = { flight: number; minutes: number; stops: Stops; suns: number[] };

const DAY = 86_400_000;
const dayIndex = (from: string, date: string) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

function yearStory(flown: Flight[], year: number | null, locale: Locale) {
  const flights = flown.filter((flight) => sideOf(flight) !== "them" && (year === null || flight.year === year)).sort(oldestFirst);
  const years = [...new Set(flights.map((flight) => flight.year))].sort((a, b) => a - b);
  const firstYear = year ?? years[0] ?? new Date().getUTCFullYear(), lastYear = year ?? years.at(-1) ?? firstYear;
  const start = `${firstYear}-01-01`;
  let sunrises = 0, sunsets = 0;
  const skies = flights.map(skyOf);
  const byDay = new Map<number, Mark[]>();
  flights.forEach((flight, index) => {
    const sky = skies[index];
    for (const event of sky?.events ?? []) if (event.kind === "sunrise") sunrises++; else sunsets++;
    const day = dayIndex(start, flight.date);
    const list = byDay.get(day) ?? [];
    list.push({ flight: index, minutes: flight.durationMinutes, stops: skyStops(sky), suns: (sky?.events ?? []).map((event) => event.minute / Math.max(1, flight.durationMinutes)) });
    byDay.set(day, list);
  });
  const days = dayIndex(start, `${lastYear + 1}-01-01`);
  const ticks: [number, string][] = year === null
    ? Array.from({ length: Math.floor((lastYear - firstYear) / (lastYear - firstYear > 11 ? 2 : 1)) + 1 }, (_, i) => {
      const y = firstYear + i * (lastYear - firstYear > 11 ? 2 : 1);
      return [dayIndex(start, `${y}-01-01`), String(y)];
    })
    : Array.from({ length: 12 }, (_, i) => [dayIndex(start, `${firstYear}-${String(i + 1).padStart(2, "0")}-01`), locale === "en" ? MONTHS[i] : `${i + 1}月`]);
  const visits = new Map<string, number>();
  for (const flight of flights) for (const code of [flight.origin, flight.destination]) visits.set(metroOf(code), (visits.get(metroOf(code)) ?? 0) + 1);
  const end = `${lastYear}-12-31`;
  const homes = new Set(residenceOf(flown).homes.filter((home) => home.from <= end && (home.to ?? "9999") >= start).map((home) => metroOf(home.code)));
  const places = [...visits].sort((a, b) => Number(homes.has(b[0])) - Number(homes.has(a[0])) || b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([code]) => code);
  return {
    year, flights, skies, days, ticks, columns: [...byDay].sort((a, b) => a[0] - b[0]),
    km: flights.reduce((sum, flight) => sum + flight.km, 0),
    minutes: flights.reduce((sum, flight) => sum + flight.durationMinutes, 0),
    countries: countriesIn(flights).size,
    cities: visits.size,
    sunrises, sunsets, places, span: [firstYear, lastYear] as const,
    first: flights[0]?.date ?? "", last: flights.at(-1)?.date ?? "",
  };
}

type YearStory = ReturnType<typeof yearStory>;
type Bar = { flight: number; x: number; y: number; h: number; stops: Stops; suns: number[] };
type SkyLayout = { left: number; full: number; top: number; height: number; width: number; bars: Bar[]; ticks: [number, string][] };

// Flights placed on a run of days: a column per day, as tall as the time
// aloft, coloured from take-off up to landing by the sky outside.
function skyLayout(story: YearStory, top: number, height: number, width: number): SkyLayout {
  const left = CARD.margin, full = CARD.width - CARD.margin * 2;
  const perDay = full / Math.max(1, story.days);
  // Fourteen hours fill the band, unless a day held more: then that day does,
  // so a long-haul or a run of flights never reaches the words above.
  const columns = story.columns.map(([, marks]) => marks);
  const tallest = Math.max(14 * 60, ...columns.map((marks) => marks.reduce((sum, mark) => sum + mark.minutes, 0)));
  const room = height - Math.max(0, ...columns.map((marks) => marks.length - 1));
  const bars: Bar[] = [];
  for (const [day, marks] of story.columns) {
    const x = left + (day + 0.5) * perDay - width / 2;
    let bottom = top + height;
    for (const mark of marks) {
      const h = Math.max(1.5, (mark.minutes / tallest) * room);
      bars.push({ flight: mark.flight, x, y: bottom - h, h, stops: mark.stops, suns: mark.suns });
      bottom -= h + 1;
    }
  }
  return { left, full, top, height, width, bars, ticks: story.ticks.map(([day, label]) => [left + day * perDay, label]) };
}

// The line of days with each flight's mark.
function skyLine(ctx: Ctx, sky: SkyLayout) {
  skyAxis(ctx, sky);
  skyMarks(ctx, sky, () => 1);
  skyTicks(ctx, sky);
}

function skyAxis(ctx: Ctx, { left, full, top, height }: SkyLayout) {
  ctx.fillStyle = white(0.1);
  ctx.fillRect(left, top + height - 0.5, full, 0.5);
}

function skyTicks(ctx: Ctx, { ticks, top, height }: SkyLayout) {
  for (const [x, label] of ticks) text(ctx, label, x, top + height + 4 + ascent(6.5), 6.5, 500, 0.42);
}

// Each flight's mark, `grown` of the way up from its take-off: all of it on a
// card, as far as the flight has flown in a film. The glow is worked out
// within `near` (the whole line unless said).
function skyMarks(ctx: Ctx, sky: SkyLayout, grown: (flight: number) => number, near?: [number, number]) {
  const { left, full, top, height, width } = sky;
  const bars = sky.bars.flatMap((bar) => {
    const share = Math.min(1, grown(bar.flight));
    return share > 0 ? [{ ...bar, share, shown: bar.h * share }] : [];
  });
  if (!bars.length) return;
  const [from, to] = near ?? [left, left + full];
  // Every mark's glow at once, in its own colours, laid over (not added) so
  // close marks don't pile their light up.
  soft(ctx, [from, top - 4, to - from, height + 4], width * 1.5, 0.6, (l) => {
    for (const bar of bars) {
      l.fillStyle = gradient(l, bar.stops, 0, bar.y + bar.h, 0, bar.y);
      l.fillRect(bar.x - width / 2, bar.y + bar.h - bar.shown - 0.5, width * 2, bar.shown + 1);
    }
  });
  for (const bar of bars) {
    ctx.beginPath();
    ctx.roundRect(bar.x, bar.y + bar.h - bar.shown, width, bar.shown, width / 2);
    ctx.fillStyle = gradient(ctx, bar.stops, 0, bar.y + bar.h, 0, bar.y);
    ctx.fill();
  }
  for (const bar of bars) for (const at of bar.suns) if (at <= bar.share) sunDot(ctx, bar.x + width / 2, bar.y + bar.h - at * bar.h, 1.3);
}

type Figures = { count: number; km: number; minutes: number; cities: number; countries: number; sunrises: number; sunsets: number };

// Everything the year card shows, placed once: drawn whole for the picture,
// and frame by frame for the film.
function yearScene(ctx: Ctx, year: number | null, context: CardContext) {
  const { locale, owner } = context;
  const story = yearStory(context.flown, year, locale);
  if (!story.flights.length) throw new Error("empty");
  const top = year === null ? 124 : 104, bottom = 386;
  const count = story.flights.length;
  const view = still(story.flights, owner, top, bottom, false, count < 12 ? 1.15 : count < 40 ? 0.95 : 0.75);
  const wanted = story.places.slice(0, 14).flatMap((metro, index) => {
    const code = airportOfMetro(metro);
    const at = positionOf(code);
    return at ? [{ code: metro, text: cityOf(code, locale), at, strong: index < 6 }] : [];
  });
  // Time in the air, and the sky it was spent in, above the footer.
  const footerTop = FOOTER_BASELINE - ascent(6.5);
  const lineTop = footerTop - 7 - 48;
  const total: Figures = { count, km: story.km, minutes: story.minutes, cities: story.cities, countries: story.countries, sunrises: story.sunrises, sunsets: story.sunsets };
  return {
    year, locale, story, top, bottom, view, total, rough: isRough(story.flights),
    names: placeNames(ctx, wanted, view, bands(top, bottom), 11),
    span: !story.first ? "" : locale === "en" ? span(story.first, story.last, locale) : `${dayWhole(story.first, locale)} – ${year === null ? dayWhole(story.last, locale) : dayAlone(story.last, locale)}`,
    title: year !== null ? String(year) : story.span[0] === story.span[1] ? String(story.span[0]) : `${story.span[0]} – ${story.span[1]}`,
    aloftBaseline: lineTop - 7 - (lineHeight(9) - ascent(9)),
    sky: skyLayout(story, lineTop, 36, year === null ? 1 : 1.5),
    note: skyNote(story.flights, locale, {
      all: ["每一道是一次飞行，颜色是当时窗外的天色", "每一道是一次飛行，顏色是當時窗外的天色", "Each mark is a flight, in the colours of the sky outside"],
      some: ["颜色是当时窗外的天色，没记时刻的是灰白色", "顏色是當時窗外的天色，沒記時刻的是灰白色", "Coloured by the sky outside; grey where no time was logged"],
      none: ["每一道是一次飞行，越长飞得越久", "每一道是一次飛行，越長飛得越久", "Each mark is a flight; the longer it is, the longer the flight"],
    }),
  };
}

type YearScene = ReturnType<typeof yearScene>;

const yearFacts = ({ km, cities, countries }: Figures, locale: Locale) => [distance(km, locale),
  t(locale, `${cities} 座城市`, `${cities} 座城市`, cities === 1 ? "1 city" : `${cities} cities`),
  t(locale, `${countries} 个国家和地区`, `${countries} 個國家和地區`, countries === 1 ? "1 country" : `${countries} countries`)];

// The year's title, and its figures beside or under it at `alpha` of their light.
function yearWords(ctx: Ctx, scene: YearScene, figures: Figures, alpha = 1) {
  const { locale } = scene;
  const facts = yearFacts(figures, locale);
  const count = figures.count;
  const flightsWord = t(locale, "次飞行", "次飛行", count === 1 ? "flight" : "flights");
  const headerBottom = HEADER.top + HEADER.height;
  if (scene.year !== null) {
    const titleTop = headerBottom + 8;
    const baseline = titleTop + ascent(60);
    const titleWidth = text(ctx, scene.title, CARD.margin, baseline, 60, 600, 0.95, "left", -1.8);
    if (alpha <= 0) return;
    const right = CARD.width - CARD.margin;
    const room = CARD.width - CARD.margin * 2 - titleWidth - 10;
    // Broken where the year's own figures break, so counting up never moves a line.
    const split = measure(ctx, yearFacts(scene.total, locale).join(" · "), 8.5, 500) > room;
    const lines = split ? [`${facts[0]} · ${facts[1]}`, facts[2]] : [facts.join(" · ")];
    ctx.save();
    ctx.globalAlpha *= alpha;
    lines.forEach((line, index) => text(ctx, line, right, baseline - (lines.length - 1 - index) * lineHeight(8.5), 8.5, 500, 0.62, "right"));
    const countBaseline = baseline - (lines.length - 1) * lineHeight(8.5) - ascent(8.5) - 3 - (lineHeight(15) - ascent(15));
    const wordWidth = text(ctx, flightsWord, right, countBaseline, 10, 500, 0.62, "right");
    text(ctx, String(count), right - wordWidth - 4, countBaseline, 15, 600, 0.95, "right");
    ctx.restore();
  } else {
    const titleTop = headerBottom + 10;
    text(ctx, scene.title, CARD.margin, titleTop + ascent(42), 42, 600, 0.95, "left", -1.2);
    if (alpha <= 0) return;
    const figuresTop = titleTop + lineHeight(42) + 4;
    const countBaseline = figuresTop + ascent(15);
    ctx.save();
    ctx.globalAlpha *= alpha;
    const countWidth = text(ctx, String(count), CARD.margin, countBaseline, 15, 600, 0.95);
    text(ctx, flightsWord, CARD.margin + countWidth + 4, countBaseline, 10, 500, 0.62);
    text(ctx, facts.join(" · "), CARD.margin, figuresTop + lineHeight(15) + 3 + ascent(8.5), 8.5, 500, 0.62);
    ctx.restore();
  }
}

function yearAloft(ctx: Ctx, scene: YearScene, figures: Figures, hoursAlpha = 1, sunsAlpha = 1) {
  const { locale } = scene;
  const hours = Math.round(figures.minutes / 60), said = aloftWords(scene.rough, formatNumber(hours, locale), locale);
  ctx.save();
  if (hoursAlpha > 0) {
    ctx.globalAlpha = hoursAlpha;
    text(ctx, t(locale, `在天上 ${said} 小时`, `在天上 ${said} 小時`, hours === 1 ? `${said} hour in the air` : `${said} hours in the air`), CARD.margin, scene.aloftBaseline, 9, 600, 0.92);
  }
  if (sunsAlpha > 0) {
    ctx.globalAlpha = sunsAlpha;
    sunsRight(ctx, sunsLine(figures.sunrises, figures.sunsets, locale), scene.aloftBaseline);
  }
  ctx.restore();
}

async function drawYear(ctx: Ctx, scene: YearScene) {
  await drawStill(ctx, scene.view);
  fades(ctx, scene.top, scene.bottom);
  drawNames(ctx, scene.names);
  header(ctx, scene.locale, scene.span);
  yearWords(ctx, scene, scene.total);
  yearAloft(ctx, scene, scene.total);
  skyLine(ctx, scene.sky);
  footer(ctx, scene.note);
}

async function yearCard(ctx: Ctx, request: { year: number | null }, context: CardContext) {
  await drawYear(ctx, yearScene(ctx, request.year, context));
}

// MARK: A year, as a film

// The card coming together: from the bare globe, each flight draws from where
// it left to where it landed in the order it was flown, its light gathered at
// its head, then settles into the card's own quieter line; each airport and
// city lights as it is first reached, each flight's mark on the line of days
// rises with it, and the figures count up. It opens and ends on the finished
// card, drawn exactly as the picture is.
export async function yearFilm(ctx: Ctx, request: { year: number | null }, context: CardContext) {
  await prepare();
  const scene = yearScene(ctx, request.year, context);
  const { story, view: still, locale } = scene;
  const flights = story.flights;
  const plan = planFilm(flights.map((flight) => flight.durationMinutes));
  const legs = plan.legs;

  const finished = layerLike(ctx);
  await drawYear(finished.l as Ctx, scene);
  const ground = layerLike(ctx);
  const view = await drawGround(ground.l, still);
  // The lines that have settled, as cores, and the globe with them lit; the
  // lines still moving are drawn and lit on their own each frame.
  const lines = layerLike(ctx), lit = layerLike(ctx), moving = layerLike(ctx);
  for (const { l } of [lines, moving]) {
    l.globalCompositeOperation = "lighter";
    l.lineCap = "butt";
    l.lineJoin = "round";
  }
  const traced = traceArcs(still, view);
  const lineOf = new Map<number, Traced>();
  let next = 0;
  flights.forEach((flight, index) => { if (positionOf(flight.origin) && positionOf(flight.destination)) lineOf.set(index, traced[next++]); });
  const level = levelOf(still);
  const sigma = still.glow * 0.42, px = pixelsOf(ctx);
  const color = toneColor(context.owner.tone);

  // When each airport and city is first reached: where a flight leaves from
  // as it takes off, where it goes as it lands.
  const airports = new Map<string, number>(), cities = new Map<string, number>();
  const reach = (map: Map<string, number>, key: string, at: number) => map.set(key, Math.min(map.get(key) ?? Infinity, at));
  flights.forEach((flight, index) => {
    reach(airports, flight.origin, legs[index].start);
    reach(airports, flight.destination, legs[index].land);
    reach(cities, metroOf(flight.origin), legs[index].start);
    reach(cities, metroOf(flight.destination), legs[index].land);
  });

  const figuresAt = (time: number): Figures => {
    let count = 0, km = 0, minutes = 0, sunrises = 0, sunsets = 0;
    const metros = new Set<string>(), countries = new Set<string>();
    flights.forEach((flight, index) => {
      if (time < legs[index].start) return;
      const share = flown(legs[index], time);
      count++;
      km += flight.km * share;
      minutes += flight.durationMinutes * share;
      metros.add(metroOf(flight.origin));
      countries.add(countryOf(flight.origin));
      if (share >= 1) { metros.add(metroOf(flight.destination)); countries.add(countryOf(flight.destination)); }
      for (const event of story.skies[index]?.events ?? []) {
        if (event.minute / Math.max(1, flight.durationMinutes) > share) continue;
        if (event.kind === "sunrise") sunrises++; else sunsets++;
      }
    });
    countries.delete("");
    return { count, km, minutes, cities: metros.size, countries: countries.size, sunrises, sunsets };
  };
  // Lines that would read "0 hours", or have nothing to say yet, wait until they don't.
  let hoursFrom = Infinity, sunsFrom = Infinity;
  for (let index = 0; index < plan.frames && (hoursFrom === Infinity || sunsFrom === Infinity); index++) {
    const time = index / FPS, figures = figuresAt(time);
    if (hoursFrom === Infinity && Math.round(figures.minutes / 60) >= 1) hoursFrom = time;
    if (sunsFrom === Infinity && figures.sunrises + figures.sunsets > 0) sunsFrom = time;
  }

  // The flight under way, named in the header's corner where the card gives
  // its dates; just its day when they come too fast to read more.
  const day = (date: string) => {
    const [y, m, d] = date.split("-").map(Number);
    if (locale === "en") return scene.year === null ? `${d} ${MONTHS[m - 1]} ${y}` : `${d} ${MONTHS[m - 1]}`;
    return scene.year === null ? `${y}年${m}月${d}日` : `${m}月${d}日`;
  };
  const quick = plan.every < 0.45;
  const captions = flights.map((flight) => quick ? day(flight.date) : `${day(flight.date)} · ${cityOf(flight.origin, locale)} → ${cityOf(flight.destination, locale)}`);

  const blit = (source: HTMLCanvasElement, alpha: number) => {
    if (alpha <= 0) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = alpha;
    ctx.drawImage(source, 0, 0);
    ctx.restore();
  };
  const clear = (canvas: HTMLCanvasElement, l: CanvasRenderingContext2D) => {
    l.save();
    l.setTransform(1, 0, 0, 1, 0, 0);
    l.clearRect(0, 0, canvas.width, canvas.height);
    l.restore();
  };
  // What has stopped changing is drawn once into a layer of its own and laid
  // down whole each frame; only what is still moving is drawn frame by frame.
  const baked = new Set<number>();
  let bakedAt = -Infinity;
  const dotsOn = layerLike(ctx), namesOn = layerLike(ctx), marksOn = layerLike(ctx);
  const kept = { dots: -1, names: -1, marks: -1 };
  const keep = (part: keyof typeof kept, count: number, { layer, l }: { layer: HTMLCanvasElement; l: CanvasRenderingContext2D }, draw: (l: Ctx) => void) => {
    if (count !== kept[part]) {
      clear(layer, l);
      draw(l as Ctx);
      kept[part] = count;
    }
    blit(layer, 1);
  };

  const live = (time: number) => {
    // Lines that have settled join the lit globe. With many flights a few
    // are gathered first, since each time the whole globe's light is redone.
    const settled = [...lineOf.keys()].filter((index) => !baked.has(index) && time >= legs[index].land + ARC_SETTLE);
    const frame = Math.round(time * FPS);
    if (bakedAt === -Infinity || (settled.length && (frame - bakedAt >= 3 || baked.size + settled.length === lineOf.size))) {
      for (const index of settled) { strokeArc(lines.l, lineOf.get(index)!, level); baked.add(index); }
      clear(lit.layer, lit.l);
      lit.l.save();
      lit.l.setTransform(1, 0, 0, 1, 0, 0);
      lit.l.drawImage(ground.layer, 0, 0);
      lit.l.restore();
      if (baked.size) lightArcs(lit.l, lines.layer, still);
      bakedAt = frame;
    }
    blit(lit.layer, 1);

    // The lines in the air: bright toward their heads while they fly, then
    // easing into the card's own light.
    clear(moving.layer, moving.l);
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    const heads: [[number, number], number][] = [];
    for (const [index, line] of lineOf) {
      const leg = legs[index];
      if (time < leg.start || baked.has(index)) continue;
      const along = flown(leg, time), calm = ease(ramp(time, leg.land, ARC_SETTLE));
      const shape = (at: number) => {
        const flying = (0.45 + 0.55 * Math.pow(at / Math.max(1e-6, along), 2)) * (0.22 + 0.78 * ease(ramp(at, 0, 0.1)));
        return flying + (line.arc.alpha * level(at) - flying) * calm;
      };
      const drawn = strokeArc(moving.l, line, shape, along, 1);
      if (drawn.box) {
        box[0] = Math.min(box[0], drawn.box[0]); box[1] = Math.min(box[1], drawn.box[1]);
        box[2] = Math.max(box[2], drawn.box[2]); box[3] = Math.max(box[3], drawn.box[3]);
      }
      if (drawn.head && calm < 1) heads.push([drawn.head, 1 - calm]);
    }
    if (box[0] <= box[2]) {
      const margin = sigma * 4 + still.arcs[0].width + 2;
      const x = Math.max(0, Math.floor((box[0] - margin) * px)), y = Math.max(0, Math.floor((box[1] - margin) * px));
      const right = Math.min(moving.layer.width, Math.ceil((box[2] + margin) * px)), bottom = Math.min(moving.layer.height, Math.ceil((box[3] + margin) * px));
      lightArcs(ctx, moving.layer, still, [x, y, right - x, bottom - y]);
    }
    for (const [[x, y], alpha] of heads) {
      ctx.save();
      ctx.globalAlpha = alpha;
      glow(ctx, () => { ctx.beginPath(); ctx.arc(x, y, 2.6, 0, Math.PI * 2); }, color, 3.5, 1);
      ctx.beginPath();
      ctx.arc(x, y, 1.1, 0, Math.PI * 2);
      ctx.fillStyle = white(0.95);
      ctx.fill();
      ctx.restore();
    }
    // An airport comes on as a larger, fainter light drawing in to its size.
    const lightOf = (spec: DotSpec) => ramp(time, airports.get(spec.code) ?? Infinity, 0.4);
    keep("dots", still.dots.filter((spec) => lightOf(spec) >= 1).length, dotsOn, (l) => drawDots(l, still, view, (spec) => [lightOf(spec) >= 1 ? 1 : 0, 1]));
    drawDots(ctx, still, view, (spec) => {
      const share = lightOf(spec);
      return share >= 1 ? [0, 1] : [Math.min(1, share * 4), 1 + 1.4 * Math.pow(1 - share, 2)];
    });

    fades(ctx, scene.top, scene.bottom);
    const nameOf = (name: Placed) => ramp(time, cities.get(name.code) ?? Infinity, 0.4);
    keep("names", scene.names.filter((name) => nameOf(name) >= 1).length, namesOn, (l) => drawNames(l, scene.names, (name) => nameOf(name) >= 1 ? 1 : 0));
    drawNames(ctx, scene.names, (name) => nameOf(name) < 1 ? nameOf(name) : 0);

    // The dates in the corner give way to the flight under way, and come
    // back. One goes before the next comes: words of different lengths set
    // to the same right edge would run into each other.
    const into = ramp(time, legs[0].start, 0.4), back = ramp(time, plan.landed, 0.4);
    header(ctx, locale, "");
    headerRight(ctx, scene.span, 0.42 * (Math.max(0, 1 - 2 * into) + Math.max(0, 2 * back - 1)));
    const under = Math.min(Math.max(0, 2 * into - 1), Math.max(0, 1 - 2 * back));
    if (under > 0) {
      let current = 0;
      while (current + 1 < legs.length && legs[current + 1].start <= time) current++;
      // A quick run of flights ticks over like a clock; a slower one fades.
      const change = quick || current === 0 ? 1 : ramp(time, legs[current].start, 0.3);
      if (change < 0.5) headerRight(ctx, captions[current - 1], 0.62 * under * (1 - 2 * change));
      else headerRight(ctx, captions[current], 0.62 * under * (current === 0 || quick ? 1 : 2 * change - 1));
    }

    const figures = figuresAt(time);
    yearWords(ctx, scene, figures, ramp(time, legs[0].start, 0.3));
    yearAloft(ctx, scene, figures, ramp(time, hoursFrom, 0.3), ramp(time, sunsFrom, 0.3));

    const sky = scene.sky;
    skyAxis(ctx, sky);
    keep("marks", flights.filter((_, index) => flown(legs[index], time) >= 1).length, marksOn, (l) => skyMarks(l, sky, (index) => flown(legs[index], time) >= 1 ? 1 : 0));
    const rising = sky.bars.filter((bar) => { const share = flown(legs[bar.flight], time); return share > 0 && share < 1; });
    if (rising.length) {
      const xs = rising.map((bar) => bar.x);
      skyMarks(ctx, sky, (index) => { const share = flown(legs[index], time); return share < 1 ? share : 0; }, [Math.min(...xs) - sky.width * 3, Math.max(...xs) + sky.width * 4]);
    }
    skyTicks(ctx, sky);
    footer(ctx, scene.note);
  };

  return {
    frames: plan.frames,
    seconds: plan.total,
    draw(index: number) {
      const time = index / FPS;
      if (time < plan.cover || time >= plan.finished) { blit(finished.layer, 1); return; }
      live(time);
      // Clearing to the bare globe at the start; at the end, the picture itself.
      if (time < plan.unwound) blit(finished.layer, 1 - ease(ramp(time, plan.cover, plan.unwound - plan.cover)));
      blit(finished.layer, ease(ramp(time, plan.finished - 0.25, 0.25)));
    },
    release() {
      for (const { layer } of [finished, ground, lines, lit, moving, dotsOn, namesOn, marksOn]) layer.width = layer.height = 0;
    },
  };
}

// MARK: A trip

type Piece = { air: boolean; hours: number; stops: Stops | null; suns: number[]; city: string; nights: number; change?: boolean };

// How long the ground between two legs lasted: as the trip measured it, else
// from the clocks, else from the nights.
function stayHours(leg: Flight, next: Flight, gap: Trip["gaps"][number] | undefined) {
  if (gap?.minutes != null) return gap.minutes / 60;
  if (leg.departAt != null && next.departAt != null) return Math.max(0, (next.departAt - leg.departAt) / 3_600_000 - leg.durationMinutes / 60);
  return (gap?.nights ?? 0) * 24;
}

// Each piece as long as it lasted, but a flight never thinner than a mark
// and a stay never so short its name can't sit over it.
function pieceWidths(pieces: Piece[], total: number) {
  const hours = pieces.reduce((sum, piece) => sum + Math.max(0.01, piece.hours), 0);
  let widths = pieces.map((piece) => (Math.max(0.01, piece.hours) / hours) * total);
  const least = (piece: Piece) => piece.air ? 10 : 6;
  for (let round = 0; round < 3; round++) {
    const short = widths.map((w, i) => w < least(pieces[i]));
    const fixed = pieces.reduce((sum, piece, i) => sum + (short[i] ? least(piece) : 0), 0);
    const free = widths.reduce((sum, w, i) => sum + (short[i] ? 0 : w), 0);
    if (free <= 0 || fixed >= total) break;
    const k = (total - fixed) / free;
    widths = widths.map((w, i) => short[i] ? least(pieces[i]) : w * k);
  }
  return widths;
}

// A trip laid out in time: bright where it was in the air (in the colours of
// the sky outside), a quiet line where it stayed, each place named over its stay.
function tripLine(ctx: Ctx, pieces: Piece[], ends: { from: string; to: string; start: string; end: string }, top: number, locale: Locale) {
  const left = CARD.margin, total = CARD.width - CARD.margin * 2;
  const widths = pieceWidths(pieces, total);
  const lineY = top + 16;
  let x = left;
  pieces.forEach((piece, index) => {
    const w = widths[index];
    if (piece.air && piece.stops) {
      const rect = [x + 1, lineY - 2, Math.max(1, w - 2), 4] as const;
      const fill = gradient(ctx, piece.stops, rect[0], 0, rect[0] + rect[2], 0);
      glowAlong(ctx, piece.stops, [rect[0] - 1, lineY], [rect[0] + rect[2] + 1, lineY], 7, 3, 0.7);
      ctx.beginPath();
      ctx.roundRect(...rect, 2);
      ctx.fillStyle = fill;
      ctx.fill();
      for (const at of piece.suns) sunDot(ctx, rect[0] + rect[2] * at, lineY, 1.5);
    } else {
      ctx.fillStyle = white(0.22);
      ctx.fillRect(x, lineY - 0.5, w, 1);
    }
    x += w;
  });
  for (const end of [left, x]) {
    ctx.beginPath();
    ctx.arc(end, lineY, 2, 0, Math.PI * 2);
    ctx.fillStyle = white(0.9);
    ctx.fill();
  }
  // Names over the stays wide enough to hold them; the ends carry the dates.
  const cityBaseline = top + ascent(9), noteBaseline = top + lineHeight(9) + 13 + ascent(7.5);
  const label = (city: string, note: string, at: number, align: CanvasTextAlign) => {
    text(ctx, city, at, cityBaseline, 9, 600, 0.92, align);
    text(ctx, note, at, noteBaseline, 7.5, 500, 0.5, align);
  };
  label(ends.from, ends.start, left, "left");
  label(ends.to, ends.end, left + total, "right");
  // The stays' names where they fit, the longest stays first, so the place
  // the trip went to is named before the cities passed through.
  // Names a word space apart would read as one name; 12 keeps them apart.
  const gap = 12;
  const taken: [number, number][] = [[left, left + measure(ctx, ends.from, 9, 600)], [left + total - measure(ctx, ends.to, 9, 600), left + total]];
  x = left;
  const stays = pieces.flatMap((piece, index) => {
    const start = x;
    x += widths[index];
    if (piece.air) return [];
    const note = piece.change ? t(locale, "转机", "轉機", "change")
      : piece.nights > 0 ? t(locale, `${piece.nights} 晚`, `${piece.nights} 晚`, piece.nights === 1 ? "1 night" : `${piece.nights} nights`)
      : t(locale, "当天", "即日", "same day");
    const half = Math.max(measure(ctx, piece.city, 9, 600), measure(ctx, note, 7.5, 500), 28) / 2;
    return [{ piece, note, start, end: x, half }];
  });
  for (const stay of [...stays].sort((a, b) => b.piece.nights - a.piece.nights)) {
    // Over the middle of its stay if there is room, else slid along it, as
    // long as it still stands over the stay it names.
    const middle = (stay.start + stay.end) / 2;
    const clear = (at: number) => !taken.some(([from, to]) => at - stay.half - gap < to && at + stay.half + gap > from);
    const at = [middle, ...taken.flatMap(([from, to]) => [from - gap - stay.half, to + gap + stay.half])]
      .filter((at) => at >= stay.start && at <= stay.end && clear(at))
      .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0];
    if (at === undefined) continue;
    label(stay.piece.city, stay.note, at, "center");
    taken.push([at - stay.half, at + stay.half]);
  }
}

// The destination, as the app titles it; the stays on the way are in the line under it.
function cardTitle(trip: Trip, locale: Locale) {
  const city = cityOf(trip.kind === "move" ? trip.homeAfter : trip.destination, locale);
  return trip.kind === "move" ? t(locale, `迁居${city}`, `遷居${city}`, `Moved to ${city}`) : city;
}

// A trip's title at 40, smaller until it fits, down to 30; past that, two
// lines at the size the longer fits. The break is at a " · " if there is one,
// else after "Moved to", else at the space that balances the lines, so a
// city's name is split only when it is the whole title.
function titleLines(ctx: Ctx, title: string, room: number) {
  const fit = (line: string) => Math.min(40, (40 * room) / Math.max(1, measure(ctx, line, 40, 600, -0.8)));
  if (fit(title) >= 30) return { text: [title], size: fit(title) };
  const dots = [...title.matchAll(/ · /g)].map((match) => [match.index, match.index + 3]);
  const lead = title.match(/^Moved to /);
  const breaks = dots.length ? dots : lead ? [[lead[0].length - 1, lead[0].length]] : [...title.matchAll(/ /g)].map((match) => [match.index, match.index + 1]);
  const best = breaks
    .map(([end, start]) => [title.slice(0, end), title.slice(start)])
    .filter(([first, second]) => first && second)
    .map((pair) => ({ pair, size: Math.min(fit(pair[0]), fit(pair[1])) }))
    .sort((a, b) => b.size - a.size)[0];
  if (!best) return { text: [title], size: fit(title) };
  return { text: best.pair, size: Math.min(32, best.size) };
}

async function tripCard(ctx: Ctx, trip: Trip, context: CardContext) {
  const { locale, owner } = context;
  // In the trip's own order: its gaps are numbered by it.
  const legs = trip.flights;
  const pieces: Piece[] = [];
  let sunrises = 0, sunsets = 0;
  legs.forEach((leg, index) => {
    const sky = skyOf(leg);
    for (const event of sky?.events ?? []) if (event.kind === "sunrise") sunrises++; else sunsets++;
    pieces.push({ air: true, hours: leg.durationMinutes / 60, stops: skyStops(sky), suns: (sky?.events ?? []).map((event) => event.minute / Math.max(1, leg.durationMinutes)), city: "", nights: 0 });
    const next = legs[index + 1];
    if (!next) return;
    const gap = trip.gaps[index];
    pieces.push({ air: false, hours: stayHours(leg, next, gap), stops: null, suns: [], city: cityOf(gap?.at ?? leg.destination, locale), nights: gap?.kind === "connection" ? 0 : gap?.nights ?? 0, change: gap?.kind === "connection" });
  });
  const top = 112, bottom = 352;
  const view = still(legs, owner, top, bottom, true, 1.3);
  await drawStill(ctx, view);
  fades(ctx, top, bottom);
  const seen = new Set<string>();
  const stops = legs.flatMap((leg) => [leg.origin, leg.destination]).filter((code) => !seen.has(metroOf(code)) && !!seen.add(metroOf(code)));
  names(ctx, stops.flatMap((code) => { const at = positionOf(code); return at ? [{ code, text: cityOf(code, locale), at, strong: true }] : []; }), view, bands(top, bottom), 10);

  header(ctx, locale, span(trip.start, trip.end, locale));
  const titleTop = HEADER.top + HEADER.height + 14;
  const lines = titleLines(ctx, cardTitle(trip, locale), CARD.width - CARD.margin * 2);
  lines.text.forEach((line, index) => text(ctx, line, CARD.margin, titleTop + ascent(40) - (40 - lines.size) * 0.5 + index * lineHeight(lines.size), lines.size, 600, 0.95, "left", -0.8 * (lines.size / 40)));
  const titleBottom = titleTop + lineHeight(40) + (lines.text.length - 1) * lineHeight(lines.size);
  const facts = tripFacts(trip, locale);
  text(ctx, facts, CARD.margin, titleBottom + 4 + ascent(10), 10, 500, 0.62);

  const footerTop = FOOTER_BASELINE - ascent(6.5);
  const figuresBaseline = footerTop - 9 - (lineHeight(9) - ascent(9));
  const lineTop = figuresBaseline - ascent(9) - 16 - 44;
  tripLine(ctx, pieces, { from: cityOf(legs[0].origin, locale), to: cityOf(legs.at(-1)!.destination, locale), start: dayAlone(trip.start, locale), end: dayAlone(trip.end, locale) }, lineTop, locale);
  const minutes = legs.reduce((sum, leg) => sum + leg.durationMinutes, 0);
  const km = legs.reduce((sum, leg) => sum + leg.km, 0);
  const aloft = aloftWords(isRough(legs), formatDuration(minutes, locale), locale);
  text(ctx, `${t(locale, `在天上 ${aloft}`, `在天上 ${aloft}`, `${aloft} in the air`)} · ${distance(km, locale)}`, CARD.margin, figuresBaseline, 9, 600, 0.92);
  sunsRight(ctx, sunsLine(sunrises, sunsets, locale), figuresBaseline);
  const plain: [string, string, string] = ["亮的一段是在天上", "亮的一段是在天上", "Bright where it was in the air"];
  footer(ctx, skyNote(legs, locale, { all: ["亮的一段是在天上，颜色是当时窗外的天色", "亮的一段是在天上，顏色是當時窗外的天色", "Bright where it was in the air, in the colours of the sky outside"], some: plain, none: plain }));
}

// MARK: A flight

// An airline's mark on the dark card: in its own colours, or in white where
// those colours are too dark to see against the night.
async function carrierMark(ctx: Ctx, code: string, x: number, y: number, size: number) {
  if (!carrierAssets.has(code)) {
    text(ctx, code, x + size / 2, y + size / 2 + 4, size * 0.42, 600, 0.62, "center");
    return;
  }
  const image = new Image();
  image.src = `/airlines/${code}.webp`;
  await image.decode().catch(() => {});
  if (!image.naturalWidth) return;
  const px = Math.round(size * pixelsOf(ctx));
  const tile = document.createElement("canvas");
  tile.width = tile.height = px;
  const c = tile.getContext("2d")!;
  const k = Math.min(px / image.naturalWidth, px / image.naturalHeight);
  const w = image.naturalWidth * k, h = image.naturalHeight * k;
  c.drawImage(image, (px - w) / 2, (px - h) / 2, w, h);
  const data = c.getImageData(0, 0, px, px).data;
  let sum = 0, count = 0;
  for (let i = 0; i < data.length; i += 4 * 7) {
    const a = data[i + 3] / 255;
    if (a < 0.5) continue;
    sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255 / a;
    count++;
  }
  if (count && sum / count < 0.32) {
    c.globalCompositeOperation = "source-in";
    c.fillStyle = white(0.9);
    c.fillRect(0, 0, px, px);
  }
  ctx.drawImage(tile, x, y, size, size);
  tile.width = tile.height = 0;
}

// A type's side view in light lines, as on the flight page.
function aircraftProfile(ctx: Ctx, icao: string, x: number, centerY: number, width: number) {
  const type = aircraftType(icao.toUpperCase());
  if (!type) return 0;
  const drawing = drawAircraft(type.variant);
  const pad = 0.4;
  const k = width / (drawing.length + pad * 2);
  const height = (drawing.top - drawing.bottom + pad * 2) * k;
  ctx.save();
  ctx.translate(x + pad * k, centerY - height / 2 + (drawing.top + pad) * k);
  ctx.scale(k, k);
  const body = ctx.createLinearGradient(0, -drawing.half, 0, drawing.half);
  body.addColorStop(0, "#1a2029");
  body.addColorStop(0.55, "#0f1217");
  body.addColorStop(1, "#090b0e");
  const line = 0.55 / k;
  for (const part of drawing.parts) {
    const path = new Path2D(part.d);
    if (part.kind === "body") { ctx.fillStyle = body; ctx.fill(path); }
    if (part.kind === "line") { ctx.strokeStyle = "rgba(228, 236, 247, 0.82)"; ctx.lineWidth = line; ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.stroke(path); }
    if (part.kind === "detail") { ctx.strokeStyle = "rgba(228, 236, 247, 0.26)"; ctx.lineWidth = line; ctx.stroke(path); }
    if (part.kind === "glass") { ctx.fillStyle = "rgba(135, 174, 221, 0.2)"; ctx.fill(path); ctx.strokeStyle = "rgba(228, 236, 247, 0.5)"; ctx.lineWidth = line; ctx.stroke(path); }
    if (part.kind === "window") { ctx.fillStyle = "rgba(232, 238, 246, 0.42)"; ctx.fill(path); }
  }
  ctx.restore();
  return height;
}

const CABINS: Record<string, [string, string, string]> = {
  economy: ["经济舱", "經濟艙", "Economy"], premium: ["超级经济舱", "特選經濟艙", "Premium economy"],
  business: ["商务舱", "商務艙", "Business"], first: ["头等舱", "頭等艙", "First"],
};

async function flightCard(ctx: Ctx, flight: Flight, ordinal: number | null, context: CardContext) {
  const { locale, owner } = context;
  const top = 96, bottom = 290, ends = 296;
  const view = still([flight], owner, top, bottom, true, 1.6);
  await drawStill(ctx, view);
  fades(ctx, top, bottom);
  names(ctx, [flight.origin, flight.destination].flatMap((code) => { const at = positionOf(code); return at ? [{ code, text: cityOf(code, locale), at, strong: true }] : []; }), view, bands(top, bottom), 2);

  header(ctx, locale, formatLegDate(flight.date, locale));
  // Who flew it, and which of this person's flights it was.
  const rowTop = HEADER.top + HEADER.height + 16;
  const rowHeight = lineHeight(20) + 2 + lineHeight(9);
  await carrierMark(ctx, flight.airline, CARD.margin, rowTop + rowHeight / 2 - 14, 28);
  const number = flight.flight.replace(/^([A-Z0-9]{2})(\d)/, "$1 $2");
  text(ctx, number || `${flight.origin} – ${flight.destination}`, CARD.margin + 38, rowTop + ascent(20), 20, 600, 0.95, "left", -0.2);
  text(ctx, carrierName(flight.airline, locale), CARD.margin + 38, rowTop + lineHeight(20) + 2 + ascent(9), 9, 500, 0.62);
  if (ordinal) text(ctx, ui[locale].flight.ordinal(formatNumber(ordinal, locale)), CARD.width - CARD.margin, rowTop + rowHeight / 2 + 3, 8.5, 500, 0.62, "right");

  // The two ends joined by the sky the flight flew through.
  const end = (code: string, time: string, offset: number, align: "left" | "right") => {
    const x = align === "left" ? CARD.margin : CARD.width - CARD.margin;
    text(ctx, code, x, ends + ascent(32), 32, 600, 0.95, align, -0.3);
    const cityTop = ends + lineHeight(32) + 3;
    text(ctx, cityOf(code, locale), x, cityTop + ascent(9), 9, 500, 0.62, align);
    if (time) {
      const timeBaseline = cityTop + lineHeight(9) + 3 + ascent(11);
      const extra = offset ? (offset > 0 ? `+${offset}` : String(offset)) : "";
      const ew = extra ? measure(ctx, extra, 7, 600) + 2 : 0;
      if (align === "left") {
        const tw = text(ctx, time, x, timeBaseline, 11, 600, 0.92);
        if (extra) text(ctx, extra, x + tw + 2, timeBaseline, 7, 600, 0.62);
      } else {
        text(ctx, time, x - ew, timeBaseline, 11, 600, 0.92, "right");
        if (extra) text(ctx, extra, x, timeBaseline, 7, 600, 0.62, "right");
      }
    }
  };
  end(flight.origin, flight.depart, 0, "left");
  end(flight.destination, flight.arrive, flight.arrivalDayOffset, "right");
  const bandLeft = CARD.margin + measure(ctx, flight.origin, 32, 600, -0.3) + 10;
  const bandRight = CARD.width - CARD.margin - measure(ctx, flight.destination, 32, 600, -0.3) - 10;
  const sky = skyOf(flight);
  const bandY = ends + 13 + 6;
  if (sky) {
    const fill = gradient(ctx, skyStops(sky), bandLeft, 0, bandRight, 0);
    glowAlong(ctx, skyStops(sky), [bandLeft, bandY], [bandRight, bandY], 8, 4, 0.8);
    ctx.beginPath();
    ctx.roundRect(bandLeft, bandY - 2, bandRight - bandLeft, 4, 2);
    ctx.fillStyle = fill;
    ctx.fill();
    for (const event of sky.events) sunDot(ctx, bandLeft + (bandRight - bandLeft) * (event.minute / Math.max(1, flight.durationMinutes)), bandY, 2, 3);
  }
  text(ctx, aloftWords(isRough([flight]), formatDuration(flight.durationMinutes, locale), locale), (bandLeft + bandRight) / 2, bandY + 6 + 7 + ascent(8.5), 8.5, 500, 0.62, "center");

  const codesBottom = ends + lineHeight(32) + 3 + lineHeight(9) + 3 + lineHeight(11);
  const words = sky ? describeSky(sky, locale) : null;
  if (words) {
    font(ctx, 9, 500);
    const room = CARD.width - CARD.margin * 2;
    const lines: string[] = [];
    let current = "";
    for (const piece of locale === "en" ? words.split(/(?<= )/) : [...words]) {
      if (current && ctx.measureText(current + piece).width > room) { lines.push(current.trimEnd()); current = piece.trimStart(); } else current += piece;
    }
    if (current) lines.push(current);
    lines.slice(0, 2).forEach((line, index) => text(ctx, line, CARD.margin, codesBottom + 10 + ascent(9) + index * lineHeight(9), 9, 500, 0.78));
  }

  // The aircraft, just above the footer.
  const footerTop = FOOTER_BASELINE - ascent(6.5);
  const aircraft = flight.aircraft;
  if (aircraft?.model) {
    const rowBottom = footerTop - 12;
    const center = rowBottom - 14;
    const drawn = aircraftProfile(ctx, aircraft.icao, CARD.margin, center, 86);
    const textX = CARD.margin + (drawn ? 98 : 0);
    const extra = [aircraft.registration, flight.seat ? [flight.seat, flight.cabin && CABINS[flight.cabin] ? t(locale, ...CABINS[flight.cabin]) : null].filter(Boolean).join(" · ") : null].filter((item): item is string => !!item);
    const model = localModel(aircraft.model, locale);
    if (extra.length) {
      text(ctx, model, textX, center - 1.5, 9.5, 600, 0.92);
      text(ctx, extra.join(" · "), textX, center + 2 + ascent(8), 8, 500, 0.62);
    } else {
      text(ctx, model, textX, center + 3.4, 9.5, 600, 0.92);
    }
  }
  footer(ctx, sky ? t(locale, "线的颜色是沿途窗外的天色", "線的顏色是沿途窗外的天色", "The line is the colour of the sky outside, all the way") : "");
}

// MARK: Two people

async function pairCard(ctx: Ctx, card: PairCard, { locale }: CardContext) {
  const { colors, story } = card;
  const flown = [...card.flown].sort(oldestFirst), flights = flown.length ? flown : card.near;
  if (!flights.length) throw new Error("empty");
  const top = 118, bottom = 366, count = flown.length;
  const view = still(flights, (flight) => flown.length ? colors.both : flight.side === "them" ? colors.them : colors.me, top, bottom, false, count && count < 12 ? 1.15 : count < 40 ? 1 : 0.8);
  await drawStill(ctx, view);
  fades(ctx, top, bottom);
  const visits = new Map<string, number>();
  for (const flight of flights) for (const code of [flight.origin, flight.destination]) visits.set(metroOf(code), (visits.get(metroOf(code)) ?? 0) + 1);
  names(ctx, [...visits].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 14).flatMap(([metro], index) => {
    const code = airportOfMetro(metro), at = positionOf(code);
    return at ? [{ code: metro, text: cityOf(code, locale), at, strong: index < 6 }] : [];
  }), view, bands(top, bottom), 11);
  const dates = flown.map((flight) => dayWhole(flight.date, locale));
  header(ctx, locale, dates.length > 1 ? `${dates[0]} – ${dates.at(-1)}` : dates[0] ?? "");

  // Both names, each in its own colour, as large as they fit.
  const between = t(locale, " 和 ", " 和 ", " & "), room = CARD.width - CARD.margin * 2, titleTop = HEADER.top + HEADER.height + 10;
  const [mine, theirs] = card.names;
  let size = 34;
  while (size > 15 && measure(ctx, mine + between + theirs, size, 600, -size * 0.02) > room) size--;
  const baseline = titleTop + ascent(34);
  let x = CARD.margin;
  for (const [word, color] of [[mine, colors.me], [between, white(0.42)], [theirs, colors.them]] as const) {
    font(ctx, size, 600, -size * 0.02);
    ctx.textAlign = "left";
    ctx.fillStyle = color;
    ctx.fillText(word, x, baseline, room);
    x += ctx.measureText(word).width;
  }
  const figuresTop = titleTop + lineHeight(34) + 5, figures = figuresTop + ascent(15);
  if (count) {
    const km = flown.reduce((sum, flight) => sum + flight.km, 0), cities = new Set(flown.flatMap((flight) => [metroOf(flight.origin), metroOf(flight.destination)])).size;
    const w = text(ctx, String(count), CARD.margin, figures, 15, 600, 0.95);
    text(ctx, t(locale, "次一起飞", "次一起飛", count === 1 ? "flight together" : "flights together"), CARD.margin + w + 4, figures, 10, 500, 0.62);
    text(ctx, yearFacts({ km, cities, countries: countriesIn(flown).size } as Figures, locale).join(" · "), CARD.margin, figuresTop + lineHeight(15) + 3 + ascent(8.5), 8.5, 500, 0.62);
  } else {
    text(ctx, card.crossed ? t(locale, "还没有一起飞过，但在同一个地方碰上过", "還沒有一起飛過，但在同一個地方碰上過", "Not on one flight yet, but in one place before") : t(locale, "还没有一起飞过", "還沒有一起飛過", "Not on one flight yet"), CARD.margin, figures, 10, 500, 0.62);
  }

  // The distance between them, day by day, under what it held.
  const footerTop = FOOTER_BASELINE - ascent(6.5), bandHeight = 46, bandTop = footerTop - 7 - 12 - bandHeight, drawn = hasStrands(card.me, card.them), noteAt = (drawn ? bandTop - 8 : footerTop - 14) - (lineHeight(7.5) - ascent(7.5)), wordsAt = noteAt - ascent(7.5) - 3 - (lineHeight(9) - ascent(9));
  const { crossing } = card, n = (value: number) => formatNumber(value, locale), dotted = (date: string) => dayWhole(date, locale);
  // Each side says one thing: how near they came before they flew together, and how long or how far they were apart since.
  const said = (title: string, note: string, align: "left" | "right") => {
    const at = align === "left" ? CARD.margin : CARD.width - CARD.margin;
    text(ctx, title, at, wordsAt, 9, 600, 0.92, align);
    text(ctx, note, at, noteAt, 7.5, 500, 0.5, align);
  };
  if (crossing) {
    const months = flown.length ? Math.round(dayIndex(crossing.date, flown[0].date) / 30.44) : 0;
    said(crossing.title, months > 0 ? t(locale, `第一次一起飞的 ${months} 个月前`, `第一次一起飛的 ${months} 個月前`, `${months === 1 ? "1 month" : `${months} months`} before their first flight together`) : dotted(crossing.date), "left");
  } else if (flown.length) said(t(locale, "第一次一起飞", "第一次一起飛", "First flight together"), `${dotted(flown[0].date)} · ${cityOf(flown[0].origin, locale)}—${cityOf(flown[0].destination, locale)}`, "left");
  const longest = story.reunions.reduce<Reunion | null>((best, reunion) => !best || reunion.days > best.days ? reunion : best, null);
  if (longest) said(t(locale, `分开最久 ${n(longest.days)} 天`, `分開最久 ${n(longest.days)} 天`, `${n(longest.days)} days apart`), `${dotted(dayText(dayOf(longest.date) - longest.days))} – ${dotted(longest.date)}`, "right");
  else if (story.farthest && story.farthest.km > FAR_KM) said(t(locale, `相隔最远 ${n(story.farthest.km)} 公里`, `相隔最遠 ${n(story.farthest.km)} 公里`, `${n(story.farthest.km)} km apart`), dotted(story.farthest.date), "right");
  if (!drawn) return footer(ctx, "");
  const shape = strandsOf(story, card.me, card.them, card.since), years = yearsOf(story);
  const placed = (path: string) => { const made = new Path2D(); made.addPath(new Path2D(path), new DOMMatrix([room / W, 0, 0, bandHeight / H, CARD.margin, bandTop])); return made; };
  const wash = ctx.createLinearGradient(0, bandTop, 0, bandTop + bandHeight);
  for (const [at, color, alpha] of [[0, colors.me, "4d"], [0.5, colors.me, "05"], [0.5, colors.them, "05"], [1, colors.them, "4d"]] as const) wash.addColorStop(at, color + alpha);
  ctx.save();
  ctx.fillStyle = wash;
  ctx.fill(placed(shape.gap));
  ctx.lineJoin = "round";
  for (const [path, color, width] of [[shape.me, colors.me, 0.9], [shape.them, colors.them, 0.9], [shape.joined, colors.both, 1.8]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(placed(path));
  }
  ctx.restore();
  const step = years.last - years.first > 11 ? 2 : 1;
  for (let year = years.first; year <= years.last; year += step) text(ctx, String(year), CARD.margin + ((january(year) - years.start) / years.span) * room, bandTop + bandHeight + 4 + ascent(6.5), 6.5, 500, 0.42);
  footer(ctx, t(locale, "两条线之间是两个人的距离，合在一起时在同一座城市", "兩條線之間是兩個人的距離，合在一起時在同一座城市", "The gap is the distance between them; one line is one city"));
}

// MARK: Printing

async function prepare() {
  await Promise.all([document.fonts?.ready, loadWorld()]);
  family = getComputedStyle(document.body).fontFamily || family;
}

export async function printCard(request: CardRequest, context: CardContext): Promise<Blob> {
  await prepare();
  const canvas = document.createElement("canvas");
  canvas.width = CARD.width * CARD.scale;
  canvas.height = CARD.height * CARD.scale;
  const ctx = canvas.getContext("2d") as Ctx;
  ctx.scale(CARD.scale, CARD.scale);
  if (request.kind === "year") await yearCard(ctx, request, context);
  else if (request.kind === "trip") await tripCard(ctx, request.trip, context);
  else if (request.kind === "flight") await flightCard(ctx, request.flight, request.ordinal, context);
  else await pairCard(ctx, request.pair, context);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    canvas.width = canvas.height = 0;
    if (blob) resolve(blob); else reject(new Error("card"));
  }, "image/jpeg", 0.92));
}

// Named for what it shows, so it reads right in Files, AirDrop or a chat.
export function cardName(request: CardRequest, locale: Locale) {
  const brand = brandName[locale];
  const subject = request.kind === "year"
    ? request.year === null ? t(locale, "全部年份", "全部年份", "All years") : String(request.year)
    : request.kind === "trip"
      ? `${cardTitle(request.trip, locale)} ${request.trip.start.slice(0, 7)}`
      : request.kind === "pair" ? request.pair.names.join(t(locale, "和", "和", " & "))
      : `${request.flight.flight || `${request.flight.origin}-${request.flight.destination}`} ${request.flight.date}`;
  return `${brand} ${subject}`.replace(/[/:\\]/g, "-");
}
