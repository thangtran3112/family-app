import assert from "node:assert/strict";
import test from "node:test";
import { barX, logicalToTime, timeToLogical } from "./time.ts";

// Five one-minute bars with an overnight gap before the fourth: a chart lays out bars, not clock time.
const KEYS = [0, 60, 120, 10_000, 10_060];

test("a time maps to a bar position and back: bars are one unit apart, whatever the clock gap", () => {
  assert.equal(timeToLogical(KEYS, 0), 0);
  assert.equal(timeToLogical(KEYS, 60), 1);
  assert.equal(timeToLogical(KEYS, 10_000), 3, "the overnight gap is one bar wide");
  assert.equal(timeToLogical(KEYS, 90), 1.5);
  assert.equal(timeToLogical(KEYS, 10_030), 3.5);
  for (const index of [0, 1, 2, 3, 4]) assert.equal(logicalToTime(KEYS, index), KEYS[index]);
  assert.equal(logicalToTime(KEYS, 2.6), 10_000, "a press lands on the nearest bar");
  assert.equal(timeToLogical([], 5), null);
  assert.equal(logicalToTime([], 0), null);
  assert.equal(logicalToTime(KEYS, Number.NaN), null);
});

test("a position past either end continues at that end's bar step, so a drawing in the blank space right of the newest bar keeps its place", () => {
  assert.equal(logicalToTime(KEYS, 6), 10_060 + 2 * 60);
  assert.equal(timeToLogical(KEYS, 10_060 + 2 * 60), 6);
  assert.equal(logicalToTime(KEYS, -2), -120);
  assert.equal(timeToLogical(KEYS, -120), -2);
  assert.equal(logicalToTime([500], 3), 500 + 3 * 60, "one bar has no step to measure: a minute is assumed");
  assert.equal(timeToLogical([500], 680), 3);
});

test("a drawing survives an interval switch: its time lands between the bars of the new interval, in the same place", () => {
  const oneMinute = Array.from({ length: 30 }, (_, index) => index * 60);
  const fiveMinute = Array.from({ length: 6 }, (_, index) => index * 300);
  const anchorTime = logicalToTime(oneMinute, 10)!; // bar 10 of the 1m chart is 600 s
  assert.equal(timeToLogical(fiveMinute, anchorTime), 2, "600 s is the third 5m bar");
  assert.equal(timeToLogical(oneMinute, anchorTime), 10);
  // A time inside a 5m bar sits part-way along it.
  assert.equal(timeToLogical(fiveMinute, 450), 1.5);
});

test("a daily chart and a stand-in timeline anchor the same way, with no date in sight", () => {
  const day = 86_400;
  const daily = Array.from({ length: 5 }, (_, index) => Date.UTC(2026, 8, 21 + index) / 1000); // five days; the weekend gap is not a day here, bars are
  assert.equal(timeToLogical(daily, daily[3]!), 3);
  assert.equal(logicalToTime(daily, 4.4), daily[4]);
  assert.equal(logicalToTime(daily, 6), daily[4]! + 2 * day);
  // The stand-in timeline of a chart with made-up days (D1, D2, ...): bars are 1..n seconds apart in epoch terms, and nothing about them is a real day.
  const standIn = [1, 2, 3, 4];
  assert.equal(timeToLogical(standIn, 3), 2);
  assert.equal(logicalToTime(standIn, 2), 3);
  const stored = JSON.stringify({ points: [{ t: logicalToTime(standIn, 1)!, p: 5 }, { t: logicalToTime(standIn, 3)!, p: 6 }] });
  assert.equal(/\d{4}-\d{2}-\d{2}|T\d{2}:/.test(stored), false, "a drawing stores numbers only, never a date or a time of day");
});

// The chart places whole bars only: a fractional index gives 0 (lightweight-charts' `indexToCoordinate`), so a bar position is placed between its two whole neighbours.
const chartX = (index: number) => (Number.isInteger(index) ? 100 + index * 10 : 0);

test("a time between two bars is placed between them, not at the chart's left edge", () => {
  assert.equal(barX(timeToLogical(KEYS, 90)!, chartX), 115, "halfway between bars 1 and 2");
  assert.equal(barX(timeToLogical(KEYS, 10_030)!, chartX), 135, "halfway between the bars either side of the overnight gap");
  assert.equal(barX(2.25, chartX), 122.5);
});

test("a whole bar is placed where the chart places it, and a position the chart cannot place is null", () => {
  assert.equal(barX(3, chartX), 130);
  assert.equal(barX(3, () => null), null);
});

test("left of the first bar and right of the newest bar carry the bar step on, never 0", () => {
  assert.equal(barX(timeToLogical(KEYS, -90)!, chartX), 85, "half a bar left of bar 0");
  assert.equal(barX(timeToLogical(KEYS, -120)!, chartX), 80, "two bars left of bar 0");
  assert.equal(barX(timeToLogical(KEYS, 10_060 + 30)!, chartX), 145, "half a bar right of the newest bar");
  assert.equal(barX(timeToLogical(KEYS, 10_060 + 2 * 60)!, chartX), 160, "two bars right of the newest bar");
});

