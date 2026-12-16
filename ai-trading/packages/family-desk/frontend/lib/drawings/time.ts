// A chart is laid out by bar, not by clock: an overnight gap is one bar wide. A time is therefore placed by its position among the bars (`keys`, the epoch
// second of each bar, ascending), measured in fractions of a bar, and a position past either end continues at that end's own bar step. A time is the epoch
// second of a bar; on a stand-in timeline (a chart whose bars carry made-up times) it is that made-up second, and nothing here ever turns a time into text, so
// no drawing can print a real date.

/** Seconds one bar stands for when a chart has fewer than two bars to measure from. */
const FALLBACK_STEP = 60;

/** The seconds one bar is wide at the start and at the end of `keys`. */
function steps(keys: readonly number[]): { first: number; last: number } {
  const n = keys.length;
  if (n < 2) return { first: FALLBACK_STEP, last: FALLBACK_STEP };
  return { first: keys[1]! - keys[0]! || FALLBACK_STEP, last: keys[n - 1]! - keys[n - 2]! || FALLBACK_STEP };
}

/** Where a time sits among the bars (a bar index, fractional between two bars, outside 0..n-1 beyond the ends), or null when the chart has no bars. */
export function timeToLogical(keys: readonly number[], t: number): number | null {
  const n = keys.length;
  if (n === 0) return null;
  const { first, last } = steps(keys);
  if (t <= keys[0]!) return (t - keys[0]!) / first;
  if (t >= keys[n - 1]!) return n - 1 + (t - keys[n - 1]!) / last;
  let lo = 0;
  let hi = n - 1; // keys[lo] < t < keys[hi]
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid]! <= t) lo = mid;
    else hi = mid;
  }
  return lo + (t - keys[lo]!) / (keys[lo + 1]! - keys[lo]!);
}

/**
 * The x of a bar position. The chart places whole bars only (a fraction gives 0), so a position between two bars is interpolated between the two whole
 * neighbours it sits between. Left of the first bar or right of the newest, the chart places the whole bars beyond the ends by its own bar step, so the
 * same rule carries on there. `coordinateOf` is the chart's placement of a whole bar index (null while it cannot place one).
 */
export function barX(logical: number, coordinateOf: (index: number) => number | null): number | null {
  const left = Math.floor(logical);
  const from = coordinateOf(left);
  const to = coordinateOf(left + 1);
  if (from === null || to === null) return null;
  return from + (to - from) * (logical - left);
}

/** The time of the bar nearest a bar position: a press lands on a bar; right of the newest bar it continues at the bar step. Null when the chart has no bars. */
export function logicalToTime(keys: readonly number[], logical: number): number | null {
  const n = keys.length;
  if (n === 0 || !Number.isFinite(logical)) return null;
  const index = Math.round(logical);
  if (index < 0) return Math.round(keys[0]! + index * steps(keys).first);
  if (index > n - 1) return Math.round(keys[n - 1]! + (index - (n - 1)) * steps(keys).last);
  return keys[index]!;
}
