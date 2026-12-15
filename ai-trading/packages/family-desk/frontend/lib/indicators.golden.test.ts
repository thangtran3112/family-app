// Golden tests: the browser's indicators pinned to values that do not come from the code under test, and (through the
// shared fixture) to the backend's `core/indicators.py`. The backend pins the same file in `tests/test_indicator_golden.py`.
//
// References: closed forms derived by hand (a ramp's EMA and MACD, a 14-bar RSI, a three-bar VWAP); TA-Lib 0.8.3 on the
// classic 33-close Wilder RSI series and at the last of 300 REAL daily TSLA bars (Alpaca SIP); plain-Python loops over
// REAL one-minute TSLA bars (Alpaca SIP). Regenerate the fixture with `backend/tests/make_indicator_golden.py`.
//
// Conventions (the backend's, which these functions follow): Wilder smoothing seeded by the mean of the first `period`
// values; EMA seeded with the FIRST value and unknown until `period` bars; VWAP of the typical price (h+l+c)/3 over the
// regular session only (pre- and after-hours bars read unknown), restarting each New York trading day.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { calcATRWithGaps, calcBOLLWithGaps, calcStochasticWithGaps, calcVWAPWithGaps } from "./indicators-with-gaps.ts";
import { calcATR, calcBOLL, calcEMA, calcMA, calcMACD, calcRSI, calcStochastic, calcVWAP } from "./indicators.ts";

type Pinned = [index: number, value: number];
const golden = JSON.parse(readFileSync(new URL("../../contracts/fixtures/indicator-golden-v1/golden.json", import.meta.url), "utf8")) as {
  daily: { rows: [string, number, number, number][] };
  daily_last: Record<string, number>;
  daily_warmup: Record<string, Pinned[]>;
  minutes: { rows: [string, number, number, number, number, string][] };
  vwap: (number | null)[];
};
const closes = golden.daily.rows.map((row) => row[3]);
const near = (actual: number | null | undefined, expected: number, tolerance: number, label = "") => {
  assert.ok(typeof actual === "number" && Math.abs(actual - expected) <= tolerance, `${label} expected ${expected} ± ${tolerance}, got ${actual}`);
};
const last = <T>(values: T[]): T => values[values.length - 1]!;

// ---- RSI ----

// The classic 14-period RSI worked example (Wilder / StockCharts): 33 closes give 19 values. TA-Lib 0.8.3 `RSI(close, 14)` on
// exactly these closes, bars 14..32, rounded to the cent.
const WILDER_CLOSES = [
  44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0, 46.03, 46.41, 46.22, 45.64, 46.21, 46.25,
  45.71, 46.45, 45.78, 45.35, 44.03, 44.18, 44.22, 44.57, 43.42, 42.66, 43.13,
];
const WILDER_RSI = [70.46, 66.25, 66.48, 69.35, 66.29, 57.92, 62.88, 63.21, 56.01, 62.34, 54.67, 50.39, 40.02, 41.49, 41.9, 45.5, 37.32, 33.09, 37.79];

test("RSI 14 matches the Wilder worked example", () => {
  const rsi = calcRSI(WILDER_CLOSES, 14);
  assert.deepEqual(rsi.slice(0, 14), new Array(14).fill(null));
  WILDER_RSI.forEach((expected, i) => near(rsi[14 + i], expected, 0.005, `bar ${14 + i}`));
});

test("RSI is Wilder's smoothing, not a simple moving average", () => {
  // 15 closes alternating +1/-1 (seven ups, seven downs): average gain = average loss = 0.5, so RSI = 50.
  const data = Array.from({ length: 15 }, (_, i) => 10 + (i % 2));
  near(calcRSI(data, 14)[14], 50, 1e-12);
  // A +2 bar. Wilder: gain 8.5/14, loss 6.5/14, RSI = 100 * 8.5 / 15. A simple 14-bar average would read 100 * 8 / 15 = 53.33.
  data.push(12);
  near(calcRSI(data, 14)[15], (100 * 8.5) / 15, 1e-12);
  // Then a -1 bar: gain = 8.5 * 13 / 196, loss = (6.5 * 13 + 14) / 196, RSI = 100 * 110.5 / 209.
  data.push(11);
  near(calcRSI(data, 14)[16], (100 * 110.5) / 209, 1e-12);
});

