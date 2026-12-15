import type { HandleSpec, Px } from "./tool.ts";

/** How near (CSS px) a press must be to a drawing to pick it. */
export const HIT_TOLERANCE = 8;
/** A press that moves less than this (CSS px) is a click: the second click closes the shape. */
export const CLICK_SLOP = 6;

export const moved = (from: Px, to: Px): boolean => Math.hypot(to.x - from.x, to.y - from.y) >= CLICK_SLOP;
/** `distance` when it is within the pick tolerance, else null: what a tool's `hit` returns. */
export const within = (distance: number): number | null => (distance <= HIT_TOLERANCE ? distance : null);

export function distanceToSegment(p: Px, a: Px, b: Px): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const along = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return Math.hypot(p.x - (a.x + along * dx), p.y - (a.y + along * dy));
}

/** The segment from `a` through `b`, carried on past either end (`before` is the part before `a`, `after` the part past `b`) as far as `reach` px. */
export function extendSegment(a: Px, b: Px, before: boolean, after: boolean, reach: number): { from: Px; to: Px } {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length === 0) return { from: a, to: b };
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  return {
    from: before ? { x: a.x - ux * reach, y: a.y - uy * reach } : a,
    to: after ? { x: b.x + ux * reach, y: b.y + uy * reach } : b,
  };
}

/** A grip that moves point `index` to wherever the pointer is. */
export const pointHandle = (at: Px, index: number): HandleSpec => ({
  x: at.x,
  y: at.y,
  drag: (points, to) => points.map((point, i) => (i === index ? to : point)),
});

export const clampPx = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
