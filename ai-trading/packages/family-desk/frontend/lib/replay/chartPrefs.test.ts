import assert from "node:assert/strict";
import test from "node:test";
import { CHART_PREFS_KEY, CHART_TYPES, MAX_PANES, PANE_IDS, canShowPane, defaultChartPrefs, readChartPrefs, replayIndicators, setChartType, shownPanes, togglePref, visibleOverlays, writeChartPrefs } from "./chartPrefs.ts";

const memory = (initial?: string) => {
  const items = new Map<string, string>(initial === undefined ? [] : [[CHART_PREFS_KEY, initial]]);
  return { items, getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) };
};

test("the defaults are today's chart: candles, VWAP, EMA 9 and 21, volume and every level on; every other indicator off", () => {
  assert.deepEqual(defaultChartPrefs(), {
    v: 2,
    type: "candles",
    on: {
      vwap: true, ema9: true, ema21: true, sma50: false, sma200: false, boll: false, volume: true,
      rsi: false, macd: false, stoch: false, atr: false,
      prior_close: true, session: true, opening_range: true,
    },
  });
  assert.deepEqual(CHART_TYPES, ["candles", "hollow", "bars", "line", "area"]);
});

test("a missing, empty, broken or throwing store reads as the defaults", () => {
  assert.deepEqual(readChartPrefs(null), defaultChartPrefs());
  assert.deepEqual(readChartPrefs(memory()), defaultChartPrefs());
  for (const bad of ["", "not json", "null", "42", "[]", "\"candles\"", "{}"]) assert.deepEqual(readChartPrefs(memory(bad)), defaultChartPrefs(), bad);
  const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
  assert.deepEqual(readChartPrefs(throwing), defaultChartPrefs());
});

test("every field falls back on its own, so a stale or hand-edited value never breaks the chart", () => {
  const stored = JSON.stringify({ v: 2, type: "zigzag", on: { vwap: false, ema9: "yes", ema21: 0, session: false, rsi: "on", macd: true } });
  assert.deepEqual(readChartPrefs(memory(stored)), {
    ...defaultChartPrefs(),
    on: { ...defaultChartPrefs().on, vwap: false, session: false, macd: true },
  }, "a toggle that is missing or malformed gets its own default, not the opposite");
  assert.equal(readChartPrefs(memory(JSON.stringify({ v: 2, type: "line" }))).type, "line");
  assert.deepEqual(readChartPrefs(memory(JSON.stringify({ v: 2, type: "area", on: "off" }))).on, defaultChartPrefs().on);
});

test("a store from an older version is dropped, not migrated", () => {
  const old = JSON.stringify({ v: 1, type: "line", on: { vwap: false, ema9: true, ema21: true, volume: true, prior_close: true, session: true, opening_range: true } });
  assert.deepEqual(readChartPrefs(memory(old)), defaultChartPrefs());
  assert.deepEqual(readChartPrefs(memory(JSON.stringify({ type: "line" }))), defaultChartPrefs(), "no version at all");
});

test("write then read round-trips, under desk.replayChart in the documented shape", () => {
  const store = memory();
  const prefs = togglePref(togglePref(setChartType(defaultChartPrefs(), "hollow"), "ema21"), "boll");
  writeChartPrefs(store, prefs);
  assert.deepEqual(JSON.parse(store.items.get("desk.replayChart")!), { ...defaultChartPrefs(), type: "hollow", on: { ...defaultChartPrefs().on, ema21: false, boll: true } });
  assert.deepEqual(readChartPrefs(store), prefs);
});

test("a full quota or private mode keeps the setting in memory instead of throwing", () => {
  const full = { getItem: () => null, setItem: () => { throw new DOMException("quota", "QuotaExceededError"); } };
  assert.doesNotThrow(() => writeChartPrefs(full, defaultChartPrefs()));
  assert.doesNotThrow(() => writeChartPrefs(null, defaultChartPrefs()));
});

