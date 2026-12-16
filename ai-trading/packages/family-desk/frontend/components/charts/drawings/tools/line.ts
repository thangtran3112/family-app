import { extendSegment } from "../../../../lib/drawings/geometry.ts";
import type { Drawing } from "../../../../lib/drawings/model.ts";
import type { Px } from "../../../../lib/drawings/tool.ts";
import type { Geometry } from "./types.ts";

/** Far past any plot: an extended line is cut by the canvas, not by this. */
const REACH = 100_000;

/** The segment of a two-point line as painted: from the first point through the second, carried past either end when `before` / `after`. Null while a point cannot be placed. */
export function lineSegment(g: Geometry, d: Drawing, before: boolean, after: boolean): { from: Px; to: Px; a: Px; b: Px } | null {
  const placed = g.place(d.points);
  if (!placed || placed.length < 2) return null;
  const [a, b] = placed as [Px, Px];
  return { ...extendSegment(a, b, before, after, REACH), a, b };
}
