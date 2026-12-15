import assert from "node:assert/strict";
import test from "node:test";
import { HANDLE_RADIUS, MAGNET_RADIUS, barPosition, handleAt, moveBy, pickTop, snapToBar } from "./engine.ts";
import { HISTORY_DEPTH, carry, emptyHistory, record, redo, undo, type Change } from "./history.ts";
import { baseStyle, type Anchor, type Drawing } from "./model.ts";
import type { Geometry, HandleSpec } from "./tool.ts";

const drawing = (id: string, hidden?: boolean): Drawing => ({ id, kind: "trend", points: [{ t: 0, p: 0 }], style: baseStyle(), hidden });

// A chart where a bar is 10 px wide, time 60 s per bar, and a price is 2 px per unit upward from y = 200.
const grid: Geometry = {
  plot: { width: 400, height: 200 },
  barStep: 10,
  x: (t) => (t / 60) * 10,
  y: (p) => 200 - p * 2,
  time: (x) => Math.round(x / 10) * 60,
  price: (y) => (200 - y) / 2,
  place: (points) => points.map((point) => ({ x: (point.t / 60) * 10, y: 200 - point.p * 2 })),
  measure: (text, size) => ({ width: text.length * size * 0.6, height: size * 1.2 }),
  formatPrice: String,
};

test("a press picks the nearest drawing, the newest of those equally near, and never a hidden one", () => {
  const items = [drawing("under"), drawing("over"), drawing("far"), drawing("gone", true)];
  const distance = (d: Drawing) => ({ under: 3, over: 3, far: 7, gone: 0 })[d.id] ?? null;
  assert.equal(pickTop(items, distance)?.id, "over");
  assert.equal(pickTop(items, (d) => (d.id === "far" ? 7 : null))?.id, "far");
  assert.equal(pickTop(items, () => null), null);
  assert.equal(pickTop([], () => 0), null);
  assert.equal(pickTop(items, (d) => (d.id === "under" ? 1 : 4))?.id, "under", "a nearer one beneath beats a farther one on top");
});

test("a press takes the nearest grip within its radius, and none beyond it", () => {
  const grip = (x: number, y: number): HandleSpec => ({ x, y, drag: (points) => [...points] });
  const handles = [grip(10, 10), grip(16, 10), grip(100, 100)];
  assert.equal(handleAt(handles, { x: 15, y: 10 }), handles[1]);
  assert.equal(handleAt(handles, { x: 10 - HANDLE_RADIUS, y: 10 }), handles[0]);
  assert.equal(handleAt(handles, { x: 60, y: 60 }), null);
  assert.equal(handleAt([], { x: 0, y: 0 }), null);
});

test("moving by pixels carries each anchor by that many px: whole bars sideways, any price up and down", () => {
  const points: Anchor[] = [{ t: 60, p: 10 }, { t: 180, p: 20 }];
  assert.deepEqual(moveBy(grid, points, 20, -10), [{ t: 180, p: 15 }, { t: 300, p: 25 }]);
  assert.deepEqual(moveBy(grid, points, 0, 0), points, "no move, no change");
  assert.deepEqual(moveBy({ ...grid, place: () => null }, points, 5, 5), null, "a point the chart cannot place stops the move");
  assert.deepEqual(moveBy({ ...grid, time: () => null }, points, 5, 5), null);
});

test("the magnet pulls to the bar's open, high, low or close within 12 px, and to nothing farther", () => {
  const bar = { x: 100, t: 6000, levels: [{ p: 10, y: 80 }, { p: 12, y: 60 }, { p: 9, y: 100 }, { p: 11, y: 70 }] };
  assert.equal(MAGNET_RADIUS, 12);
  assert.deepEqual(snapToBar({ x: 104, y: 64 }, bar), { t: 6000, p: 12 }, "the high");
  assert.deepEqual(snapToBar({ x: 95, y: 98 }, bar), { t: 6000, p: 9 }, "the low");
  assert.deepEqual(snapToBar({ x: 100, y: 73 }, bar), { t: 6000, p: 11 }, "the nearer of two");
  assert.equal(snapToBar({ x: 130, y: 60 }, bar), null, "too far along");
  assert.equal(snapToBar({ x: 100, y: 120 }, bar), null, "too far up or down");
  assert.equal(snapToBar({ x: 100, y: 60 }, { ...bar, levels: [] }), null);
});

