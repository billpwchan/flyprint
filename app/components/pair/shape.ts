import { kmBetweenCodes, type Story } from "../../lib/between";

const DAY = 86_400_000;
export const january = (year: number) => Date.UTC(year, 0, 1) / DAY;
const yearOf = (day: number) => new Date(day * DAY).getUTCFullYear();
export const W = 1000, H = 100;
const MID = H / 2, REACH = 44, HALF_WORLD = 20_000;
// Half the gap for a distance: the first thousand kilometres open it as much
// as the next four, so a short hop shows beside an ocean.
const opening = (km: number) => Math.sqrt(Math.min(1, km / HALF_WORLD)) * REACH;

// The whole years a story spans, and the days they cover.
export function yearsOf(story: Story) {
  const first = yearOf(story.from), last = yearOf(story.to), start = january(first);
  return { first, last, start, span: january(last + 1) - start };
}

// Two short logs may say where both were on a handful of days only. Then there
// is no line to draw, and the page and the card do without.
export function hasStrands(me: (string | undefined)[], them: (string | undefined)[]) {
  const known = me.reduce((sum, code, index) => sum + (code && them[index] ? 1 : 0), 0);
  return known > 7 && known * 12 >= me.length;
}

// The strands as paths. Days are gathered into columns about a pixel wide, and
// each column keeps the day that departs most from the months around it, so a
// weekend together, or one apart, still shows across ten years. Where they
// were in one place for most of a column, it is joined.
const AROUND = 60;
export function strandsOf(story: Story, me: (string | undefined)[], them: (string | undefined)[], since: number) {
  const { from } = story, { start, span } = yearsOf(story);
  const memo = new Map<string, number | null>();
  const opened = me.map((a, index) => {
    const b = them[index];
    if (!a || !b) return null;
    const key = `${a}|${b}`;
    if (!memo.has(key)) { const km = kmBetweenCodes(a, b); memo.set(key, km === null ? null : opening(km)); }
    return memo.get(key)!;
  });
  const usual = (index: number) => {
    const near: number[] = [];
    for (let day = Math.max(0, index - AROUND); day < Math.min(opened.length, index + AROUND); day += 4) if (opened[day] !== null) near.push(opened[day]!);
    return near.sort((a, b) => a - b)[near.length >> 1] ?? 0;
  };
  const wide = Math.max(2, span / 340), columns: { x: number; gap: number | null; base: number; joined: boolean }[] = [];
  for (let left = 0; left < opened.length; left += wide) {
    const until = Math.min(opened.length, left + wide), base = usual(Math.floor((left + until) / 2));
    let gap: number | null = null, known = 0, one = 0;
    for (let index = Math.floor(left); index < until; index++) {
      const value = opened[index];
      if (value === null) continue;
      known++;
      if (!value) one++;
      if (gap === null || Math.abs(value - base) > Math.abs(gap - base)) gap = value;
    }
    const day = from + (left + until) / 2;
    columns.push({ x: ((day - start) / span) * W, gap, base, joined: one * 2 > known && day >= since });
  }
  // A lone day widens to its neighbours and then softens, so a visit reads as a bend rather than a cut.
  const pick = (index: number) => {
    const { base } = columns[index];
    let best = columns[index].gap;
    for (const beside of [columns[index - 1]?.gap, columns[index + 1]?.gap]) if (best !== null && beside != null && Math.abs(beside - base) > Math.abs(best - base)) best = beside;
    return best;
  };
  const bent = columns.map((_, index) => pick(index));
  const soft = bent.map((value, index) => value === null ? null : ((bent[index - 1] ?? value) + 2 * value + (bent[index + 1] ?? value)) / 4);
  const at = (value: number) => value.toFixed(1);
  // A curve through the middles of the steps between columns.
  const curve = (run: { x: number; y: number }[]) => run.map((point, index) => {
    const next = run[index + 1];
    if (!index) return `M${at(point.x)} ${at(point.y)}`;
    return next ? `Q${at(point.x)} ${at(point.y)} ${at((point.x + next.x) / 2)} ${at((point.y + next.y) / 2)}` : `L${at(point.x)} ${at(point.y)}`;
  }).join("");
  let top = "", bottom = "", joined = "", gap = "", run: { x: number; gap: number; joined: boolean }[] = [];
  const close = () => {
    if (run.length > 1) {
      const above = run.map((point) => ({ x: point.x, y: MID - Math.max(0.9, point.gap) })), below = run.map((point) => ({ x: point.x, y: MID + Math.max(0.9, point.gap) }));
      top += curve(above);
      bottom += curve(below);
      gap += `${curve(above)}${curve([...below].reverse()).replace("M", "L")}Z`;
      const half = (run[1].x - run[0].x) / 2;
      for (const point of run) if (point.joined) joined += `M${at(point.x - half)} ${MID}L${at(point.x + half)} ${MID}`;
    }
    run = [];
  };
  columns.forEach((column, index) => { const value = soft[index]; if (value === null) close(); else run.push({ x: column.x, gap: value, joined: column.joined }); });
  close();
  return { me: top, them: bottom, joined, gap };
}
