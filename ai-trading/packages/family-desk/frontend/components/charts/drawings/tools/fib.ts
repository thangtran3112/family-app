import { chartPalette } from "../../../../lib/desk/chartPalette.ts";
import { distanceToSegment, extendSegment, within } from "../../../../lib/drawings/geometry.ts";
import { baseStyle, type Drawing } from "../../../../lib/drawings/model.ts";
import type { Px } from "../../../../lib/drawings/tool.ts";
import { colorOf, drawLabel, formatRatio, labelBeside, labelSize, pointHandles, shade } from "./kit.ts";
import type { DrawingToolDef, Geometry, PaintGeometry } from "./types.ts";

// The five Fibonacci tools. Each level has its own colour while a drawing keeps the default colour; once she picks one, every level takes it (`colorOf`).
// Every geometry function returns null for a drawing that has no size (equal prices, equal times): nothing is painted and nothing is hit.

export type FibLevel = { ratio: number; color: string };
const level = (ratio: number, color: string): FibLevel => ({ ratio, color });

/** The levels of each tool, in one place: a later settings editor changes these lists and nothing else. */
export const RETRACEMENT_LEVELS: readonly FibLevel[] = [
  level(0, chartPalette.muted),
  level(0.236, chartPalette.down),
  level(0.382, chartPalette.amber),
  level(0.5, chartPalette.up),
  level(0.618, chartPalette.price),
  level(0.786, chartPalette.ai),
  level(1, chartPalette.muted),
];
export const EXTENSION_LEVELS: readonly FibLevel[] = [
  level(0, chartPalette.muted),
  level(0.618, chartPalette.price),
  level(1, chartPalette.up),
  level(1.618, chartPalette.amber),
  level(2.618, chartPalette.down),
];
export const CHANNEL_LEVELS: readonly FibLevel[] = RETRACEMENT_LEVELS;
export const FAN_LEVELS: readonly FibLevel[] = [
  level(1 / 3, chartPalette.down),
  level(0.382, chartPalette.amber),
  level(0.5, chartPalette.up),
  level(0.618, chartPalette.price),
  level(2 / 3, chartPalette.ai),
  level(1, chartPalette.muted),
];
/** The bar multiples of the time zones. */
export const ZONE_NUMBERS: readonly number[] = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89];

const BAND_OPACITY = 0.1;
const TREND_DASH = [6, 4];
/** Far past any plot: an extended line is cut by the canvas, not by this. */
const REACH = 100_000;

const bandColor = (d: Drawing, from: FibLevel): string => d.style.fill ?? colorOf(d, from.color);

// ---- Horizontal levels: retracement and extension -------------------------------------------------------------------------------------------------------

type Row = { y: number; price: number; level: FibLevel };
/** Level lines run from `left` to `right` (px); `trend` is the dashed path through the drawing's own points. */
type Ladder = { rows: Row[]; left: number; right: number; trend: Px[] };

function rowsOf(g: Geometry, levels: readonly FibLevel[], priceAt: (ratio: number) => number): Row[] {
  const rows: Row[] = [];
  for (const entry of levels) {
    const price = priceAt(entry.ratio);
    const y = g.y(price);
    if (y !== null) rows.push({ y, price, level: entry });
  }
  return rows;
}

/** The x range of a level line between two x positions, carried to the plot's edge on the side(s) the style extends. */
function span(g: Geometry, d: Drawing, a: number, b: number): { left: number; right: number } {
  const left = Math.min(a, b);
  const right = Math.max(a, b);
  return { left: d.style.extendLeft ? Math.min(0, left) : left, right: d.style.extendRight ? Math.max(g.plot.width, right) : right };
}

/** 0 is at the second point and 1 at the first, as on a chart book: the retracement of the move from 1 to 2. */
function retracement(g: Geometry, d: Drawing): Ladder | null {
  const placed = g.place(d.points);
  const [p1, p2] = d.points;
  if (!placed || placed.length < 2 || !p1 || !p2 || p1.p === p2.p) return null;
  const [a, b] = placed as [Px, Px];
  return { rows: rowsOf(g, RETRACEMENT_LEVELS, (ratio) => p2.p + (p1.p - p2.p) * ratio), ...span(g, d, a.x, b.x), trend: [a, b] };
}

