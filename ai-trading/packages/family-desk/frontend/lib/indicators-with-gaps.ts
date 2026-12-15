import { calcATR, calcBOLL, calcEMA, calcMA, calcMACD, calcRSI, calcStochastic, calcVWAP } from "./indicators.ts";

type NullableValues = Array<number | null>;

function finiteSegments(values: NullableValues, calculate: (segment: number[]) => NullableValues): NullableValues {
  const output = new Array<number | null>(values.length).fill(null);
  let start = 0;
  while (start < values.length) {
    while (start < values.length && (values[start] === null || !Number.isFinite(values[start]))) start++;
    if (start === values.length) break;
    let end = start;
    while (end < values.length && values[end] !== null && Number.isFinite(values[end])) end++;
    const segment = values.slice(start, end) as number[];
    calculate(segment).forEach((value, index) => {
      output[start + index] = value !== null && Number.isFinite(value) ? value : null;
    });
    start = end;
  }
  return output;
}

export function calcEMAWithGaps(values: NullableValues, period: number): NullableValues {
  return finiteSegments(values, (segment) => calcEMA(segment, period));
}

export function calcMAWithGaps(values: NullableValues, period: number): NullableValues {
  return finiteSegments(values, (segment) => calcMA(segment, period));
}

export function calcRSIWithGaps(values: NullableValues, period = 14): NullableValues {
  return finiteSegments(values, (segment) => calcRSI(segment, period));
}

export function calcMACDWithGaps(values: NullableValues) {
  const dif = new Array<number | null>(values.length).fill(null);
  const signal = new Array<number | null>(values.length).fill(null);
  const histogram = new Array<number | null>(values.length).fill(null);
  let start = 0;
  while (start < values.length) {
    while (start < values.length && (values[start] === null || !Number.isFinite(values[start]))) start++;
    if (start === values.length) break;
    let end = start;
    while (end < values.length && values[end] !== null && Number.isFinite(values[end])) end++;
    const result = calcMACD(values.slice(start, end) as number[]);
    for (let index = 0; index < end - start; index++) {
      dif[start + index] = Number.isFinite(result.dif[index]) ? result.dif[index] : null;
      signal[start + index] = Number.isFinite(result.signal[index]) ? result.signal[index] : null;
      histogram[start + index] = Number.isFinite(result.histogram[index]) ? result.histogram[index] : null;
    }
    start = end;
  }
  return { dif, signal, histogram };
}

export type NullableVwapBar = { t: string; h: number | null; l: number | null; c: number | null; v: number | null; ext?: boolean };

/**
 * VWAP over bars that may have gaps. A gap bar reads as unknown and contributes nothing; it does not
 * restart the session sum (VWAP only resets at the New York trading day, unlike the warm-up indicators).
 */
export function calcVWAPWithGaps(bars: NullableVwapBar[], asset: "stock" | "future" = "stock"): NullableValues {
  const output = new Array<number | null>(bars.length).fill(null);
  const known: number[] = [];
  const complete: Array<{ t: string; h: number; l: number; c: number; v: number; ext?: boolean }> = [];
  bars.forEach((bar, index) => {
    const { h, l, c, v } = bar;
    if (h === null || l === null || c === null || v === null || ![h, l, c, v].every(Number.isFinite)) return;
    known.push(index);
    complete.push({ t: bar.t, h, l, c, v, ext: bar.ext });
  });
  calcVWAP(complete, asset).forEach((value, position) => {
    output[known[position]!] = value !== null && Number.isFinite(value) ? value : null;
  });
  return output;
}

const known = (value: number | null): value is number => value !== null && Number.isFinite(value);
const orNull = (value: number | null | undefined): number | null => (value !== null && value !== undefined && Number.isFinite(value) ? value : null);

/** Bollinger Bands over closes that may have gaps: each run of known closes warms up on its own, so a band never joins across a gap. */
export function calcBOLLWithGaps(values: NullableValues, period = 20, mult = 2) {
  const upper = new Array<number | null>(values.length).fill(null);
  const mid = new Array<number | null>(values.length).fill(null);
  const lower = new Array<number | null>(values.length).fill(null);
  for (const [start, end] of knownRuns(values)) {
    const band = calcBOLL(values.slice(start, end) as number[], period, mult);
    for (let index = 0; index < end - start; index++) {
      upper[start + index] = orNull(band.upper[index]);
      mid[start + index] = orNull(band.mid[index]);
      lower[start + index] = orNull(band.lower[index]);
    }
  }
  return { upper, mid, lower };
}

export type NullableRangeBar = { h: number | null; l: number | null; c: number | null };

/** The runs of bars whose high, low and close are all known: the lookback of a range indicator restarts after a gap. */
function completeBarRuns(bars: readonly NullableRangeBar[]): Array<[number, number]> {
  return knownRuns(bars.map((bar) => (known(bar.h) && known(bar.l) && known(bar.c) ? 0 : null)));
}

function knownRuns(values: NullableValues): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  let start = 0;
  while (start < values.length) {
    while (start < values.length && !known(values[start]!)) start++;
    if (start === values.length) break;
    let end = start;
    while (end < values.length && known(values[end]!)) end++;
    runs.push([start, end]);
    start = end;
  }
  return runs;
}

/** Slow stochastic over bars that may have gaps: %K and %D warm up again after each gap. */
export function calcStochasticWithGaps(bars: readonly NullableRangeBar[], period = 14, kSmooth = 3, dPeriod = 3) {
  const k = new Array<number | null>(bars.length).fill(null);
  const d = new Array<number | null>(bars.length).fill(null);
  for (const [start, end] of completeBarRuns(bars)) {
    const run = bars.slice(start, end) as Array<{ h: number; l: number; c: number }>;
    const result = calcStochastic(run.map((bar) => bar.h), run.map((bar) => bar.l), run.map((bar) => bar.c), period, kSmooth, dPeriod);
    for (let index = 0; index < end - start; index++) {
      k[start + index] = orNull(result.k[index]);
      d[start + index] = orNull(result.d[index]);
    }
  }
  return { k, d };
}

/** ATR over bars that may have gaps: the true range of the first bar after a gap has no prior close, and the average starts again. */
export function calcATRWithGaps(bars: readonly NullableRangeBar[], period = 14): NullableValues {
  const output = new Array<number | null>(bars.length).fill(null);
  for (const [start, end] of completeBarRuns(bars)) {
    const run = bars.slice(start, end) as Array<{ h: number; l: number; c: number }>;
    calcATR(run.map((bar) => bar.h), run.map((bar) => bar.l), run.map((bar) => bar.c), period).forEach((value, index) => {
      output[start + index] = orNull(value);
    });
  }
  return output;
}