test("RSI extremes: no losses 100, no gains 0, nothing moved 50 (as the backend), too few bars unknown", () => {
  assert.equal(last(calcRSI(Array.from({ length: 29 }, (_, i) => i + 1), 14)), 100);
  assert.equal(last(calcRSI(Array.from({ length: 29 }, (_, i) => 30 - i), 14)), 0);
  assert.equal(last(calcRSI(new Array(30).fill(5), 14)), 50);
  assert.ok(calcRSI(Array.from({ length: 14 }, (_, i) => i + 1), 14).every((value) => value === null)); // 13 deltas: one short
});

// ---- EMA and MACD ----

test("EMA is seeded with the first value and unknown until `period` bars", () => {
  // Two bars, period 2 (alpha 2/3): seeded with 10 -> 2/3 * 20 + 1/3 * 10 = 16.667. An SMA seed would read 15.
  const ema = calcEMA([10, 20], 2);
  assert.equal(ema[0], null);
  near(ema[1], 50 / 3, 1e-12);
});

test("EMA of a ramp follows its closed form EMA_t = t - ((1 - a) / a) * (1 - (1 - a)^t)", () => {
  for (const period of [9, 21]) {
    const alpha = 2 / (period + 1);
    const ema = calcEMA(Array.from({ length: 120 }, (_, t) => t), period);
    assert.deepEqual(ema.slice(0, period - 1), new Array(period - 1).fill(null));
    for (let t = period - 1; t < 120; t++) near(ema[t], t - ((1 - alpha) / alpha) * (1 - (1 - alpha) ** t), 1e-10, `EMA ${period} bar ${t}`);
  }
  // The lag settles at (period - 1) / 2 bars: 4 for an EMA 9, 10 for an EMA 21.
  near(last(calcEMA(Array.from({ length: 400 }, (_, t) => t), 9)), 399 - 4, 1e-9);
  near(last(calcEMA(Array.from({ length: 400 }, (_, t) => t), 21)), 399 - 10, 1e-9);
});

test("MACD of a ramp follows its closed form and settles at 7 with a zero histogram", () => {
  // line_t = 12.5 * (1 - (25/27)^t) - 5.5 * (1 - (11/13)^t) (the EMA 26 lag of 12.5 minus the EMA 12 lag of 5.5).
  const { dif, signal, histogram } = calcMACD(Array.from({ length: 400 }, (_, t) => t));
  assert.ok(dif.slice(0, 25).every((v) => v === null) && dif.slice(25).every((v) => v !== null)); // unknown until `slow` (26) bars
  assert.ok(signal.slice(0, 33).every((v) => v === null) && signal.slice(33).every((v) => v !== null)); // slow + signal - 1 = 34 bars
  assert.ok(histogram.slice(0, 33).every((v) => v === null));
  for (let t = 25; t < 400; t++) near(dif[t], 12.5 * (1 - (25 / 27) ** t) - 5.5 * (1 - (11 / 13) ** t), 1e-10, `line bar ${t}`);
  for (let t = 33; t < 400; t++) assert.equal(histogram[t], dif[t]! - signal[t]!);
  near(last(dif), 7, 1e-9);
  near(last(signal), 7, 1e-9);
  near(last(histogram), 0, 1e-9);
});

test("MACD signal is the EMA 9 of the MACD line, seeded with the first MACD value", () => {
  const data = Array.from({ length: 80 }, (_, i) => 100 + 10 * Math.sin(i / 5));
  const { dif, signal } = calcMACD(data);
  const alpha = 2 / 10;
  let ema = dif[25]!;
  for (let i = 26; i < 80; i++) {
    ema = alpha * dif[i]! + (1 - alpha) * ema;
    if (i >= 33) near(signal[i], ema, 1e-12, `signal bar ${i}`);
  }
  assert.equal(signal[32], null);
});

