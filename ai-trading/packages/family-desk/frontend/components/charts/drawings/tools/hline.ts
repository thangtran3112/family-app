import { clampPx, within } from "../../../../lib/drawings/geometry.ts";
import { baseStyle } from "../../../../lib/drawings/model.ts";
import type { DrawingToolDef } from "./types.ts";

/** The grip sits this far in from the plot's edge when the anchor's own time is off screen. */
const EDGE = 14;

export const hline: DrawingToolDef = {
  kind: "hline",
  label: "Horizontal line",
  group: "lines",
  order: 2,
  icon: ["M3 12h18", "M10.5 10.5h3v3h-3z"],
  points: 1,
  defaultStyle: baseStyle(),
  paint(g, d) {
    const y = g.y(d.points[0]!.p);
    if (y === null) return;
    g.stroke(d.style);
    g.ctx.beginPath();
    g.ctx.moveTo(0, y);
    g.ctx.lineTo(g.plot.width, y);
    g.ctx.stroke();
  },
  hit(g, d, _x, y) {
    const line = g.y(d.points[0]!.p);
    return line === null ? null : within(Math.abs(y - line));
  },
  handles(g, d) {
    const [point] = d.points;
    const x = g.x(point!.t);
    const y = g.y(point!.p);
    if (x === null || y === null) return [];
    // Dragging it changes the price only: the line has no time.
    return [{ x: clampPx(x, EDGE, g.plot.width - EDGE), y, drag: (points, to) => [{ t: points[0]!.t, p: to.p }] }];
  },
};