test("undo and redo walk the history, a new edit ends the redo line, and 50 steps are kept", () => {
  const edit = (name: string): Change => ({ before: [drawing(`${name}0`)], after: [drawing(`${name}1`)] });
  let history = emptyHistory();
  assert.equal(undo(history), null);
  assert.equal(redo(history), null);
  history = record(record(history, edit("a")), edit("b"));
  const back = undo(history)!;
  assert.equal(back.change.after[0]!.id, "b1");
  const back2 = undo(back.history)!;
  assert.equal(back2.change.after[0]!.id, "a1");
  assert.equal(undo(back2.history), null);
  const forward = redo(back2.history)!;
  assert.equal(forward.change.after[0]!.id, "a1");
  assert.equal(redo(forward.history)!.change.after[0]!.id, "b1");
  assert.deepEqual(record(back.history, edit("c")).future, [], "a new edit drops what could be redone");
  let long = emptyHistory();
  for (let n = 0; n < HISTORY_DEPTH + 10; n += 1) long = record(long, edit(`n${n}`));
  assert.equal(long.past.length, HISTORY_DEPTH);
  assert.equal(long.past[0]!.before[0]!.id, "n100", "the oldest goes first");
});

test("undo takes back this tab's own edit only: a drawing another tab added stays, and redo puts the edit back", () => {
  const x = drawing("x");
  const y = drawing("y"); // added by another tab after x
  const moved = { ...x, points: [{ t: 9, p: 9 }] };
  // This tab drew x, then moved it; the other tab drew y; the store now holds x (moved) and y.
  const draw: Change = { before: [], after: [x] };
  const move: Change = { before: [x], after: [moved] };
  const store = [moved, y];
  const afterUndoMove = carry(store, move.after, move.before);
  assert.deepEqual(afterUndoMove, [x, y], "the move is taken back, y stays");
  const afterUndoDraw = carry(afterUndoMove, draw.after, draw.before);
  assert.deepEqual(afterUndoDraw, [y], "x goes, y stays");
  assert.deepEqual(carry(afterUndoDraw, draw.before, draw.after), [x, y], "redo puts x back where it was");
  // Deleting and clearing: the drawings come back, in place, beside what another tab added.
  const clear: Change = { before: [x, drawing("z")], after: [] };
  assert.deepEqual(carry([y], clear.after, clear.before).map((d) => d.id), ["x", "z", "y"]);
  assert.deepEqual(carry([x, drawing("z"), y], clear.before, clear.after).map((d) => d.id), ["y"], "redo of the clear takes only its own drawings");
  assert.deepEqual(carry([y], [], []), [y], "nothing changed, nothing touched");
});

test("the style bar sits above the drawing, flips below it with no room, and never leaves the plot", () => {
  const plot = { width: 400, height: 200 };
  const size = { width: 100, height: 30 };
  assert.deepEqual(barPosition(plot, size, [{ x: 100, y: 100 }, { x: 200, y: 120 }]), { x: 100, y: 58 }, "centred, 12 px above");
  assert.deepEqual(barPosition(plot, size, [{ x: 100, y: 20 }, { x: 200, y: 60 }]), { x: 100, y: 72 }, "no room above: below the lower end");
  assert.deepEqual(barPosition(plot, size, [{ x: 0, y: 100 }, { x: 10, y: 100 }]), { x: 4, y: 58 }, "kept off the left edge");
  assert.deepEqual(barPosition(plot, size, [{ x: 390, y: 100 }, { x: 400, y: 100 }]), { x: 296, y: 58 }, "and off the right");
  assert.deepEqual(barPosition(plot, size, [{ x: 100, y: 500 }, { x: 200, y: 600 }]), { x: 100, y: 166 }, "a drawing wholly below the plot: pinned to its bottom edge");
  assert.deepEqual(barPosition(plot, size, [{ x: 100, y: -300 }, { x: 200, y: -200 }]), { x: 100, y: 4 }, "wholly above: pinned to its top edge");
  assert.deepEqual(barPosition({ width: 50, height: 20 }, size, [{ x: 10, y: 10 }]), { x: 4, y: 4 }, "a plot smaller than the bar");
});