// ---- Real daily TSLA bars: TA-Lib at the last bar, and the early bars from independent loops ----

test("real TSLA daily indicators match TA-Lib at the last bar", () => {
  assert.equal(closes.length, 300);
  const macd = calcMACD(closes);
  near(last(calcEMA(closes, 9)), golden.daily_last.ema_9!, 1e-6, "EMA 9");
  near(last(calcEMA(closes, 21)), golden.daily_last.ema_21!, 1e-6, "EMA 21");
  near(last(calcRSI(closes, 14)), golden.daily_last.rsi_14!, 1e-6, "RSI 14");
  near(last(macd.dif), golden.daily_last.macd_line!, 1e-6, "MACD line");
  near(last(macd.signal), golden.daily_last.macd_signal!, 1e-6, "MACD signal");
  near(last(macd.histogram), golden.daily_last.macd_histogram!, 1e-6, "MACD histogram");
});

test("real TSLA daily early bars match the independent loops (the first-value seed's transient)", () => {
  const macd = calcMACD(closes);
  const computed: Record<string, (number | null)[]> = {
    ema_9: calcEMA(closes, 9),
    ema_21: calcEMA(closes, 21),
    rsi_14: calcRSI(closes, 14),
    macd_line: macd.dif,
    macd_signal: macd.signal,
    macd_histogram: macd.histogram,
  };
  for (const [name, values] of Object.entries(computed)) {
    const pinned = golden.daily_warmup[name]!;
    assert.equal(pinned.length, 3, name);
    pinned.forEach(([index, expected]) => near(values[index], expected, 1e-9, `${name} bar ${index}`));
    assert.ok(values.slice(0, pinned[0]![0]).every((value) => value === null), `${name} is unknown before bar ${pinned[0]![0]}`);
  }
});

// ---- VWAP ----

const barAt = (t: string, h: number, l: number, c: number, v: number, ext = false) => ({ t, h, l, c, v, ext });

test("VWAP weights the typical price, not the close", () => {
  // typical = (108 + 96 + 99) / 3 = 101 (the close is 99); then (106 + 100 + 103) / 3 = 103 on three times the volume.
  const vwap = calcVWAP([barAt("2026-10-06T13:30:00Z", 108, 96, 99, 1000), barAt("2026-10-06T13:31:00Z", 106, 100, 103, 3000)]);
  near(vwap[0], 101, 1e-12);
  near(vwap[1], (101 * 1000 + 103 * 3000) / 4000, 1e-12);
});

test("VWAP restarts each New York trading day and skips pre- and after-hours bars", () => {
  const vwap = calcVWAP([
    barAt("2026-10-05T19:59:00Z", 300, 300, 300, 9_000_000), // yesterday's last regular minute
    barAt("2026-10-06T08:00:00Z", 500, 500, 500, 9_000_000, true), // today, pre-market
    barAt("2026-10-06T13:30:00Z", 200, 200, 200, 500),
    barAt("2026-10-06T13:31:00Z", 100, 100, 100, 1000),
    barAt("2026-10-06T20:00:00Z", 700, 700, 700, 9_000_000, true), // today, after-hours
  ]);
  assert.equal(vwap[0], 300);
  assert.equal(vwap[1], null); // no VWAP before the open
  assert.equal(vwap[2], 200); // neither yesterday's volume nor the pre-market volume is in it
  near(vwap[3], (200 * 500 + 100 * 1000) / 1500, 1e-12);
  assert.equal(vwap[4], null); // none after the close
});

test("VWAP is unknown until the first traded minute", () => {
  const vwap = calcVWAP([barAt("2026-10-06T13:30:00Z", 105, 99, 102, 0), barAt("2026-10-06T13:31:00Z", 108, 96, 99, 100)]);
  assert.equal(vwap[0], null);
  near(vwap[1], 101, 1e-12);
});

