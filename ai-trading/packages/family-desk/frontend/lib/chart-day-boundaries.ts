import { chartTime, etDayKey, timeKey, type ChartBar } from "./chart-data.ts";

/** Where the New York day changes in a run of bars: `at` holds the index of each bar whose day differs from the bar before it (bar 0 is never one). */
export type DayBoundaries = {
  /** The first and last bar the answer was worked out from, and the New York day of the last: what a longer series must still start and continue with for the answer to extend. */
  first: string;
  last: string;
  lastDay: string;
  count: number;
  at: readonly number[];
};

const startOf = (bars: readonly ChartBar[], index: number) => timeKey(chartTime(bars[index]!.t));

/**
 * The day boundaries of `bars` (in time order). Weekends, holidays and the overnight gap count: a boundary is any two consecutive bars on different
 * New York days, whatever lies between them. A date-only bar (a daily chart) has no clock and no boundary.
 *
 * The answer depends only on the bars. `known`, the answer for an earlier state of the same series, is a shortcut: when the bars still start and continue
 * with the bars it was worked out from, only the bars added since are read (a new bar costs one day lookup, not 6,000). It also reuses the same `at`
 * array until a boundary is added, so an unchanged answer is `===` to the one before.
 */
export function dayBoundaries(bars: readonly ChartBar[], known: DayBoundaries | null = null): DayBoundaries {
  if (bars.length === 0) return { first: "", last: "", lastDay: "", count: 0, at: [] };
  if (/^\d{4}-\d{2}-\d{2}$/.test(bars[0]!.t)) return { first: bars[0]!.t, last: bars.at(-1)!.t, lastDay: "", count: bars.length, at: [] };
  const extend = known !== null && known.count > 0 && bars.length >= known.count && bars[0]!.t === known.first && bars[known.count - 1]!.t === known.last;
  let at: readonly number[] = extend ? known.at : [];
  let day = extend ? known.lastDay : "";
  for (let index = extend ? known.count : 0; index < bars.length; index++) {
    const today = etDayKey(startOf(bars, index));
    if (index > 0 && today !== day) at = [...at, index];
    day = today;
  }
  return { first: bars[0]!.t, last: bars.at(-1)!.t, lastDay: day, count: bars.length, at };
}
