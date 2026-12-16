import assert from "node:assert/strict";
import test from "node:test";
import { HIT_TOLERANCE } from "../../../../lib/drawings/geometry.ts";
import { baseStyle, type Anchor, type Drawing } from "../../../../lib/drawings/model.ts";
import type { Geometry } from "./types.ts";
import { GROUPS, TOOLS, toolOf } from "./registry.ts";

// A chart where a bar is 10 px wide (60 s a bar) and a price unit is 2 px upward from y = 200, in a 400 x 200 plot.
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
const make = (kind: string, points: Anchor[], extra: Partial<Drawing> = {}): Drawing => ({ id: kind, kind, points, style: toolOf(kind)!.defaultStyle, ...extra });
const hit = (d: Drawing, x: number, y: number) => toolOf(d.kind)!.hit(g, d, x, y);
// Anchor (60 s, 50) is at px (10, 100); (360 s, 80) is at (60, 40).
const A = { t: 60, p: 50 };
const B = { t: 360, p: 80 };

test("the registry lists the engine's six tools in flyout order, one per kind, and every kind finds its tool", () => {
  const engine = ["trend", "ray", "hline", "vline", "rect", "text"];
  assert.deepEqual(TOOLS.map((tool) => tool.kind).filter((kind) => engine.includes(kind)), engine);
  assert.equal(new Set(TOOLS.map((tool) => tool.kind)).size, TOOLS.length);
  assert.deepEqual(GROUPS.map((entry) => entry.group).filter((group) => ["lines", "shapes", "annotations"].includes(group)), ["lines", "shapes", "annotations"]);
  for (const tool of TOOLS) assert.equal(toolOf(tool.kind), tool);
  assert.equal(toolOf("freehand"), undefined);
  assert.equal(TOOLS.find((tool) => tool.kind === "text")!.editableText, true);
});

test("a trend line is hit near its segment, not past its ends, and its two grips move one point each", () => {
  const d = make("trend", [A, B]);
  assert.equal(hit(d, 35, 70)! <= 1, true, "on the segment");
  assert.equal(hit(d, 35, 90), null, "20 px off it");
  assert.equal(hit(d, 0, 110), null, "beyond the first end");
  const [first, second] = toolOf("trend")!.handles(g, d);
  assert.deepEqual([first!.x, first!.y, second!.x, second!.y], [10, 100, 60, 40]);
  const to = { t: 600, p: 5 };
  assert.deepEqual(first!.drag([A, B], to), [to, B]);
  assert.deepEqual(second!.drag([A, B], to), [A, to]);
});

test("extending a trend line makes its carried-on part hit, and a ray is carried on past its second point only", () => {
  const trend = make("trend", [A, B], { style: { ...baseStyle(), extendRight: true } });
  assert.equal(hit(trend, 200, -150)! <= 1, true, "far along the same slope");
  assert.equal(hit(make("trend", [A, B]), 200, -150), null);
  assert.equal(hit(make("trend", [A, B], { style: { ...baseStyle(), extendLeft: true } }), -40, 140)! <= 1, true);
  const ray = make("ray", [A, B]);
  assert.equal(hit(ray, 200, -150)! <= 1, true);
  assert.equal(hit(ray, -40, 140), null, "a ray starts at its first point");
  assert.equal(toolOf("ray")!.handles(g, ray).length, 2);
});

test("a horizontal line is hit across the whole width at its price, and its grip changes the price only", () => {
  const d = make("hline", [A]);
  assert.equal(hit(d, 5000, 103), 3);
  assert.equal(hit(d, -300, 100), 0);
  assert.equal(hit(d, 40, 100 + HIT_TOLERANCE + 1), null);
  const [grip] = toolOf("hline")!.handles(g, d);
  assert.deepEqual(grip!.drag([A], { t: 9999, p: 70 }), [{ t: 60, p: 70 }]);
  assert.equal(toolOf("hline")!.handles(g, make("hline", [{ t: 60000, p: 50 }]))[0]!.x, 400 - 14, "a time off screen keeps the grip in the plot");
});

test("a vertical line is hit across the whole height at its time, and its grip changes the time only", () => {
  const d = make("vline", [A]);
  assert.equal(hit(d, 12, 5000), 2);
  assert.equal(hit(d, 10 + HIT_TOLERANCE + 1, 100), null);
  const [grip] = toolOf("vline")!.handles(g, d);
  assert.deepEqual(grip!.drag([A], { t: 600, p: 1 }), [{ t: 600, p: 50 }]);
});

test("a rectangle is hit near its edge and inside, a hollow one near its edge only, and the eight grips each move their own sides", () => {
  const d = make("rect", [A, B]); // px box x 10..60, y 40..100
  assert.equal(hit(d, 35, 70), HIT_TOLERANCE, "inside a filled box is a weak hit: a line over it is nearer");
  assert.equal(hit(d, 10, 70), 0, "on the edge");
  assert.equal(hit(d, 70, 70), null, "10 px outside");
  assert.equal(hit(d, 66, 70), 6, "just outside");
  assert.equal(hit(d, 35, 140), null);
  const hollow = make("rect", [A, B], { style: { ...baseStyle(), fillOpacity: 0 } });
  assert.equal(hit(hollow, 35, 70), null, "the middle of a hollow box is not it");
  assert.equal(hit(hollow, 12, 70), 2);
  const grips = toolOf("rect")!.handles(g, d);
  assert.equal(grips.length, 8);
  const at = (x: number, y: number) => grips.find((grip) => grip.x === x && grip.y === y)!;
  const to = { t: 1200, p: 20 };
  assert.deepEqual(at(10, 40).drag([A, B], to), [{ t: 1200, p: 50 }, { t: 360, p: 20 }], "top left: the earlier time and the higher price");
  assert.deepEqual(at(35, 40).drag([A, B], to), [{ t: 60, p: 50 }, { t: 360, p: 20 }], "top edge: the higher price only");
  assert.deepEqual(at(60, 70).drag([A, B], to), [{ t: 60, p: 50 }, { t: 1200, p: 80 }], "right edge: the later time only");
  assert.deepEqual(at(60, 100).drag([A, B], to), [{ t: 60, p: 20 }, { t: 1200, p: 80 }], "bottom right");
});

test("text is hit inside its box and just around it, is hit nowhere with no text, and has one grip", () => {
  const d = make("text", [A], { text: "gap fill" }); // 8 characters at 14 px: 56 x 14 box from (10, 100)
  assert.equal(hit(d, 30, 105), 0);
  assert.equal(hit(d, 66 + 4, 105), 4);
  assert.equal(hit(d, 100, 105), null);
  assert.equal(hit(make("text", [A], { text: "" }), 30, 105), null);
  assert.equal(toolOf("text")!.handles(g, make("text", [A], { text: "" })).length, 0);
  const [grip] = toolOf("text")!.handles(g, d);
  assert.deepEqual([grip!.x, grip!.y], [10, 100]);
  assert.deepEqual(grip!.drag([A], B), [B]);
});

test("a tool whose points the chart cannot place is hit nowhere and shows no grips", () => {
  const blind: Geometry = { ...g, place: () => null, x: () => null, y: () => null };
  for (const tool of TOOLS) {
    const d = make(tool.kind, tool.points === 1 ? [A] : [A, B], { text: "x" });
    assert.equal(tool.hit(blind, d, 10, 10), null, tool.kind);
    assert.deepEqual(tool.handles(blind, d), [], tool.kind);
  }
});