test("real TSLA minute VWAP matches the independent loop, restarting at the 09-25 open", () => {
  const bars = golden.minutes.rows.map(([t, h, l, c, v, phase]) => ({ t, h, l, c, v, ext: phase !== "regular" }));
  assert.equal(bars.length, 150);
  assert.equal(golden.vwap.length, 150);
  for (const compute of [calcVWAP, (input: typeof bars) => calcVWAPWithGaps(input)]) {
    const got = compute(bars);
    got.forEach((value, i) => {
      const expected = golden.vwap[i];
      if (expected === null || expected === undefined) assert.equal(value, null, `bar ${i}`);
      else near(value, expected, Math.abs(expected) * 1e-12, `bar ${i}`);
    });
  }
  const open = bars.findIndex((bar) => bar.t === "2026-09-25T13:30:00Z");
  near(calcVWAP(bars)[open], (bars[open]!.h + bars[open]!.l + bars[open]!.c) / 3, 1e-12); // its own typical price
  assert.ok(bars.slice(0, open).filter((bar) => !bar.ext).length === 20 && bars.filter((bar) => bar.ext).length === 40);
});

// ---- SMA 50 / 100 / 200, Stochastic, ATR 14 on the real daily bars: TA-Lib at the last bar, and the ATR warm-up from the independent loop ----
const highs = golden.daily.rows.map((row) => row[1]);
const lows = golden.daily.rows.map((row) => row[2]);

test("real TSLA daily SMA 50, 100 and 200 match TA-Lib at the last bar and start at bar 49, 99 and 199", () => {
  for (const [period, key] of [[50, "sma_50"], [100, "sma_100"], [200, "sma_200"]] as const) {
    const sma = calcMA(closes, period);
    near(last(sma), golden.daily_last[key]!, 1e-9, `SMA ${period}`);
    assert.equal(sma.findIndex((value) => value !== null), period - 1, `SMA ${period} first bar`);
  }
});

test("real TSLA daily Stochastic (14, 3, 3) and ATR 14 match TA-Lib at the last bar, and the ATR warm-up matches the loop", () => {
  const stoch = calcStochastic(highs, lows, closes, 14, 3, 3);
  near(last(stoch.k), golden.daily_last.stoch_k!, 1e-9, "Stochastic %K");
  near(last(stoch.d), golden.daily_last.stoch_d!, 1e-9, "Stochastic %D");
  const atr = calcATR(highs, lows, closes, 14);
  near(last(atr), golden.daily_last.atr_14!, 1e-9, "ATR 14");
  for (const [index, expected] of golden.daily_warmup.atr_14!) near(atr[index], expected, 1e-9, `ATR 14 bar ${index}`);
  assert.equal(atr.findIndex((value) => value !== null), 13);
});

// ---- Bollinger Bands, and the same indicators on one fixed 20-bar series: hand-computed ----
// Every number below is worked from the textbook formula on these integers, not read off the code under test.
//   bar:   0  1  2  3  4  5  6  7  8  9 10 11 12 13 14 15 16 17 18 19
const H = [10, 11, 12, 11, 13, 14, 13, 15, 16, 15, 14, 16, 17, 18, 17, 16, 18, 19, 18, 20];
const L = [8, 9, 10, 9, 11, 12, 11, 13, 14, 13, 12, 14, 15, 16, 15, 14, 16, 17, 16, 18];
const C = [9, 10, 11, 10, 12, 13, 12, 14, 15, 14, 13, 15, 16, 17, 16, 15, 17, 18, 17, 19];

test("SMA 50 and SMA 200 start only when 50 and 200 closes exist, and are the plain mean of the last N closes", () => {
  const ramp = Array.from({ length: 210 }, (_, i) => i + 1); // closes 1..210
  const sma50 = calcMA(ramp, 50);
  const sma200 = calcMA(ramp, 200);
  assert.ok(sma50.slice(0, 49).every((value) => value === null) && sma200.slice(0, 199).every((value) => value === null));
  near(sma50[49], 25.5, 1e-12); // (1 + ... + 50) / 50 = 1275 / 50
  near(sma200[199], 100.5, 1e-12); // 20100 / 200
  near(sma200[209], 110.5, 1e-12); // mean of 11..210 = (11 + 210) / 2
});

