import assert from "node:assert/strict";
import test from "node:test";
import { MAX_DRAWINGS, addDrawing, baseStyle, drawingsKey, readDrawings, removeDrawing, writeDrawings, type Drawing } from "./model.ts";

const memory = (initial?: string, key = "k") => {
  const items = new Map<string, string>(initial === undefined ? [] : [[key, initial]]);
  return { items, getItem: (name: string) => items.get(name) ?? null, setItem: (name: string, value: string) => void items.set(name, value) };
};
const line = (id: string): Drawing => ({ id, kind: "trend", points: [{ t: 100, p: 10 }, { t: 160, p: 12 }], style: baseStyle() });

test("a lane's drawings are keyed by the lane and the symbol, not by the interval", () => {
  assert.equal(drawingsKey(7, "tsla"), "desk.replayDrawings.7.TSLA");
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
  writeDrawings(store, "k", state);
  assert.equal(JSON.parse(store.items.get("k")!).v, 2);
  assert.deepEqual(readDrawings(store, "k"), state);
});

test("a missing, empty, broken or throwing store reads as no drawings, never as an error", () => {
  const none = { items: [], shown: true };
  assert.deepEqual(readDrawings(null, "k"), none);
  assert.deepEqual(readDrawings(memory(), "k"), none);
  for (const bad of ["", "not json", "null", "42", "[]", "{}", JSON.stringify({ v: 3, items: [] }), JSON.stringify({ v: 2, items: "no" })]) {
    assert.deepEqual(readDrawings(memory(bad), "k"), none, bad);
  }
  const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
  assert.deepEqual(readDrawings(throwing, "k"), none);
  assert.doesNotThrow(() => writeDrawings(throwing, "k", none));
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

test("a version 1 store is migrated: corners become points and each kind keeps the look it had", () => {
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
  const { items, shown } = readDrawings(memory(stored), "k");
  assert.equal(shown, false);
  assert.deepEqual(items, [
    { id: "t", kind: "trend", points: [a, b], style: baseStyle() },
    { id: "h", kind: "hline", points: [a], style: baseStyle() },
    { id: "r", kind: "rect", points: [a, b], style: baseStyle({ fillOpacity: 0.12 }) },
  ]);
  assert.equal(items.every((item) => item.style.color === baseStyle().color && item.style.width === 1), true, "the grey hairline of version 1");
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
