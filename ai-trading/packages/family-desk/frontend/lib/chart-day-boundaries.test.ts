import assert from "node:assert/strict";
import test from "node:test";
import { dayBoundaries } from "./chart-day-boundaries.ts";
import type { ChartBar } from "./chart-data.ts";

const bar = (t: string): ChartBar => ({ t, o: 1, h: 1, l: 1, c: 1 });
/** Bars every 5 minutes over [from, to) UTC. */
function run(from: string, to: string, stepMinutes = 5): ChartBar[] {
  const out: ChartBar[] = [];
  for (let at = Date.parse(from); at < Date.parse(to); at += stepMinutes * 60_000) out.push(bar(new Date(at).toISOString()));
  return out;
}
const times = (bars: ChartBar[], at: readonly number[]) => at.map((index) => bars[index]!.t);

test("an empty series and a single-day series have no boundary", () => {
  assert.deepEqual(dayBoundaries([]).at, []);
  assert.deepEqual(dayBoundaries(run("2026-12-14T09:00:00Z", "2026-12-14T20:00:00Z")).at, []);
});

test("EST: the boundary is the first bar of the New York day (04:00 ET), not the UTC date change at 19:00 ET", () => {
  // Mon Dec 14 04:00-20:00 ET is 09:00Z-01:00Z; the UTC date flips at 19:00 ET.
  const bars = [...run("2026-12-14T09:00:00Z", "2026-12-15T01:00:00Z"), ...run("2026-12-15T09:00:00Z", "2026-12-16T01:00:00Z")];
  assert.deepEqual(times(bars, dayBoundaries(bars).at), ["2026-12-15T09:00:00.000Z"]);
});

test("EDT: the same, with the New York day changing at 08:00Z", () => {
  const bars = [...run("2026-07-14T08:00:00Z", "2026-07-15T00:00:00Z"), ...run("2026-07-15T08:00:00Z", "2026-07-16T00:00:00Z")];
  assert.deepEqual(times(bars, dayBoundaries(bars).at), ["2026-07-15T08:00:00.000Z"]);
});

test("a weekend and a holiday are one boundary each: the first bar after the gap", () => {
  const bars = [...run("2026-12-18T14:00:00Z", "2026-12-18T15:00:00Z"), ...run("2026-12-21T14:00:00Z", "2026-12-21T15:00:00Z")];
  assert.deepEqual(times(bars, dayBoundaries(bars).at), ["2026-12-21T14:00:00.000Z"]);
});

test("the two DST Sundays: the day is still the New York calendar day", () => {
  // Spring forward Sun 2026-03-08 and fall back Sun 2026-11-01; bars late Saturday ET and early Monday ET around each.
  for (const [before, after] of [["2026-03-07T23:00:00Z", "2026-03-08T09:00:00Z"], ["2026-10-31T23:00:00Z", "2026-11-01T09:00:00Z"]] as const) {
    const bars = [bar(before), bar(after), bar(new Date(Date.parse(after) + 5 * 60_000).toISOString())];
    assert.deepEqual(dayBoundaries(bars).at, [1], before);
  }
  // The 25-hour fall-back Sunday is one New York day: 00:30 EDT, 23:30 EST (04:30Z on the 2nd) and no boundary until 00:30 EST Monday.
  const long = [bar("2026-11-01T04:30:00Z"), bar("2026-11-01T05:30:00Z"), bar("2026-11-02T04:30:00Z"), bar("2026-11-02T05:30:00Z")];
  assert.deepEqual(dayBoundaries(long).at, [3]);
});

test("a date-only series (daily bars) has no boundary", () => {
  assert.deepEqual(dayBoundaries([bar("2026-12-14"), bar("2026-12-15"), bar("2026-12-16")]).at, []);
});

test("a longer series extends the known answer and equals the answer from scratch", () => {
  const all = [...run("2026-12-14T14:00:00Z", "2026-12-14T15:00:00Z"), ...run("2026-12-15T14:00:00Z", "2026-12-15T15:00:00Z"), ...run("2026-12-16T14:00:00Z", "2026-12-16T15:00:00Z")];
  const first = dayBoundaries(all.slice(0, 20));
  const grown = dayBoundaries(all.slice(0, 40), first);
  assert.deepEqual(grown, dayBoundaries(all.slice(0, 40)));
  assert.deepEqual(dayBoundaries(all, grown), dayBoundaries(all));
  // Nothing new crossed a day: the same array comes back.
  const again = dayBoundaries(all.slice(0, 41), grown);
  assert.equal(again.at, grown.at);
});

test("a series that no longer starts or continues with the known one is worked out again", () => {
  const all = run("2026-12-14T14:00:00Z", "2026-12-16T22:00:00Z", 60);
  const known = dayBoundaries(all);
  const trimmed = all.slice(5);
  assert.deepEqual(dayBoundaries(trimmed, known), dayBoundaries(trimmed));
  assert.deepEqual(dayBoundaries(all.slice(0, 10), known), dayBoundaries(all.slice(0, 10)));
});