test("Bollinger (5, 2): middle = mean of 5 closes, bands = middle +- 2 population standard deviations (divide by N, not N - 1)", () => {
  // Bar 4 closes 9,10,11,10,12: mean 10.4, variance (1.96 + 0.16 + 0.36 + 0.16 + 2.56) / 5 = 1.04, sd = sqrt(1.04) = 1.0198039.
  // Bar 7 closes 10,12,13,12,14: mean 12.2, variance (4.84 + 0.04 + 0.64 + 0.04 + 3.24) / 5 = 1.76, sd = sqrt(1.76) = 1.3266499.
  const { upper, mid, lower } = calcBOLL(C, 5, 2);
  assert.ok(mid.slice(0, 4).every((value) => value === null) && upper.slice(0, 4).every((value) => value === null));
  near(mid[4], 10.4, 1e-12);
  near(upper[4], 12.4396078, 1e-7); // 10.4 + 2 * 1.0198039
  near(lower[4], 8.3603922, 1e-7);
  near(mid[7], 12.2, 1e-12);
  near(upper[7], 14.8532998, 1e-7); // 12.2 + 2 * 1.3266499
  near(lower[7], 9.5467002, 1e-7);
  // A sample deviation (divide by N - 1) would give sd 1.1401754 at bar 4 and put the upper band at 12.6803509: the bands are not that.
  assert.ok(Math.abs(upper[4]! - (10.4 + 2 * Math.sqrt(5.2 / 4))) > 0.2);
});

test("Bollinger (20, 2) on the real daily bars: the middle is the SMA 20 TA-Lib reports and the bands are symmetric about it", () => {
  const { upper, mid, lower } = calcBOLL(closes, 20, 2);
  near(last(mid), golden.daily_last.sma_20!, 1e-9, "middle band");
  near(last(upper)! - last(mid)!, last(mid)! - last(lower)!, 1e-9, "symmetric");
  // Population deviation of the last 20 closes, from the definition.
  const window = closes.slice(-20);
  const mean = window.reduce((sum, value) => sum + value, 0) / 20;
  near(last(upper), mean + 2 * Math.sqrt(window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / 20), 1e-9, "upper band");
  assert.equal(mid.findIndex((value) => value !== null), 19);
});

test("Stochastic (14, 3, 3): raw %K, slow %K = mean of 3 raw, %D = mean of 3 slow %K", () => {
  // Bar 13: highest high of bars 0-13 is 18, lowest low 8, close 17: raw = 100 * (17 - 8) / (18 - 8) = 90.
  // Bar 14: bars 1-14 high 18, low 9, close 16: 100 * 7 / 9.   Bar 15: bars 2-15 high 18, low 9, close 15: 100 * 6 / 9.
  // Slow %K at bar 15 = (90 + 700 / 9 + 600 / 9) / 3 = 2110 / 27 = 78.148148. Raw at bars 16..19: 88.889, 87.5, 75, 88.889.
  const { k, d } = calcStochastic(H, L, C, 14, 3, 3);
  assert.ok(k.slice(0, 15).every((value) => value === null), "slow %K starts at bar 15 (14 + 3 - 1 bars)");
  assert.ok(d.slice(0, 17).every((value) => value === null), "%D starts at bar 17 (14 + 3 + 3 - 2 bars)");
  near(k[15], 2110 / 27, 1e-12);
  near(k[16], 77.7777778, 1e-7); // (700/9 + 600/9 + 800/9) / 3
  near(k[17], 81.0185185, 1e-7); // (600/9 + 800/9 + 87.5) / 3
  near(k[18], 83.7962963, 1e-7);
  near(k[19], 83.7962963, 1e-7);
  near(d[17], 78.9814815, 1e-7); // (k15 + k16 + k17) / 3
  near(d[18], 80.8641975, 1e-7);
  near(d[19], 82.8703704, 1e-7);
});

test("Stochastic with no range reads 50, and fewer bars than the lookback read unknown", () => {
  const flat = new Array(20).fill(5);
  assert.equal(last(calcStochastic(flat, flat, flat, 14, 3, 3).k), 50);
  assert.ok(calcStochastic(H.slice(0, 13), L.slice(0, 13), C.slice(0, 13), 14, 3, 3).k.every((value) => value === null));
});