/** The move from point 1 to point 2, projected from point 3. */
function extension(g: Geometry, d: Drawing): Ladder | null {
  const placed = g.place(d.points);
  const [p1, p2, p3] = d.points;
  if (!placed || placed.length < 3 || !p1 || !p2 || !p3 || p1.p === p2.p) return null;
  const [a, b, c] = placed as [Px, Px, Px];
  return { rows: rowsOf(g, EXTENSION_LEVELS, (ratio) => p3.p + (p2.p - p1.p) * ratio), ...span(g, d, b.x, c.x), trend: [a, b, c] };
}

function paintLadder(g: PaintGeometry, d: Drawing, { rows, left, right, trend }: Ladder): void {
  const { ctx } = g;
  const opacity = d.style.fillOpacity ?? BAND_OPACITY;
  if (opacity > 0) {
    for (let i = 0; i + 1 < rows.length; i += 1) {
      const from = rows[i]!;
      const to = rows[i + 1]!;
      shade(ctx, bandColor(d, from.level), opacity);
      ctx.fillRect(left, Math.min(from.y, to.y), right - left, Math.abs(to.y - from.y));
    }
  }
  g.stroke(d.style);
  for (const row of rows) {
    ctx.strokeStyle = colorOf(d, row.level.color);
    ctx.beginPath();
    ctx.moveTo(left, row.y);
    ctx.lineTo(right, row.y);
    ctx.stroke();
  }
  g.stroke(d.style);
  ctx.setLineDash(TREND_DASH);
  ctx.beginPath();
  trend.forEach((at, i) => (i === 0 ? ctx.moveTo(at.x, at.y) : ctx.lineTo(at.x, at.y)));
  ctx.stroke();
  // A label is kept off the one above it: a box too short for them shows fewer, and a line too short for the text, none.
  const size = labelSize(d);
  let last: number | null = null;
  for (const row of rows) {
    if (last !== null && Math.abs(row.y - last) < size) continue;
    const text = `${formatRatio(row.level.ratio)} (${g.formatPrice(row.price)})`;
    if (labelBeside(g, text, left, row.y, right, row.y, colorOf(d, row.level.color), size)) last = row.y;
  }
}

function hitLadder(ladder: Ladder | null, x: number, y: number): number | null {
  if (!ladder) return null;
  const { rows, left, right, trend } = ladder;
  const across = Math.max(left - x, 0, x - right);
  let best = Infinity;
  for (const row of rows) best = Math.min(best, Math.hypot(across, y - row.y));
  for (let i = 0; i + 1 < trend.length; i += 1) best = Math.min(best, distanceToSegment({ x, y }, trend[i]!, trend[i + 1]!));
  return within(best);
}

function ladderTool(meta: { kind: string; label: string; order: number; icon: readonly string[]; points: 2 | 3 }, build: (g: Geometry, d: Drawing) => Ladder | null): DrawingToolDef {
  return {
    ...meta,
    group: "fib",
    defaultStyle: baseStyle({ fillOpacity: BAND_OPACITY }),
    fills: true,
    extends: true,
    paint(g, d) {
      const ladder = build(g, d);
      if (ladder) paintLadder(g, d, ladder);
    },
    hit: (g, d, x, y) => hitLadder(build(g, d), x, y),
    handles: (g, d) => pointHandles(g, d, meta.points),
  };
}

export const fibRetracement = ladderTool(
  { kind: "fibRetracement", label: "Fib retracement", order: 0, icon: ["M3 5h18", "M3 9.5h18", "M3 14h18", "M3 19h18", "M6 19L18 5"], points: 2 },
  retracement,
);
export const fibExtension = ladderTool(
  { kind: "fibExtension", label: "Trend-based fib extension", order: 1, icon: ["M3 6h18", "M3 12h18", "M3 18h18", "M4 20l5-8", "M9 12l5 6"], points: 3 },
  extension,
);

// ---- Channel ----------------------------------------------------------------------------------------------------------------------------------------

type ChannelLine = { from: Px; to: Px; start: Px; end: Px; level: FibLevel };

