import { chartPalette } from "../../../../lib/desk/chartPalette.ts";
import { pointHandle } from "../../../../lib/drawings/geometry.ts";
import type { Drawing } from "../../../../lib/drawings/model.ts";
import { DRAW_FONT, type HandleSpec, type PaintGeometry, type Px } from "../../../../lib/drawings/tool.ts";
import type { Geometry } from "./types.ts";

// What the Fibonacci and the measure tools share: labels, arrows, number formats and the one rule for colour.

export const LABEL_SIZE = 11;
const HALO = 3;
const GAP = 4;
const HEAD = 6;

/** A drawing that keeps this colour (the default) is painted in its tool's own colours: a level's, or up and down. Once she picks another colour, everything takes hers. */
export const AUTO_COLOR = chartPalette.muted;
export const colorOf = (d: Drawing, own: string): string => (d.style.color === AUTO_COLOR ? own : d.style.color);
export const labelSize = (d: Drawing): number => d.style.fontSize ?? LABEL_SIZE;

/** A ratio as the label prints it: `0.618`, `1`, `0.333`. */
export const formatRatio = (ratio: number): string => String(Number(ratio.toFixed(3)));

/** A span of seconds as days, hours and minutes (`2d 3h 15m`), rounded to the minute; never a clock string. */
export function formatDuration(seconds: number): string {
  const minutes = Math.round(Math.abs(seconds) / 60);
  const parts: string[] = [];
  if (minutes >= 1440) parts.push(`${Math.floor(minutes / 1440)}d`);
  if (minutes % 1440 >= 60) parts.push(`${Math.floor((minutes % 1440) / 60)}h`);
  if (minutes % 60 > 0 || parts.length === 0) parts.push(`${minutes % 60}m`);
  return parts.join(" ");
}

/** The change from one price to another, signed, in the chart's own price format, with its percent of the first price (left out when that is zero). */
export function formatChange(g: Pick<Geometry, "formatPrice">, from: number, to: number): string {
  const change = to - from;
  const sign = change > 0 ? "+" : change < 0 ? "-" : "";
  const text = `${sign}${g.formatPrice(Math.abs(change))}`;
  return from === 0 ? text : `${text} (${sign}${Math.abs((change / from) * 100).toFixed(2)}%)`;
}

export const formatBars = (bars: number): string => `${bars} ${bars === 1 ? "bar" : "bars"}`;
/** Bars between two x positions: the chart is laid out by bar, so a gap overnight counts as one. */
export const barsBetween = (g: Geometry, ax: number, bx: number): number => (g.barStep > 0 ? Math.round(Math.abs(bx - ax) / g.barStep) : 0);

/** Text with a ground-coloured halo so it reads over candles. */
export function drawLabel(g: PaintGeometry, text: string, x: number, y: number, color: string, align: CanvasTextAlign, baseline: CanvasTextBaseline, size: number): void {
  const { ctx } = g;
  ctx.save();
  ctx.font = `${size}px ${DRAW_FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.lineJoin = "round";
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  ctx.lineWidth = HALO;
  ctx.strokeStyle = chartPalette.ground;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/**
 * A label beside a line that runs from (xl, yl) to (xr, yr): to the left of it when there is room in the plot, else to the right, else not at all.
 * Returns whether it was drawn.
 */
export function labelBeside(g: PaintGeometry, text: string, xl: number, yl: number, xr: number, yr: number, color: string, size: number): boolean {
  const room = g.measure(text, size).width + GAP;
  if (xl - room >= 0) drawLabel(g, text, xl - GAP, yl, color, "right", "middle", size);
  else if (xr + room <= g.plot.width) drawLabel(g, text, xr + GAP, yr, color, "left", "middle", size);
  else return false;
  return true;
}

/** A line from one point to another with an arrowhead at the second. The shaft takes the dash the caller set; the head is solid. */
export function drawArrow(ctx: CanvasRenderingContext2D, from: Px, to: Px): void {
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length < HEAD * 2) return;
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(to.x - HEAD * Math.cos(angle - 0.5), to.y - HEAD * Math.sin(angle - 0.5));
  ctx.lineTo(to.x, to.y);
  ctx.lineTo(to.x - HEAD * Math.cos(angle + 0.5), to.y - HEAD * Math.sin(angle + 0.5));
  ctx.stroke();
}

/** Sets the fill to `color` at `opacity` (a tool with many bands sets it once per band; `g.fill` takes a style, which would allocate one each time). */
export function shade(ctx: CanvasRenderingContext2D, color: string, opacity: number): void {
  ctx.fillStyle = color;
  ctx.globalAlpha = opacity;
}

/** One grip per point, each moving its own point. */
export function pointHandles(g: Geometry, d: Drawing, count: number): HandleSpec[] {
  const placed = g.place(d.points);
  return placed && placed.length >= count ? placed.map((at, index) => pointHandle(at, index)) : [];
}
