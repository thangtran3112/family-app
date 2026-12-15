import assert from "node:assert/strict";
import test from "node:test";
import { baseStyle, type Drawing } from "../../../../lib/drawings/model.ts";
import { createToolGuard } from "./guard.ts";
import type { DrawingToolDef, Geometry, HandleSpec, PaintGeometry } from "./types.ts";

const g = { plot: { width: 100, height: 100 } } as Geometry;
const calls: string[] = [];
const ctx = { save: () => calls.push("save"), restore: () => calls.push("restore") };
const pg = { ...g, ctx } as unknown as PaintGeometry;
const bad = (id = "bad"): Drawing => ({ id, kind: "boom", points: [{ t: 1, p: 1 }], style: baseStyle() });
const boom = () => {
  throw new Error("tool bug");
};
const tool = (over: Partial<DrawingToolDef>): DrawingToolDef => ({ kind: "boom", label: "Boom", group: "lines", icon: [], points: 1, defaultStyle: baseStyle(), paint: () => undefined, hit: () => 0, handles: () => [], ...over });
const reports: string[] = [];
const guard = () => createToolGuard((drawing, where) => reports.push(`${drawing.id}:${where}`));

test("a tool that throws in paint is skipped, the context is restored, and it is reported once per drawing", () => {
  const safe = guard();
  reports.length = 0;
  calls.length = 0;
  assert.equal(safe.paint(tool({ paint: boom }), pg, bad()), false);
  assert.deepEqual(calls, ["save", "restore"], "the state the next drawing paints in is the one it should get");
  assert.equal(safe.paint(tool({ paint: boom }), pg, bad()), false);
  assert.equal(safe.paint(tool({ paint: boom }), pg, bad("other")), false);
  assert.deepEqual(reports, ["bad:paint", "other:paint"], "logged once per drawing id, however many frames");
  assert.equal(safe.paint(tool({}), pg, bad("fine")), true);
});

test("a tool that throws or answers with NaN in hit is no hit, so a press goes on to the next drawing", () => {
  const safe = guard();
  reports.length = 0;
  assert.equal(safe.hit(tool({ hit: boom }), g, bad(), 1, 1), null);
  assert.equal(safe.hit(tool({ hit: () => Number.NaN }), g, bad("nan"), 1, 1), null);
  assert.equal(safe.hit(tool({ hit: () => Infinity }), g, bad("inf"), 1, 1), null);
  assert.equal(safe.hit(tool({ hit: () => null }), g, bad("none"), 1, 1), null);
  assert.equal(safe.hit(tool({ hit: () => 3 }), g, bad("ok"), 1, 1), 3);
  assert.deepEqual(reports, ["bad:hit"], "only a throw is reported");
});

test("a tool that throws in handles has no grips, and a grip at NaN is left out", () => {
  const safe = guard();
  reports.length = 0;
  assert.deepEqual(safe.handles(tool({ handles: boom }), g, bad()), []);
  const good: HandleSpec = { x: 1, y: 2, drag: (points) => [...points] };
  const lost: HandleSpec = { x: Number.NaN, y: 2, drag: (points) => [...points] };
  assert.deepEqual(safe.handles(tool({ handles: () => [lost, good] }), g, bad("n")), [good]);
  assert.deepEqual(reports, ["bad:handles"]);
});

test("a grip whose drag throws, or makes no points or a point that is not a number, leaves the drawing as it is", () => {
  const safe = guard();
  reports.length = 0;
  const grip = (drag: HandleSpec["drag"]): HandleSpec => ({ x: 0, y: 0, drag });
  const points = [{ t: 1, p: 1 }];
  assert.equal(safe.drag(grip(boom), bad(), points, { t: 2, p: 2 }), null);
  assert.equal(safe.drag(grip(() => []), bad("empty"), points, { t: 2, p: 2 }), null);
  assert.equal(safe.drag(grip(() => [{ t: Number.NaN, p: 1 }]), bad("nan"), points, { t: 2, p: 2 }), null);
  assert.deepEqual(safe.drag(grip((_, to) => [to]), bad("ok"), points, { t: 2, p: 2 }), [{ t: 2, p: 2 }]);
  assert.deepEqual(reports, ["bad:drag"]);
});
