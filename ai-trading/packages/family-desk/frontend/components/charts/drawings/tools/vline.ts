import { clampPx, within } from "../../../../lib/drawings/geometry.ts";
import { baseStyle } from "../../../../lib/drawings/model.ts";
import type { DrawingToolDef } from "./types.ts";

const EDGE = 14;

export const vline: DrawingToolDef = {
  kind: "vline",
  label: "Vertical line",
  group: "lines",
  order: 3,
  icon: ["M12 3v18", "M10.5 10.5h3v3h-3z"],
  points: 1,
  defaultStyle: baseStyle(),
  paint(g, d) {
    const x = g.x(d.points[0]!.t);
    if (x === null) return;
    g.stroke(d.style);
    g.ctx.beginPath();
    g.ctx.moveTo(x, 0);
    g.ctx.lineTo(x, g.plot.height);
    g.ctx.stroke();
  },
  hit(g, d, x) {
    const line = g.x(d.points[0]!.t);
    return line === null ? null : within(Math.abs(x - line));
  },
  handles(g, d) {
    const [point] = d.points;
    const x = g.x(point!.t);
    const y = g.y(point!.p);
    if (x === null || y === null) return [];
    // Dragging it changes the time only: the line has no price.
    return [{ x, y: clampPx(y, EDGE, g.plot.height - EDGE), drag: (points, to) => [{ t: to.t, p: points[0]!.p }] }];
  },
};