/** Parallels of the base line (point 1 to 2): level 0 is the base, level 1 passes through point 3, the rest at that distance times the ratio (measured up and down the chart). */
function channel(g: Geometry, d: Drawing): ChannelLine[] | null {
  const placed = g.place(d.points);
  if (!placed || placed.length < 3) return null;
  const [a, b, c] = placed as [Px, Px, Px];
  const run = b.x - a.x;
  if (run === 0) return null;
  const offset = c.y - (a.y + ((b.y - a.y) * (c.x - a.x)) / run);
  if (Math.abs(offset) < 0.5) return null;
  return CHANNEL_LEVELS.map((entry) => {
    const start = { x: a.x, y: a.y + offset * entry.ratio };
    const end = { x: b.x, y: b.y + offset * entry.ratio };
    return { ...extendSegment(start, end, d.style.extendLeft === true, d.style.extendRight === true, REACH), start, end, level: entry };
  });
}

export const fibChannel: DrawingToolDef = {
  kind: "fibChannel",
  label: "Fib channel",
  group: "fib",
  order: 2,
  icon: ["M3 20L21 12", "M3 15L21 7", "M3 10L21 2"],
  points: 3,
  defaultStyle: baseStyle({ fillOpacity: BAND_OPACITY }),
  fills: true,
  extends: true,
  paint(g, d) {
    const lines = channel(g, d);
    if (!lines) return;
    const { ctx } = g;
    const opacity = d.style.fillOpacity ?? BAND_OPACITY;
    if (opacity > 0) {
      for (let i = 0; i + 1 < lines.length; i += 1) {
        const [from, to] = [lines[i]!, lines[i + 1]!];
        shade(ctx, bandColor(d, from.level), opacity);
        ctx.beginPath();
        ctx.moveTo(from.from.x, from.from.y);
        ctx.lineTo(from.to.x, from.to.y);
        ctx.lineTo(to.to.x, to.to.y);
        ctx.lineTo(to.from.x, to.from.y);
        ctx.closePath();
        ctx.fill();
      }
    }
    g.stroke(d.style);
    for (const line of lines) {
      ctx.strokeStyle = colorOf(d, line.level.color);
      ctx.beginPath();
      ctx.moveTo(line.from.x, line.from.y);
      ctx.lineTo(line.to.x, line.to.y);
      ctx.stroke();
    }
    const size = labelSize(d);
    let last: number | null = null;
    for (const line of lines) {
      const [l, r] = line.start.x <= line.end.x ? [line.start, line.end] : [line.end, line.start];
      if (last !== null && Math.abs(l.y - last) < size) continue;
      if (labelBeside(g, formatRatio(line.level.ratio), l.x, l.y, r.x, r.y, colorOf(d, line.level.color), size)) last = l.y;
    }
  },
  hit(g, d, x, y) {
    const lines = channel(g, d);
    if (!lines) return null;
    let best = Infinity;
    for (const line of lines) best = Math.min(best, distanceToSegment({ x, y }, line.from, line.to));
    return within(best);
  },
  handles: (g, d) => pointHandles(g, d, 3),
};

// ---- Time zones -------------------------------------------------------------------------------------------------------------------------------------

/** The x of each zone line that is inside the plot. The unit is the distance from the first point to the second; the zones are visited in order and the walk stops at the first one past the plot, so a tiny unit or a long list costs no more than the zones on screen. */
export function zonesInView(ax: number, bx: number, width: number): Array<{ n: number; x: number }> {
  const unit = bx - ax;
  const zones: Array<{ n: number; x: number }> = [];
  if (unit === 0) return zones;
  for (const n of ZONE_NUMBERS) {
    const x = ax + n * unit;
    if (unit > 0 ? x > width : x < 0) break;
    if (unit > 0 ? x >= 0 : x <= width) zones.push({ n, x });
  }
  return zones;
}

function zones(g: Geometry, d: Drawing): Array<{ n: number; x: number }> | null {
  const placed = g.place(d.points);
  const [p1, p2] = d.points;
  if (!placed || placed.length < 2 || !p1 || !p2 || p1.t === p2.t) return null;
  return zonesInView(placed[0]!.x, placed[1]!.x, g.plot.width);
}

