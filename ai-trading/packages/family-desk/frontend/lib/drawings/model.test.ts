import assert from "node:assert/strict";
import test from "node:test";
import { capPoints } from "./engine.ts";
import { MAX_DRAWINGS, MAX_POINTS, addDrawing, baseStyle, createDrawingsStore, drawingsKey, legacyKeyOf, readDrawings, removeDrawing, writeDrawings, type Drawing } from "./model.ts";

const memory = (initial?: string, key = "k") => {
  const items = new Map<string, string>(initial === undefined ? [] : [[key, initial]]);
  return { items, getItem: (name: string) => items.get(name) ?? null, setItem: (name: string, value: string) => void items.set(name, value) };
};
const line = (id: string): Drawing => ({ id, kind: "trend", points: [{ t: 100, p: 10 }, { t: 160, p: 12 }], style: baseStyle() });

test("a lane's drawings are keyed by the lane and the symbol, not by the interval", () => {
  assert.equal(drawingsKey(7, "tsla"), "desk.replayDrawings.v2.7.TSLA");
  assert.equal(legacyKeyOf(drawingsKey(7, "tsla")), "desk.replayDrawings.7.TSLA", "the version 1 build's key of the same lane");
  assert.notEqual(drawingsKey(7, "TSLA"), drawingsKey(8, "TSLA"));
  assert.notEqual(drawingsKey(7, "TSLA"), drawingsKey(7, "AAPL"));
});

test("write then read round-trips the drawings, their style, lock, hidden and text, and whether they are shown", () => {
  const store = memory();
  const state = {
    items: [
      line("a"),
      { id: "b", kind: "hline", points: [{ t: 60, p: 11 }], style: baseStyle({ width: 3, dash: "dashed" as const, color: "#FFB020" }), locked: true },
      { id: "c", kind: "rect", points: [{ t: 0, p: 9 }, { t: 120, p: 13 }], style: baseStyle({ fill: "#30D158", fillOpacity: 0.5 }), hidden: true },
      { id: "d", kind: "text", points: [{ t: 5, p: 5 }], style: baseStyle({ fontSize: 18 }), text: "gap fill" },
    ],
    shown: false,
  };
  assert.equal(writeDrawings(store, "k", state), true);
  assert.equal(JSON.parse(store.items.get("k")!).v, 2);
  assert.deepEqual(readDrawings(store, "k"), state);
});

test("a missing, empty, broken or throwing store reads as no drawings, never as an error", () => {
  const none = { items: [], shown: true };
  assert.deepEqual(readDrawings(null, "k"), none);
  assert.deepEqual(readDrawings(memory(), "k"), none);
  for (const bad of ["", "not json", "null", "42", "[]", "{}", JSON.stringify({ v: 3, items: [] }), JSON.stringify({ v: 1, items: [] }), JSON.stringify({ v: 2, items: "no" })]) {
    assert.deepEqual(readDrawings(memory(bad), "k"), none, bad);
  }
  const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
  assert.deepEqual(readDrawings(throwing, "k"), none);
  assert.equal(writeDrawings(throwing, "k", none), false, "a refused write says so");
});

test("one corrupt entry is dropped and the valid ones stay", () => {
  const good = line("ok");
  const bads = [
    { ...good, id: "" },
    { ...good, id: "k1", kind: "" },
    { ...good, id: "k2", points: [] },
    { ...good, id: "k3", points: [{ t: "now", p: 1 }] },
    { ...good, id: "k4", points: [{ t: 1, p: null }] },
    { ...good, id: "k5", style: { ...good.style, width: 9 } },
    { ...good, id: "k6", style: { ...good.style, dash: "wavy" } },
    { ...good, id: "k7", style: { ...good.style, fillOpacity: 2 } },
    { ...good, id: "k8", style: undefined },
    null,
    3,
  ];
  const stored = JSON.stringify({ v: 2, shown: "maybe", items: [good, ...bads] });
  assert.deepEqual(readDrawings(memory(stored), "k"), { items: [good], shown: true }, "a bad `shown` falls back to shown");
});

test("a version 1 store under the old key is migrated: corners become points and each kind keeps the look it had", () => {
  const a = { t: 100, p: 10 };
  const b = { t: 160, p: 12 };
  const stored = JSON.stringify({
    v: 1,
    shown: false,
    items: [
      { id: "t", kind: "trend", a, b },
      { id: "h", kind: "hline", a, b: a },
      { id: "r", kind: "rect", a, b },
      { id: "bad", kind: "circle", a, b },
      { id: "worse", kind: "trend", a: { t: "x", p: 1 }, b },
    ],
  });
  const store = memory(stored, "old");
  const { items, shown } = readDrawings(store, "new", "old");
  assert.equal(shown, false);
  assert.deepEqual(items, [
    { id: "t", kind: "trend", points: [a, b], style: baseStyle() },
    { id: "h", kind: "hline", points: [a], style: baseStyle() },
    { id: "r", kind: "rect", points: [a, b], style: baseStyle({ fillOpacity: 0.12 }) },
  ]);
  assert.equal(items.every((item) => item.style.color === baseStyle().color && item.style.width === 1), true, "the grey hairline of version 1");
  assert.deepEqual(readDrawings(store, "new"), { items: [], shown: true }, "without the old key nothing is read from it");
});

