import assert from "node:assert/strict";
import test from "node:test";
import { chartPalette } from "../../../../lib/desk/chartPalette.ts";
import { HIT_TOLERANCE } from "../../../../lib/drawings/geometry.ts";
import { baseStyle, type Anchor, type Drawing } from "../../../../lib/drawings/model.ts";
import { formatChange, formatDuration, formatRatio } from "./kit.ts";
import { zonesInView } from "./fib.ts";
import { GROUPS, toolOf } from "./registry.ts";
import type { Geometry, PaintGeometry } from "./types.ts";

// A chart where a bar is 10 px wide (60 s a bar) and a price unit is 2 px upward from y = 200, in a 400 x 200 plot (the same as tools.test.ts).
const g: Geometry = {
  plot: { width: 400, height: 200 },
  barStep: 10,
  x: (t) => (t / 60) * 10,
  y: (p) => 200 - p * 2,
  time: (x) => Math.round(x / 10) * 60,
  price: (y) => (200 - y) / 2,
  place: (points) => points.map((point) => ({ x: (point.t / 60) * 10, y: 200 - point.p * 2 })),
  measure: (text, size) => ({ width: text.length * size * 0.5, height: size }),
  formatPrice: String,
};
const make = (kind: string, points: Anchor[], style: Partial<Drawing["style"]> = {}): Drawing => ({ id: kind, kind, points, style: { ...toolOf(kind)!.defaultStyle, ...style } });
const hit = (d: Drawing, x: number, y: number) => toolOf(d.kind)!.hit(g, d, x, y);

