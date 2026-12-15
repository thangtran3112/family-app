import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_DRAWINGS,
  addDrawing,
  barX,
  drawingsKey,
  hitDrawing,
  logicalToTime,
  makeDrawing,
  moved,
  pickDrawing,
  readDrawings,
  removeDrawing,
  timeToLogical,
  writeDrawings,
  type Drawing,
} from "./drawings.ts";

const memory = (initial?: string, key = "k") => {
  const items = new Map<string, string>(initial === undefined ? [] : [[key, initial]]);
  return { items, getItem: (name: string) => items.get(name) ?? null, setItem: (name: string, value: string) => void items.set(name, value) };
};
const line = (id: string): Drawing => makeDrawing(id, "trend", { t: 100, p: 10 }, { t: 160, p: 12 });

// Five one-minute bars with an overnight gap before the fourth: a chart lays out bars, not clock time.
const KEYS = [0, 60, 120, 10_000, 10_060];

test("a lane's drawings are keyed by the lane and the symbol, not by the interval", () => {
  assert.equal(drawingsKey(7, "tsla"), "desk.replayDrawings.7.TSLA");
  assert.notEqual(drawingsKey(7, "TSLA"), drawingsKey(8, "TSLA"));
  assert.notEqual(drawingsKey(7, "TSLA"), drawingsKey(7, "AAPL"));
});

test("write then read round-trips the drawings and whether they are shown", () => {
  const store = memory();
  const state = { items: [line("a"), makeDrawing("b", "hline", { t: 60, p: 11 }, { t: 999, p: 99 }), makeDrawing("c", "rect", { t: 0, p: 9 }, { t: 120, p: 13 })], shown: false };
  writeDrawings(store, "k", state);
  assert.deepEqual(readDrawings(store, "k"), state);
  assert.equal(readDrawings(store, "k").items[1]!.b.p, 11, "a horizontal line is its first anchor alone");
});

test("a missing, empty, broken or throwing store reads as no drawings, never as an error", () => {
  const none = { items: [], shown: true };
  assert.deepEqual(readDrawings(null, "k"), none);
  assert.deepEqual(readDrawings(memory(), "k"), none);
  for (const bad of ["", "not json", "null", "42", "[]", "{}", JSON.stringify({ v: 2, items: [] }), JSON.stringify({ v: 1, items: "no" })]) {
    assert.deepEqual(readDrawings(memory(bad), "k"), none, bad);
  }
  const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
  assert.deepEqual(readDrawings(throwing, "k"), none);
  assert.doesNotThrow(() => writeDrawings(throwing, "k", none));
});

test("one corrupt entry is dropped and the valid ones stay", () => {
  const good = line("ok");
  const stored = JSON.stringify({
    v: 1,
    shown: "maybe",
    items: [good, { id: "", kind: "trend", a: good.a, b: good.b }, { ...good, id: "x", kind: "circle" }, { ...good, id: "y", a: { t: "now", p: 1 } }, { ...good, id: "z", b: { t: 1, p: null } }, null, 3],
  });
  assert.deepEqual(readDrawings(memory(stored), "k"), { items: [good], shown: true }, "a bad `shown` falls back to shown");
});

test("the list is capped: the oldest drawing goes first", () => {
  let items: Drawing[] = [];
  for (let n = 0; n < MAX_DRAWINGS + 5; n += 1) items = addDrawing(items, line(`d${n}`));
  assert.equal(items.length, MAX_DRAWINGS);
  assert.equal(items[0]!.id, "d5");
  assert.deepEqual(removeDrawing(items, "d5").map((item) => item.id).slice(0, 2), ["d6", "d7"]);
  const stored = memory(JSON.stringify({ v: 1, items }));
  assert.equal(readDrawings(stored, "k").items.length, MAX_DRAWINGS);
});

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
  const stored = JSON.stringify(makeDrawing("s", "trend", { t: logicalToTime(standIn, 1)!, p: 5 }, { t: logicalToTime(standIn, 3)!, p: 6 }));
  assert.equal(/\d{4}-\d{2}-\d{2}|T\d{2}:/.test(stored), false, "a drawing stores numbers only, never a date or a time of day");
});

const at = (x: number, y: number) => ({ x, y });
const placed = (ax: number, ay: number, bx: number, by: number) => ({ a: at(ax, ay), b: at(bx, by) });

test("a trend line is hit near its segment, not past its ends", () => {
  const segment = placed(0, 0, 100, 0);
  assert.equal(hitDrawing("trend", segment, at(50, 5)), true);
  assert.equal(hitDrawing("trend", segment, at(50, 12)), false);
  assert.equal(hitDrawing("trend", segment, at(107, 0)), true, "within tolerance of the end point");
  assert.equal(hitDrawing("trend", segment, at(120, 0)), false);
  assert.equal(hitDrawing("trend", placed(10, 10, 10, 10), at(12, 12)), true, "a zero-length line is a point");
  assert.equal(hitDrawing("trend", placed(0, 0, 100, 100), at(50, 50)), true);
});

test("a horizontal line is hit across the whole width at its price", () => {
  const level = placed(40, 70, 40, 70);
  assert.equal(hitDrawing("hline", level, at(5000, 72)), true);
  assert.equal(hitDrawing("hline", level, at(-300, 70)), true);
  assert.equal(hitDrawing("hline", level, at(40, 90)), false);
});

test("a rectangle is hit anywhere inside it and just around it, whichever corner came first", () => {
  const box = placed(100, 80, 20, 20);
  assert.equal(hitDrawing("rect", box, at(60, 50)), true);
  assert.equal(hitDrawing("rect", box, at(14, 50)), true);
  assert.equal(hitDrawing("rect", box, at(60, 120)), false);
  assert.equal(hitDrawing("rect", box, at(130, 50)), false);
});

test("the newest of overlapping drawings is the one picked, and one the chart cannot place is skipped", () => {
  const items = [line("under"), line("over"), line("lost")];
  const place = (drawing: Drawing) => (drawing.id === "lost" ? null : placed(0, 0, 100, 0));
  assert.equal(pickDrawing(items, place, at(50, 0))?.id, "over");
  assert.equal(pickDrawing(items, place, at(50, 60)), null);
  assert.equal(pickDrawing([], place, at(50, 0)), null);
});

test("a press that barely moves is a click, a drag past the slop is a drag", () => {
  assert.equal(moved(at(10, 10), at(12, 12)), false);
  assert.equal(moved(at(10, 10), at(10, 16)), true);
  assert.equal(moved(at(10, 10), at(-20, 10)), true);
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