test("togglePref and setChartType return a new object and touch one thing", () => {
  const start = defaultChartPrefs();
  const next = togglePref(start, "vwap");
  assert.equal(next.on.vwap, false);
  assert.equal(start.on.vwap, true, "the old object is untouched");
  assert.deepEqual({ ...next.on, vwap: true }, start.on);
  assert.equal(togglePref(next, "vwap").on.vwap, true);
  assert.equal(setChartType(start, "bars").type, "bars");
  assert.equal(start.type, "candles");
});

test("visibleOverlays drops only the overlays she turned off", () => {
  const lines = [{ id: "vwap" }, { id: "ema9" }, { id: "ema21" }];
  assert.deepEqual(visibleOverlays(lines, defaultChartPrefs()).map((line) => line.id), ["vwap", "ema9", "ema21"]);
  assert.deepEqual(visibleOverlays(lines, togglePref(defaultChartPrefs(), "ema21")).map((line) => line.id), ["vwap", "ema9"]);
  assert.deepEqual(visibleOverlays([...lines, { id: "boll-upper" }], togglePref(defaultChartPrefs(), "vwap")).map((line) => line.id), ["ema9", "ema21", "boll-upper"], "an id the settings do not know stays");
  assert.deepEqual(visibleOverlays([{ id: "sma50" }], defaultChartPrefs()), [], "SMA 50 is off until she turns it on");
  assert.deepEqual(visibleOverlays([{ id: "sma50" }], togglePref(defaultChartPrefs(), "sma50")).map((line) => line.id), ["sma50"]);
});

test("every overlay and pane toggles on and off and is saved", () => {
  for (const id of ["vwap", "ema9", "ema21", "sma50", "sma200", "boll", "volume", ...PANE_IDS] as const) {
    const flipped = togglePref(defaultChartPrefs(), id);
    assert.equal(flipped.on[id], !defaultChartPrefs().on[id], id);
    assert.equal(togglePref(flipped, id).on[id], defaultChartPrefs().on[id], `${id} back`);
    const store = memory();
    writeChartPrefs(store, flipped);
    assert.equal(readChartPrefs(store).on[id], flipped.on[id], `${id} survives a reload`);
  }
});

test("at most three panes show: a fourth cannot be turned on, one that is on can always be turned off", () => {
  const three = (["rsi", "macd", "stoch"] as const).reduce((prefs, id) => togglePref(prefs, id), defaultChartPrefs());
  assert.deepEqual(shownPanes(three), ["rsi", "macd", "stoch"]);
  assert.equal(canShowPane(three), false);
  assert.equal(togglePref(three, "atr"), three, "the toggle changes nothing");
  assert.equal(togglePref(three, "macd").on.macd, false);
  assert.equal(canShowPane(togglePref(three, "macd")), true);
  assert.equal(MAX_PANES, 3);
  const edited = { ...defaultChartPrefs(), on: { ...defaultChartPrefs().on, rsi: true, macd: true, stoch: true, atr: true } };
  assert.deepEqual(shownPanes(edited), ["rsi", "macd", "stoch"], "a store edited by hand shows three, in pane order");
});

test("the replay computes the core lines always and the others only while they are on", () => {
  assert.deepEqual([...replayIndicators(defaultChartPrefs())].sort(), ["ema21", "ema9", "volume", "vwap"].sort());
  const all = ["sma50", "sma200", "boll", "rsi", "macd", "stoch"].reduce((prefs, id) => togglePref(prefs, id as never), defaultChartPrefs());
  assert.deepEqual([...replayIndicators(all)].sort(), ["boll", "ema21", "ema9", "macd", "rsi", "sma200", "sma50", "stoch", "volume", "vwap"].sort());
  assert.ok(replayIndicators(togglePref(defaultChartPrefs(), "vwap")).has("vwap"), "hiding VWAP keeps it computed: the header reads it");
});
