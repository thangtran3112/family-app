import { distanceToSegment, pointHandle, within } from "../../../../lib/drawings/geometry.ts";
import { baseStyle } from "../../../../lib/drawings/model.ts";
import { lineSegment } from "./line.ts";
import type { DrawingToolDef } from "./types.ts";

export const trend: DrawingToolDef = {
  kind: "trend",
  label: "Trend line",
  group: "lines",
  order: 0,
  icon: ["M5 19L19 5", "M3.5 17.5h3v3h-3z", "M17.5 3.5h3v3h-3z"],
  points: 2,
  defaultStyle: baseStyle(),
  extends: true,
  paint(g, d) {
    const line = lineSegment(g, d, d.style.extendLeft === true, d.style.extendRight === true);
    if (!line) return;
    g.stroke(d.style);
    g.ctx.beginPath();
    g.ctx.moveTo(line.from.x, line.from.y);
    g.ctx.lineTo(line.to.x, line.to.y);
    g.ctx.stroke();
  },
  hit(g, d, x, y) {
    const line = lineSegment(g, d, d.style.extendLeft === true, d.style.extendRight === true);
    return line && within(distanceToSegment({ x, y }, line.from, line.to));
  },
  handles(g, d) {
    const line = lineSegment(g, d, false, false);
    return line ? [pointHandle(line.a, 0), pointHandle(line.b, 1)] : [];
  },
};
