import { chartPalette } from "../../../../lib/desk/chartPalette.ts";
import { HIT_TOLERANCE, within } from "../../../../lib/drawings/geometry.ts";
import { baseStyle, type Drawing } from "../../../../lib/drawings/model.ts";
import type { Px } from "../../../../lib/drawings/tool.ts";
import { barsBetween, colorOf, drawArrow, drawLabel, formatBars, formatChange, formatDuration, labelSize, pointHandles, shade } from "./kit.ts";
import type { DrawingToolDef, Geometry, PaintGeometry } from "./types.ts";

// The measure tools: a box or a band between two points that says how far it is, in price, bars and time. A box takes the colour of the sign of the price change
// (up or down) while a drawing keeps the default colour; the date range has one colour. A drawing with no size paints nothing and is hit nowhere.

const FILL_OPACITY = 0.12;
const GUIDE_DASH = [4, 4];
const PAD = 4;

type Box = { left: number; right: number; top: number; bottom: number; a: Px; b: Px; up: boolean; priceFrom: number; priceTo: number; seconds: number };

/** The box between the two points. A date range spans the whole plot's height; the others need a price change too. Null when it has no size. */
function boxOf(g: Geometry, d: Drawing, band: boolean): Box | null {
  const placed = g.place(d.points);
  const [p1, p2] = d.points;
  if (!placed || placed.length < 2 || !p1 || !p2 || p1.t === p2.t || (!band && p1.p === p2.p)) return null;
  const [a, b] = placed as [Px, Px];
  return {
    left: Math.min(a.x, b.x),
    right: Math.max(a.x, b.x),
    top: band ? -Infinity : Math.min(a.y, b.y),
    bottom: band ? Infinity : Math.max(a.y, b.y),
    a,
    b,
    up: p2.p > p1.p,
    priceFrom: p1.p,
    priceTo: p2.p,
    seconds: p2.t - p1.t,
  };
}

/** A press inside a filled box is a weak hit (a line over it is nearer); a hollow box is hit near its edge only; outside, by distance. */
function boxHit(box: Box, d: Drawing, x: number, y: number): number | null {
  const outside = Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
  if (outside > 0) return within(outside);
  const edge = Math.min(x - box.left, box.right - x, y - box.top, box.bottom - y);
  return d.style.fillOpacity === 0 ? within(edge) : Math.min(edge, HIT_TOLERANCE);
}

/** Whether lines of text fit in the box: nothing prints in a box smaller than its label (the lines of the drawing stay). */
const fits = (g: Geometry, box: Box, lines: readonly string[], size: number): boolean =>
  box.right - box.left >= Math.max(...lines.map((line) => g.measure(line, size).width)) + PAD * 2 && box.bottom - box.top >= lines.length * size * 1.2 + PAD * 2;

/** Writes the lines at the end of the box the change points to: the top of a rise, the bottom of a fall. */
function writeLines(g: PaintGeometry, box: Box, lines: readonly string[], color: string, size: number): void {
  const x = (box.left + box.right) / 2;
  lines.forEach((line, i) => {
    const step = size * 1.2;
    if (box.up) drawLabel(g, line, x, box.top + PAD + i * step, color, "center", "top", size);
    else drawLabel(g, line, x, box.bottom - PAD - (lines.length - 1 - i) * step, color, "center", "bottom", size);
  });
}

function paintBox(g: PaintGeometry, d: Drawing, box: Box, color: string, outline: boolean): void {
  const { ctx } = g;
  const opacity = d.style.fillOpacity ?? FILL_OPACITY;
  if (opacity > 0) {
    shade(ctx, d.style.fill ?? color, opacity);
    ctx.fillRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
  }
  g.stroke(d.style);
  ctx.strokeStyle = color;
  ctx.beginPath();
  if (outline) {
    ctx.rect(box.left, box.top, box.right - box.left, box.bottom - box.top);
  } else {
    ctx.moveTo(box.left, box.top);
    ctx.lineTo(box.right, box.top);
    ctx.moveTo(box.left, box.bottom);
    ctx.lineTo(box.right, box.bottom);
  }
  ctx.stroke();
}

/** The dashed guide with its arrowhead, from the first point's price to the second's, down the middle of the box. */
function paintPriceArrow(g: PaintGeometry, d: Drawing, box: Box, color: string): void {
  const x = (box.left + box.right) / 2;
  g.stroke(d.style);
  g.ctx.strokeStyle = color;
  g.ctx.setLineDash(GUIDE_DASH);
  drawArrow(g.ctx, { x, y: box.a.y }, { x, y: box.b.y });
}

