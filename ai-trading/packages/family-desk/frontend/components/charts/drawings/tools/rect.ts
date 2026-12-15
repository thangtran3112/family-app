import { HIT_TOLERANCE, within } from "../../../../lib/drawings/geometry.ts";
import { baseStyle, type Anchor, type Drawing } from "../../../../lib/drawings/model.ts";
import type { DrawingToolDef, Geometry, HandleSpec } from "./types.ts";

/** Which side of the box a grip moves: "min" is the earlier time or the lower price. */
type Side = "min" | "max" | null;

/** A grip that moves one or two sides of the box (a corner moves two) and leaves the others where they are. */
const edit = (time: Side, price: Side) => (points: readonly Anchor[], to: Anchor): Anchor[] => {
  let t0 = Math.min(points[0]!.t, points[1]!.t);
  let t1 = Math.max(points[0]!.t, points[1]!.t);
  let p0 = Math.min(points[0]!.p, points[1]!.p);
  let p1 = Math.max(points[0]!.p, points[1]!.p);
  if (time === "min") t0 = to.t;
  if (time === "max") t1 = to.t;
  if (price === "min") p0 = to.p;
  if (price === "max") p1 = to.p;
  return [{ t: t0, p: p0 }, { t: t1, p: p1 }];
};

function box(g: Geometry, d: Drawing) {
  const placed = g.place(d.points);
  if (!placed || placed.length < 2) return null;
  const [a, b] = placed as [{ x: number; y: number }, { x: number; y: number }];
  return { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) };
}

export const rect: DrawingToolDef = {
  kind: "rect",
  label: "Rectangle",
  group: "shapes",
  order: 0,
  icon: ["M5 7h14v10H5z"],
  points: 2,
  defaultStyle: baseStyle({ fillOpacity: 0.12 }),
  fills: true,
  paint(g, d) {
    const r = box(g, d);
    if (!r) return;
    if (d.style.fillOpacity !== 0) {
      g.fill(d.style);
      g.ctx.fillRect(r.left, r.top, r.right - r.left, r.bottom - r.top);
    }
    g.stroke(d.style);
    g.ctx.strokeRect(r.left, r.top, r.right - r.left, r.bottom - r.top);
  },
  hit(g, d, x, y) {
    const r = box(g, d);
    if (!r) return null;
    const outside = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
    if (outside > 0) return within(outside);
    const edge = Math.min(x - r.left, r.right - x, y - r.top, r.bottom - y);
    // Inside a filled box a press hits it, but a line drawn on top of it is nearer and wins; a hollow box is hit near its edge only.
    return d.style.fillOpacity === 0 ? within(edge) : Math.min(edge, HIT_TOLERANCE);
  },
  handles(g, d) {
    const r = box(g, d);
    if (!r) return [];
    const mx = (r.left + r.right) / 2;
    const my = (r.top + r.bottom) / 2;
    const grip = (x: number, y: number, time: Side, price: Side): HandleSpec => ({ x, y, drag: edit(time, price) });
    return [
      grip(r.left, r.top, "min", "max"),
      grip(r.right, r.top, "max", "max"),
      grip(r.right, r.bottom, "max", "min"),
      grip(r.left, r.bottom, "min", "min"),
      grip(mx, r.top, null, "max"),
      grip(r.right, my, "max", null),
      grip(mx, r.bottom, null, "min"),
      grip(r.left, my, "min", null),
    ];
  },
};