test("ATR 14 is Wilder's: the mean of the first 14 true ranges at bar 13, then (previous * 13 + TR) / 14", () => {
  // TR = max(high, prior close) - min(low, prior close); bar 0 is high - low. Here TR = 2 except 3 at bars 4, 7, 11, 16 and 19.
  // Bar 13 = (2 * 11 + 3 * 3) / 14 = 31 / 14 = 2.2142857. Bar 14 = (31 / 14 * 13 + 2) / 14.
  const atr = calcATR(H, L, C, 14);
  assert.ok(atr.slice(0, 13).every((value) => value === null));
  near(atr[13], 31 / 14, 1e-12);
  near(atr[14], ((31 / 14) * 13 + 2) / 14, 1e-12);
  near(atr[14], 2.1989796, 1e-7);
  near(atr[16], 2.2429977, 1e-7); // a TR of 3 at bar 16
  near(atr[19], 2.2659861, 1e-7);
});

test("ATR counts a gap: a bar that opens above the prior close takes its range from that close", () => {
  // Bar 1: TR = max(30, 9) - min(28, 9) = 21, not high - low (2). With period 2: ATR(bar 1) = (2 + 21) / 2.
  assert.deepEqual(calcATR([10, 30], [8, 28], [9, 29], 2), [null, 11.5]);
});

test("no look-ahead: every new indicator at bar i is the same whether or not later bars exist", () => {
  const cut = 17;
  const full = { boll: calcBOLL(C, 5, 2), stoch: calcStochastic(H, L, C), atr: calcATR(H, L, C), sma: calcMA(C, 5) };
  const part = { boll: calcBOLL(C.slice(0, cut), 5, 2), stoch: calcStochastic(H.slice(0, cut), L.slice(0, cut), C.slice(0, cut)), atr: calcATR(H.slice(0, cut), L.slice(0, cut), C.slice(0, cut)), sma: calcMA(C.slice(0, cut), 5) };
  assert.deepEqual(part.boll.upper, full.boll.upper.slice(0, cut));
  assert.deepEqual(part.boll.lower, full.boll.lower.slice(0, cut));
  assert.deepEqual(part.stoch.k, full.stoch.k.slice(0, cut));
  assert.deepEqual(part.stoch.d, full.stoch.d.slice(0, cut));
  assert.deepEqual(part.atr, full.atr.slice(0, cut));
  assert.deepEqual(part.sma, full.sma.slice(0, cut));
});

test("with gaps, Bollinger, Stochastic and ATR warm up again after the gap and never read across it", () => {
  const bars = H.map((h, i) => ({ h, l: L[i]!, c: C[i]! }));
  // A gap bar at index 6 splits the series into bars 0-5 (6 bars) and bars 7-19 (13 bars).
  const gapped = bars.map((bar, i) => (i === 6 ? { h: null, l: null, c: null } : bar));
  const boll = calcBOLLWithGaps(gapped.map((bar) => bar.c), 5, 2);
  assert.equal(boll.mid[6], null);
  assert.equal(boll.mid[7], null, "the run after the gap needs its own 5 closes");
  assert.deepEqual(boll.mid.slice(0, 6), calcBOLL(C.slice(0, 6), 5, 2).mid);
  near(boll.mid[11], calcBOLL(C.slice(7), 5, 2).mid[4]!, 1e-12);
  // 13 bars after the gap, and 6 before it, are too few for a 14-bar stochastic or ATR.
  assert.ok(calcStochasticWithGaps(gapped).k.every((value) => value === null));
  assert.ok(calcATRWithGaps(gapped).every((value) => value === null));
  // With a short lookback each run is its own series.
  const atr = calcATRWithGaps(gapped, 3);
  assert.equal(atr[6], null);
  assert.deepEqual(atr.slice(7), calcATR(H.slice(7), L.slice(7), C.slice(7), 3));
  // No gap: the same as the plain function.
  assert.deepEqual(calcStochasticWithGaps(bars), calcStochastic(H, L, C));
});
