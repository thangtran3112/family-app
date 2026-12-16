import { distanceToSegment, pointHandle, within } from "../../../../lib/drawings/geometry.ts";
import { baseStyle } from "../../../../lib/drawings/model.ts";
import { lineSegment } from "./line.ts";
import type { DrawingToolDef } from "./types.ts";

export const ray: DrawingToolDef = {
  kind: "ray",
  label: "Ray",
  group: "lines",
  order: 1,
  icon: ["M5 19L21 3", "M3.5 17.5h3v3h-3z"],
  points: 2,
  defaultStyle: baseStyle(),
  paint(g, d) {
    const line = lineSegment(g, d, false, true);
    if (!line) return;
    g.stroke(d.style);
    g.ctx.beginPath();
    g.ctx.moveTo(line.from.x, line.from.y);
    g.ctx.lineTo(line.to.x, line.to.y);
    g.ctx.stroke();
  },
  hit(g, d, x, y) {
    const line = lineSegment(g, d, false, true);
    return line && within(distanceToSegment({ x, y }, line.from, line.to));
  },
  handles(g, d) {
    const line = lineSegment(g, d, false, false);
    return line ? [pointHandle(line.a, 0), pointHandle(line.b, 1)] : [];
  },
};