export const fibTimeZones: DrawingToolDef = {
  kind: "fibTimeZones",
  label: "Fib time zones",
  group: "fib",
  order: 3,
  icon: ["M4 4v16", "M7 4v16", "M10 4v16", "M15 4v16", "M21 4v16"],
  points: 2,
  defaultStyle: baseStyle(),
  paint(g, d) {
    const found = zones(g, d);
    if (!found) return;
    const { ctx } = g;
    g.stroke(d.style);
    for (const zone of found) {
      ctx.beginPath();
      ctx.moveTo(zone.x, 0);
      ctx.lineTo(zone.x, g.plot.height);
      ctx.stroke();
    }
    // The number sits at the top of its line, unless the line before it is nearer than the number is wide.
    const size = labelSize(d);
    let last: number | null = null;
    for (const zone of found) {
      const text = String(zone.n);
      if (last !== null && Math.abs(zone.x - last) < g.measure(text, size).width + 8) continue;
      drawLabel(g, text, zone.x + 3, 3, d.style.color, "left", "top", size);
      last = zone.x;
    }
  },
  hit(g, d, x) {
    const found = zones(g, d);
    if (!found || found.length === 0) return null;
    return within(Math.min(...found.map((zone) => Math.abs(x - zone.x))));
  },
  handles: (g, d) => pointHandles(g, d, 2),
};

// ---- Speed resistance fan ---------------------------------------------------------------------------------------------------------------------------

type Ray = { level: FibLevel; atSecond: Px; end: Px };

/** Rays from point 1 through the fan's levels of the move at the second point's x, carried to the plot's edge on the side the second point lies. */
function fan(g: Geometry, d: Drawing): { from: Px; rays: Ray[] } | null {
  const placed = g.place(d.points);
  const [p1, p2] = d.points;
  if (!placed || placed.length < 2 || !p1 || !p2 || p1.p === p2.p) return null;
  const [a, b] = placed as [Px, Px];
  const run = b.x - a.x;
  if (run === 0) return null;
  const far = run > 0 ? Math.max(g.plot.width, a.x, b.x) : Math.min(0, a.x, b.x);
  const rays = FAN_LEVELS.map((entry) => {
    const rise = (b.y - a.y) * entry.ratio;
    return { level: entry, atSecond: { x: b.x, y: a.y + rise }, end: { x: far, y: a.y + (rise * (far - a.x)) / run } };
  });
  return { from: a, rays };
}

export const fibFan: DrawingToolDef = {
  kind: "fibFan",
  label: "Fib speed resistance fan",
  group: "fib",
  order: 4,
  icon: ["M4 20L20 4", "M4 20L20 9", "M4 20L20 14"],
  points: 2,
  defaultStyle: baseStyle({ fillOpacity: BAND_OPACITY }),
  fills: true,
  paint(g, d) {
    const shape = fan(g, d);
    if (!shape) return;
    const { ctx } = g;
    const { from, rays } = shape;
    const opacity = d.style.fillOpacity ?? BAND_OPACITY;
    if (opacity > 0) {
      for (let i = 0; i + 1 < rays.length; i += 1) {
        shade(ctx, bandColor(d, rays[i]!.level), opacity);
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(rays[i]!.end.x, rays[i]!.end.y);
        ctx.lineTo(rays[i + 1]!.end.x, rays[i + 1]!.end.y);
        ctx.closePath();
        ctx.fill();
      }
    }
    g.stroke(d.style);
    for (const ray of rays) {
      ctx.strokeStyle = colorOf(d, ray.level.color);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(ray.end.x, ray.end.y);
      ctx.stroke();
    }
    const size = labelSize(d);
    const after = rays[0]!.atSecond.x > from.x;
    let last: number | null = null;
    for (const ray of rays) {
      if (last !== null && Math.abs(ray.atSecond.y - last) < size) continue;
      const text = formatRatio(ray.level.ratio);
      const room = g.measure(text, size).width + 4;
      const x = ray.atSecond.x + (after ? 4 : -4);
      if (after ? ray.atSecond.x + room > g.plot.width : ray.atSecond.x - room < 0) continue;
      drawLabel(g, text, x, ray.atSecond.y, colorOf(d, ray.level.color), after ? "left" : "right", "middle", size);
      last = ray.atSecond.y;
    }
  },
  hit(g, d, x, y) {
    const shape = fan(g, d);
    if (!shape) return null;
    let best = Infinity;
    for (const ray of shape.rays) best = Math.min(best, distanceToSegment({ x, y }, shape.from, ray.end));
    return within(best);
  },
  handles: (g, d) => pointHandles(g, d, 2),
};
