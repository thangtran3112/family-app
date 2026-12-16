import type { Anchor, Drawing } from "./model.ts";
import type { Geometry, HandleSpec, Px } from "./tool.ts";

// The engine's pure parts: what a press picks, which grip it takes, how a drawing moves and where a magnet pulls an anchor. The layer calls these; tests do too.

/** How near (CSS px) a press must be to a grip to take it, and how near to a bar's open, high, low or close the magnet pulls. */
export const HANDLE_RADIUS = 9;
export const MAGNET_RADIUS = 12;

/** The drawing under a press: the one nearest it (`distance` is a tool's `hit`), the newest of those equally near; null when none. */
export function pickTop(items: readonly Drawing[], distance: (drawing: Drawing) => number | null): Drawing | null {
  let best: Drawing | null = null;
  let bestDistance = Infinity;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const drawing = items[index]!;
    if (drawing.hidden) continue;
    const found = distance(drawing);
    if (found !== null && found < bestDistance) {
      best = drawing;
      bestDistance = found;
    }
  }
  return best;
}

/** The grip under a press, the nearest within `radius`; null when none. */
export function handleAt(handles: readonly HandleSpec[], at: Px, radius = HANDLE_RADIUS): HandleSpec | null {
  let best: HandleSpec | null = null;
  let bestDistance = radius;
  for (const handle of handles) {
    const distance = Math.hypot(handle.x - at.x, handle.y - at.y);
    if (distance <= bestDistance) {
      best = handle;
      bestDistance = distance;
    }
  }
  return best;
}

/** The drawing's points carried by (dx, dy) px: each point is placed, shifted and read back, so the move follows the price scale and the bars, not the clock. Null when a point cannot be placed. */
export function moveBy(g: Geometry, points: readonly Anchor[], dx: number, dy: number): Anchor[] | null {
  const placed = g.place(points);
  if (!placed) return null;
  const next: Anchor[] = [];
  for (const point of placed) {
    const t = g.time(point.x + dx);
    const p = g.price(point.y + dy);
    if (t === null || p === null) return null;
    next.push({ t, p });
  }
  return next;
}

/** A bar as the magnet sees it: where it is (px), its time, and its open, high, low and close with the y of each. */
export type MagnetBar = { x: number; t: number; levels: ReadonlyArray<{ p: number; y: number }> };

/** The anchor the magnet pulls a press to: the bar's time and the nearest of its open, high, low and close, when the press is within `MAGNET_RADIUS` of that level; null otherwise. */
export function snapToBar(at: Px, bar: MagnetBar): Anchor | null {
  let best: { p: number; distance: number } | null = null;
  for (const level of bar.levels) {
    const distance = Math.hypot(bar.x - at.x, level.y - at.y);
    if (distance <= MAGNET_RADIUS && (best === null || distance < best.distance)) best = { p: level.p, distance };
  }
  return best === null ? null : { t: bar.t, p: best.p };
}

/** Appends a freehand point once the pointer has moved `gap` px from the last one (in px, `at` is the pointer, `last` the last kept point's place). */
export const farEnough = (last: Px, at: Px, gap = 3): boolean => Math.hypot(at.x - last.x, at.y - last.y) >= gap;