test("a version 2 store wins over the old key, and a write never touches the old key: a tab on the previous build cannot clobber version 2, nor this one it", () => {
  const old = JSON.stringify({ v: 1, items: [{ id: "o", kind: "trend", a: { t: 1, p: 1 }, b: { t: 2, p: 2 } }] });
  const store = memory(old, "old");
  const lane = createDrawingsStore(store, "new", "old");
  assert.deepEqual(lane.latest().items.map((item) => item.id), ["o"], "the first read migrates");
  lane.save({ items: [...lane.latest().items, line("n")], shown: true });
  assert.equal(store.items.get("old"), old, "the old key is as the old build left it");
  assert.equal(JSON.parse(store.items.get("new")!).v, 2);
  // The previous build keeps writing its own key; this build keeps reading its own.
  store.items.set("old", JSON.stringify({ v: 1, items: [] }));
  assert.deepEqual(lane.fresh().items.map((item) => item.id), ["o", "n"]);
  assert.deepEqual(readDrawings(store, "new", "old").items.map((item) => item.id), ["o", "n"]);
});

test("fields and kinds this build does not know are kept through a read and a write", () => {
  const future = { id: "f", kind: "fib-retracement", points: [{ t: 1, p: 1 }], style: { ...baseStyle(), glow: 3 }, levels: [0, 0.5, 1] };
  const store = memory(JSON.stringify({ v: 2, items: [future] }), "k");
  const read = readDrawings(store, "k");
  assert.deepEqual(read.items, [future]);
  writeDrawings(store, "k", read);
  assert.deepEqual(JSON.parse(store.items.get("k")!).items, [future]);
});

test("a refused write keeps this tab's copy as the truth, so the next edit does not lose the drawing that is on screen, and a later write saves it", () => {
  const backing = memory();
  let full = true;
  const storage = { getItem: backing.getItem, setItem: (key: string, value: string) => { if (full) throw new Error("quota"); backing.setItem(key, value); } };
  const lane = createDrawingsStore(storage, "k");
  lane.save({ items: [line("d1")], shown: true });
  assert.equal(lane.dirty(), true);
  backing.items.set("k", JSON.stringify({ v: 2, items: [] })); // a stale read is all the store holds
  assert.deepEqual(lane.fresh().items.map((item) => item.id), ["d1"], "the next edit builds on the tab's copy");
  assert.deepEqual(lane.adopt().items.map((item) => item.id), ["d1"], "another tab's write does not replace it either");
  lane.save({ items: [...lane.fresh().items, line("d2")], shown: true });
  assert.equal(lane.dirty(), true);
  full = false;
  lane.save({ items: [...lane.fresh().items, line("d3")], shown: true });
  assert.equal(lane.dirty(), false);
  assert.deepEqual(readDrawings(backing, "k").items.map((item) => item.id), ["d1", "d2", "d3"], "all three are saved once a write goes through");
  assert.deepEqual(lane.fresh().items.map((item) => item.id), ["d1", "d2", "d3"]);
});

test("a path drawing holds at most 400 points: a long stroke is thinned before it is kept, so it survives a reload", () => {
  assert.equal(MAX_POINTS, 400);
  const stroke = Array.from({ length: 1000 }, (_, index) => ({ t: index * 60, p: 100 + Math.sin(index / 20) }));
  const thinned = capPoints(stroke);
  assert.equal(thinned.length, MAX_POINTS);
  assert.deepEqual([thinned[0], thinned.at(-1)], [stroke[0], stroke[999]], "the ends stay");
  assert.deepEqual(capPoints(stroke.slice(0, 50)), stroke.slice(0, 50), "a short stroke is untouched");
  const store = memory();
  writeDrawings(store, "k", { items: [{ id: "p", kind: "freehand", points: thinned, style: baseStyle() }], shown: true });
  assert.equal(readDrawings(store, "k").items[0]!.points.length, MAX_POINTS, "the round trip keeps all of it");
  const over = JSON.stringify({ v: 2, items: [{ id: "x", kind: "freehand", points: [...thinned, { t: 1, p: 1 }], style: baseStyle() }, line("ok")] });
  assert.deepEqual(readDrawings(memory(over, "k"), "k").items.map((item) => item.id), ["ok"], "the schema takes exactly 400");
});

test("the list is capped at 300: the oldest drawing goes first", () => {
  let items: Drawing[] = [];
  for (let n = 0; n < MAX_DRAWINGS + 5; n += 1) items = addDrawing(items, line(`d${n}`));
  assert.equal(MAX_DRAWINGS, 300);
  assert.equal(items.length, MAX_DRAWINGS);
  assert.equal(items[0]!.id, "d5");
  assert.deepEqual(removeDrawing(items, "d5").map((item) => item.id).slice(0, 2), ["d6", "d7"]);
  assert.equal(readDrawings(memory(JSON.stringify({ v: 2, items: [...items, line("extra")] })), "k").items.length, MAX_DRAWINGS);
});