const changeLine = (g: Geometry, box: Box): string => formatChange(g, box.priceFrom, box.priceTo);
const timeLine = (g: Geometry, box: Box): string => `${formatBars(barsBetween(g, box.a.x, box.b.x))}, ${formatDuration(box.seconds)}`;
const signColor = (d: Drawing, box: Box): string => colorOf(d, box.up ? chartPalette.up : chartPalette.down);

const measureStyle = () => baseStyle({ fillOpacity: FILL_OPACITY });

export const priceRange: DrawingToolDef = {
  kind: "priceRange",
  label: "Price range",
  group: "measure",
  order: 0,
  icon: ["M5 5h14", "M5 19h14", "M12 5v14", "M9.5 16.5L12 19l2.5-2.5"],
  points: 2,
  defaultStyle: measureStyle(),
  fills: true,
  paint(g, d) {
    const box = boxOf(g, d, false);
    if (!box) return;
    const color = signColor(d, box);
    paintBox(g, d, box, color, false);
    paintPriceArrow(g, d, box, color);
    const lines = [changeLine(g, box)];
    if (fits(g, box, lines, labelSize(d))) writeLines(g, box, lines, color, labelSize(d));
  },
  hit(g, d, x, y) {
    const box = boxOf(g, d, false);
    return box && boxHit(box, d, x, y);
  },
  handles: (g, d) => pointHandles(g, d, 2),
};

export const dateRange: DrawingToolDef = {
  kind: "dateRange",
  label: "Date range",
  group: "measure",
  order: 1,
  icon: ["M5 5v14", "M19 5v14", "M5 12h14", "M7.5 9.5L5 12l2.5 2.5", "M16.5 9.5L19 12l-2.5 2.5"],
  points: 2,
  defaultStyle: measureStyle(),
  fills: true,
  paint(g, d) {
    const box = boxOf(g, d, true);
    if (!box) return;
    const { ctx } = g;
    const color = colorOf(d, chartPalette.price);
    const size = labelSize(d);
    paintBandEdges(g, d, box, color);
    // The arrow runs along the middle of the two points, kept inside the plot so the label above it stays on screen.
    const y = Math.max(size * 2, Math.min(g.plot.height - size, (box.a.y + box.b.y) / 2));
    g.stroke(d.style);
    ctx.strokeStyle = color;
    ctx.setLineDash([]);
    drawArrow(ctx, { x: box.a.x, y }, { x: box.b.x, y });
    const text = timeLine(g, box);
    if (box.right - box.left >= g.measure(text, size).width + PAD * 2) drawLabel(g, text, (box.left + box.right) / 2, y - PAD, color, "center", "bottom", size);
  },
  hit(g, d, x, y) {
    const box = boxOf(g, d, true);
    return box && boxHit(box, d, x, y);
  },
  handles: (g, d) => pointHandles(g, d, 2),
};

/** The band's fill and its two vertical edges, top to bottom of the plot. */
function paintBandEdges(g: PaintGeometry, d: Drawing, box: Box, color: string): void {
  const { ctx } = g;
  const opacity = d.style.fillOpacity ?? FILL_OPACITY;
  if (opacity > 0) {
    shade(ctx, d.style.fill ?? color, opacity);
    ctx.fillRect(box.left, 0, box.right - box.left, g.plot.height);
  }
  g.stroke(d.style);
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(box.left, 0);
  ctx.lineTo(box.left, g.plot.height);
  ctx.moveTo(box.right, 0);
  ctx.lineTo(box.right, g.plot.height);
  ctx.stroke();
}

export const dateAndPriceRange: DrawingToolDef = {
  kind: "dateAndPriceRange",
  label: "Date and price range",
  group: "measure",
  order: 2,
  icon: ["M5 5h14v14H5z", "M12 8v8", "M8 12h8"],
  points: 2,
  defaultStyle: measureStyle(),
  fills: true,
  paint(g, d) {
    const box = boxOf(g, d, false);
    if (!box) return;
    const { ctx } = g;
    const color = signColor(d, box);
    paintBox(g, d, box, color, true);
    paintPriceArrow(g, d, box, color);
    const y = (box.top + box.bottom) / 2;
    g.stroke(d.style);
    ctx.strokeStyle = color;
    ctx.setLineDash(GUIDE_DASH);
    drawArrow(ctx, { x: box.a.x, y }, { x: box.b.x, y });
    const lines = [changeLine(g, box), timeLine(g, box)];
    if (fits(g, box, lines, labelSize(d))) writeLines(g, box, lines, color, labelSize(d));
  },
  hit(g, d, x, y) {
    const box = boxOf(g, d, false);
    return box && boxHit(box, d, x, y);
  },
  handles: (g, d) => pointHandles(g, d, 2),
};