/** A paint context that records every call, every text drawn and every stroke colour set. */
function recorder(geometry: Geometry = g) {
  const calls: string[] = [];
  const texts: string[] = [];
  const strokes: unknown[] = [];
  const ctx = new Proxy({}, {
    get: (_target, name) => (...args: unknown[]) => {
      calls.push(String(name));
      if (name === "fillText") texts.push(String(args[0]));
    },
    set: (_target, name, value) => {
      if (name === "strokeStyle" && value !== chartPalette.ground) strokes.push(value);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  const paint: PaintGeometry = { ...geometry, ctx, stroke: () => {}, fill: () => {} };
  return { paint, calls, texts, strokes };
}
const painted = (d: Drawing, geometry: Geometry = g) => {
  const rec = recorder(geometry);
  toolOf(d.kind)!.paint(rec.paint, d);
  return rec;
};

// Px of the anchors: A (10, 100), B (60, 40), C (110, 80) for the three used below.
const A = { t: 60, p: 50 };
const B = { t: 360, p: 80 };
const C = { t: 660, p: 60 };

test("the registry has the five fib tools and the three measure tools in their groups, in order", () => {
  const kinds = (group: string) => GROUPS.find((entry) => entry.group === group)!.tools.map((tool) => tool.kind);
  assert.deepEqual(kinds("fib"), ["fibRetracement", "fibExtension", "fibChannel", "fibTimeZones", "fibFan"]);
  assert.deepEqual(kinds("measure"), ["priceRange", "dateRange", "dateAndPriceRange"]);
  assert.deepEqual(["fibRetracement", "fibExtension", "fibChannel", "fibTimeZones", "fibFan", "priceRange", "dateRange", "dateAndPriceRange"].map((kind) => toolOf(kind)!.points), [2, 3, 3, 2, 2, 2, 2, 2]);
});

test("a retracement has 0 at the second point and 1 at the first, and is hit on its level lines and its trend line only", () => {
  // Levels are 80 - 30 r: 0 at y 40, 0.5 at price 65 (y 70), 1 at price 50 (y 100), between x 10 and 60.
  const d = make("fibRetracement", [A, B]);
  assert.equal(hit(d, 50, 70), 0, "on the 0.5 line");
  assert.equal(hit(d, 50, 40), 0, "on the 0 line");
  assert.equal(hit(d, 50, 72), 2);
  assert.equal(hit(d, 80, 70), null, "20 px past the right end");
  assert.equal(hit(d, 35, 20), null);
  assert.equal(hit(make("fibRetracement", [A, B], { extendRight: true }), 300, 70), 0, "carried on to the right");
  assert.equal(hit(d, 5, 100), 5, "left of the line");
  assert.equal(hit(make("fibRetracement", [A, B], { extendLeft: true }), 5, 100), 0, "carried on to the plot's left edge");
  const [first, second, ...rest] = toolOf("fibRetracement")!.handles(g, d);
  assert.equal(rest.length, 0);
  assert.deepEqual([first!.x, first!.y, second!.x, second!.y], [10, 100, 60, 40]);
  assert.deepEqual(second!.drag([A, B], C), [A, C]);
});

test("the retracement labels print the ratio and the chart's price, skip a label too near the one above, and the line stays", () => {
  const { texts, calls } = painted(make("fibRetracement", [A, B]));
  // Lines at y 40, 54.16, 62.92, 70, 77.08, 87.16, 100: 0.382 (8.8 px under 0.236) and 0.618 (7.1 px under 0.5) are within the 11 px label height.
  assert.deepEqual(texts.map((text) => text.split(" ")[0]), ["0", "0.236", "0.5", "0.786", "1"]);
  assert.equal(texts[0], "0 (80)");
  assert.equal(texts[2], "0.5 (65)");
  assert.equal(texts[4], "1 (50)");
  assert.equal(calls.filter((call) => call === "stroke").length >= 8, true, "seven levels and the dashed trend are stroked");
});

test("the level colours are the palette's until she picks one, then every level takes hers", () => {
  const own = painted(make("fibRetracement", [A, B])).strokes;
  assert.equal(own.includes(chartPalette.amber), true);
  assert.equal(own.includes(chartPalette.ai), true);
  const hers = painted(make("fibRetracement", [A, B], { color: "#123456" })).strokes;
  assert.deepEqual([...new Set(hers)], ["#123456"]);
});

test("an extension projects the move from point 1 to 2 from point 3, and has three grips", () => {
  // Move = 30; from 60 the levels are 60 + 30 r: 0 at y 80, 1 at price 90 (y 20), 1.618 at y -17.08, between x 60 and 110.
  const d = make("fibExtension", [A, B, C]);
  assert.equal(hit(d, 80, 20), 0, "the 1 line");
  assert.equal(hit(d, 80, 80), 0, "the 0 line");
  assert.equal(hit(d, 80, -17.08)! < 0.01, true, "the 1.618 line");
  assert.equal(hit(d, 80, 200), null);
  const grips = toolOf("fibExtension")!.handles(g, d);
  assert.equal(grips.length, 3);
  assert.deepEqual(grips[2]!.drag([A, B, C], { t: 1, p: 2 }), [A, B, { t: 1, p: 2 }]);
  assert.equal(painted(d).texts.some((text) => text.startsWith("1 (90)")), true);
});

test("a channel puts parallels of the base line at the ratios of point 3's distance", () => {
  // The base runs (10, 100) to (60, 40), so at x 110 it is at y -20; point 3 is at y 100: 120 px under it. Level 0.5 runs (10, 160) to (60, 100).
  const d = make("fibChannel", [A, B, { t: 660, p: 50 }]);
  assert.equal(hit(d, 35, 130), 0, "the 0.5 parallel");
  assert.equal(hit(d, 35, 70), 0, "the base");
  assert.equal(hit(d, 35, 280), null);
  assert.equal(hit(make("fibChannel", [A, B, { t: 660, p: 50 }], { extendRight: true }), 300, 160 - 1.2 * 290)! < 1e-6, true, "the 0.5 parallel carried on");
  assert.equal(toolOf("fibChannel")!.handles(g, d).length, 3);
});

test("time zones sit at the fib numbers times the unit, walk only as far as the plot, and are hit across their whole height", () => {
  assert.deepEqual(zonesInView(10, 60, 400), [{ n: 0, x: 10 }, { n: 1, x: 60 }, { n: 2, x: 110 }, { n: 3, x: 160 }, { n: 5, x: 260 }]);
  assert.deepEqual(zonesInView(300, 250, 400).map((zone) => zone.x), [300, 250, 200, 150, 50], "a unit to the left");
  assert.deepEqual(zonesInView(-100, -50, 400)[0], { n: 2, x: 0 }, "the ones before the plot are skipped, the rest found");
  assert.deepEqual(zonesInView(10, 1000, 400), [{ n: 0, x: 10 }], "the first one past the plot ends the walk");
  assert.deepEqual(zonesInView(10, 10, 400), []);
  const d = make("fibTimeZones", [A, B]);
  assert.equal(hit(d, 112, 5000), 2);
  assert.equal(hit(d, 210, 10), null, "50 px from the nearest line");
  assert.deepEqual(painted(d).texts, ["0", "1", "2", "3", "5"]);
  // A one-bar unit (lines 10 px apart): a number is left out when the line before it is nearer than the number is wide.
  assert.deepEqual(painted(make("fibTimeZones", [A, { t: 120, p: 50 }])).texts, ["0", "2", "5", "8", "13", "21", "34"]);
});

test("a fan runs rays from point 1 through the ratios of the second point's x, and is hit along them", () => {
  // Point 1 (10, 100), point 2 (60, 40): the 0.5 ray passes (60, 70); the 1 ray passes (60, 40).
  const d = make("fibFan", [A, B]);
  assert.equal(hit(d, 60, 70)! < 1e-6, true);
  assert.equal(hit(d, 60, 40)! < 1e-6, true);
  assert.equal(hit(d, 300, 190), null);
  assert.equal(toolOf("fibFan")!.handles(g, d).length, 2);
  // At the second point's x the rays are at y 80, 77.1, 70, 62.9, 60 and 40: a ratio within 11 px of the one printed above it is left out.
  assert.deepEqual(painted(d).texts, ["0.333", "0.618", "1"]);
});

test("a price range reads the change and percent in the chart's price format, with its box hit like a rectangle", () => {
  assert.equal(formatChange(g, 50, 80), "+30 (+60.00%)");
  assert.equal(formatChange(g, 80, 50), "-30 (-37.50%)");
  assert.equal(formatChange(g, 0, 4), "+4");
  const d = make("priceRange", [A, B]); // box x 10..60, y 40..100
  assert.equal(hit(d, 10, 70), 0);
  assert.equal(hit(d, 35, 70), HIT_TOLERANCE, "inside a filled box is a weak hit");
  assert.equal(hit(d, 70, 70), null);
  assert.equal(hit(make("priceRange", [A, B], { fillOpacity: 0 }), 35, 70), null);
  assert.equal(toolOf("priceRange")!.handles(g, d).length, 2);
});

test("a measure label is hidden in a box smaller than it, and the box stays", () => {
  const small = painted(make("priceRange", [A, B])); // 50 px wide; the label is 71 px
  assert.deepEqual(small.texts, []);
  assert.equal(small.calls.includes("stroke"), true);
  const wide = painted(make("priceRange", [A, { t: 1260, p: 80 }]));
  assert.deepEqual(wide.texts, ["+30 (+60.00%)"]);
  const short = painted(make("priceRange", [A, { t: 1260, p: 50.5 }])); // 1 px high
  assert.deepEqual(short.texts, []);
  assert.deepEqual(painted(make("dateRange", [A, B])).texts, [], "5 bars, 5m is 55 px: it does not fit 50");
  assert.deepEqual(painted(make("dateRange", [A, { t: 1260, p: 80 }])).texts, ["20 bars, 20m"]);
  assert.deepEqual(painted(make("dateAndPriceRange", [A, { t: 1260, p: 80 }])).texts, ["+30 (+60.00%)", "20 bars, 20m"]);
});

test("a price range is green up and red down, a date range one colour, and her colour takes over", () => {
  assert.equal(painted(make("priceRange", [A, B])).strokes.includes(chartPalette.up), true);
  assert.equal(painted(make("priceRange", [B, A])).strokes.includes(chartPalette.down), true);
  assert.equal(painted(make("dateAndPriceRange", [B, A])).strokes.includes(chartPalette.down), true);
  assert.equal(painted(make("dateRange", [A, B])).strokes.includes(chartPalette.price), true);
  assert.deepEqual([...new Set(painted(make("priceRange", [B, A], { color: "#123456" })).strokes)], ["#123456"]);
});

test("a date range is a band across the plot's height, hit at its edges and weakly inside, with a duration in days, hours and minutes", () => {
  const d = make("dateRange", [A, B]);
  assert.equal(hit(d, 63, 5000), 3);
  assert.equal(hit(d, 35, 5000), HIT_TOLERANCE);
  assert.equal(hit(d, 70, 5), null);
  assert.equal(formatDuration(0), "0m");
  assert.equal(formatDuration(59 * 60), "59m");
  assert.equal(formatDuration(90), "2m");
  assert.equal(formatDuration(3 * 3600 + 15 * 60), "3h 15m");
  assert.equal(formatDuration(86400), "1d");
  assert.equal(formatDuration(-(2 * 86400 + 3 * 3600 + 15 * 60)), "2d 3h 15m");
  assert.equal(formatRatio(1 / 3), "0.333");
  assert.equal(formatRatio(0.618), "0.618");
  assert.equal(formatRatio(1), "1");
});

test("a drawing with no size paints nothing, is hit nowhere and never throws; neither does one the chart cannot place", () => {
  const flat = (kind: string, points: Anchor[]) => {
    const d = make(kind, points);
    assert.deepEqual(painted(d).calls, [], `${kind} paints nothing`);
    assert.equal(hit(d, 35, 70), null, `${kind} is hit nowhere`);
  };
  const same = { t: 360, p: 50 };
  flat("fibRetracement", [A, { t: 360, p: 50 }]);
  flat("fibExtension", [A, { t: 360, p: 50 }, C]);
  flat("fibChannel", [A, { t: 60, p: 80 }, C]); // a base line with no run
  flat("fibChannel", [A, B, B]); // point 3 on the base line: no distance
  flat("fibTimeZones", [A, { t: 60, p: 80 }]);
  flat("fibFan", [A, { t: 360, p: 50 }]);
  flat("fibFan", [A, { t: 60, p: 80 }]);
  flat("priceRange", [A, same]);
  flat("priceRange", [A, { t: 60, p: 80 }]);
  flat("dateRange", [A, { t: 60, p: 80 }]);
  flat("dateAndPriceRange", [A, same]);
  const blind: Geometry = { ...g, place: () => null, x: () => null, y: () => null };
  for (const kind of ["fibRetracement", "fibExtension", "fibChannel", "fibTimeZones", "fibFan", "priceRange", "dateRange", "dateAndPriceRange"]) {
    const d = make(kind, [A, B, C]);
    assert.deepEqual(painted(d, blind).calls, [], kind);
    assert.equal(toolOf(kind)!.hit(blind, d, 10, 10), null, kind);
    assert.deepEqual(toolOf(kind)!.handles(blind, d), [], kind);
  }
  // Too few points (a shape half drawn) is no shape either.
  assert.deepEqual(painted(make("fibExtension", [A, B])).calls, []);
  assert.equal(baseStyle().color, chartPalette.muted);
});
