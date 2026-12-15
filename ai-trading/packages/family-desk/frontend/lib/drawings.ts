import { z } from "zod";

// The lines she draws on a replay chart (trend line, horizontal line, rectangle). A drawing is a sketch of her own, kept in this browser only: it is not a
// mark, a stop, a level or an order, and nothing here reaches the server. Each corner is anchored in (time, price), so it moves and scales with pan and
// zoom and survives an interval switch and a new bar. A time is the epoch second of a bar; on a stand-in timeline (a chart whose bars carry made-up times)
// it is that made-up second, and nothing here ever turns a time into text, so no drawing can print a real date.

export const DRAWING_KINDS = ["trend", "hline", "rect"] as const;
export type DrawingKind = (typeof DRAWING_KINDS)[number];
export type DrawingTool = DrawingKind | "erase";

export const DRAWING_TOOL_LABELS: Record<DrawingTool, string> = { trend: "Trend line", hline: "Horizontal line", rect: "Rectangle", erase: "Erase" };

export type Anchor = { t: number; p: number };
export type Drawing = { id: string; kind: DrawingKind; a: Anchor; b: Anchor };
export type DrawingsState = { items: Drawing[]; shown: boolean };

/** Older drawings are dropped past this many per lane: the store stays small. */
export const MAX_DRAWINGS = 100;
/** A press that moves less than this (CSS px) is a click: the second click closes the shape. */
export const CLICK_SLOP = 6;
/** How near (CSS px) a press must be to a line, or inside a rectangle, to pick it for Erase. */
export const HIT_TOLERANCE = 8;
/** Seconds one bar stands for when a chart has fewer than two bars to measure from. */
const FALLBACK_STEP = 60;

const finite = z.number().refine(Number.isFinite);
const AnchorSchema = z.object({ t: finite, p: finite });
const DrawingSchema = z.object({ id: z.string().min(1).max(64), kind: z.enum(DRAWING_KINDS), a: AnchorSchema, b: AnchorSchema });
const StoreSchema = z.object({ v: z.literal(1), shown: z.boolean().catch(true), items: z.array(z.unknown()) });

type DrawingsStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

/** One lane's drawings live under its own key: the lane (session) id and the symbol, so they survive a reload and an interval switch and never leak onto another name. */
export const drawingsKey = (sessionId: number, symbol: string): string => `desk.replayDrawings.${sessionId}.${symbol.toUpperCase()}`;

const empty = (): DrawingsState => ({ items: [], shown: true });

/** Reads a lane's drawings. A missing, unreadable or corrupt store reads as none; one bad entry is dropped and the rest stay. Never throws. */
export function readDrawings(storage: DrawingsStorage | null, key: string): DrawingsState {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return empty();
    const store = StoreSchema.parse(JSON.parse(raw));
    const items: Drawing[] = [];
    for (const entry of store.items) {
      const parsed = DrawingSchema.safeParse(entry);
      if (parsed.success) items.push(parsed.data);
    }
    return { items: items.slice(-MAX_DRAWINGS), shown: store.shown };
  } catch {
    return empty();
  }
}

export function writeDrawings(storage: DrawingsStorage | null, key: string, state: DrawingsState): void {
  try {
    storage?.setItem(key, JSON.stringify({ v: 1, shown: state.shown, items: state.items }));
  } catch {
    // Private mode or a full quota: the drawings stay on screen until the page reloads.
  }
}

export const addDrawing = (items: readonly Drawing[], drawing: Drawing): Drawing[] => [...items, drawing].slice(-MAX_DRAWINGS);
export const removeDrawing = (items: readonly Drawing[], id: string): Drawing[] => items.filter((item) => item.id !== id);

// ---- time <-> bar position ------------------------------------------------------------------------------------------------------------------------------
// A chart is laid out by bar, not by clock: an overnight gap is one bar wide. A time is therefore placed by its position among the bars (`keys`, the epoch
// second of each bar, ascending), measured in fractions of a bar, and a position past either end continues at that end's own bar step.

/** The seconds one bar is wide at the start and at the end of `keys`. */
function steps(keys: readonly number[]): { first: number; last: number } {
  const n = keys.length;
  if (n < 2) return { first: FALLBACK_STEP, last: FALLBACK_STEP };
  return { first: keys[1]! - keys[0]! || FALLBACK_STEP, last: keys[n - 1]! - keys[n - 2]! || FALLBACK_STEP };
}

/** Where a time sits among the bars (a bar index, fractional between two bars, outside 0..n-1 beyond the ends), or null when the chart has no bars. */
export function timeToLogical(keys: readonly number[], t: number): number | null {
  const n = keys.length;
  if (n === 0) return null;
  const { first, last } = steps(keys);
  if (t <= keys[0]!) return (t - keys[0]!) / first;
  if (t >= keys[n - 1]!) return n - 1 + (t - keys[n - 1]!) / last;
  let lo = 0;
  let hi = n - 1; // keys[lo] < t < keys[hi]
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid]! <= t) lo = mid;
    else hi = mid;
  }
  return lo + (t - keys[lo]!) / (keys[lo + 1]! - keys[lo]!);
}

/**
 * The x of a bar position. The chart places whole bars only (a fraction gives 0), so a position between two bars is interpolated between the two whole
 * neighbours it sits between. Left of the first bar or right of the newest, the chart places the whole bars beyond the ends by its own bar step, so the
 * same rule carries on there. `coordinateOf` is the chart's placement of a whole bar index (null while it cannot place one).
 */
export function barX(logical: number, coordinateOf: (index: number) => number | null): number | null {
  const left = Math.floor(logical);
  const from = coordinateOf(left);
  const to = coordinateOf(left + 1);
  if (from === null || to === null) return null;
  return from + (to - from) * (logical - left);
}

/** The time of the bar nearest a bar position: a press lands on a bar; right of the newest bar it continues at the bar step. Null when the chart has no bars. */
export function logicalToTime(keys: readonly number[], logical: number): number | null {
  const n = keys.length;
  if (n === 0 || !Number.isFinite(logical)) return null;
  const index = Math.round(logical);
  if (index < 0) return Math.round(keys[0]! + index * steps(keys).first);
  if (index > n - 1) return Math.round(keys[n - 1]! + (index - (n - 1)) * steps(keys).last);
  return keys[index]!;
}

// ---- geometry in pixels ---------------------------------------------------------------------------------------------------------------------------------

export type Px = { x: number; y: number };
/** Where a drawing's two corners are on screen; null for a drawing the chart cannot place (no bars, no price scale yet). */
export type Placed = { a: Px; b: Px };

export const moved = (from: Px, to: Px): boolean => Math.hypot(to.x - from.x, to.y - from.y) >= CLICK_SLOP;

function distanceToSegment(p: Px, a: Px, b: Px): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const along = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return Math.hypot(p.x - (a.x + along * dx), p.y - (a.y + along * dy));
}

/** Whether a press at `at` is on the drawing: near the line, near the horizontal line's height, or inside the rectangle. */
export function hitDrawing(kind: DrawingKind, placed: Placed, at: Px, tolerance = HIT_TOLERANCE): boolean {
  const { a, b } = placed;
  if (kind === "hline") return Math.abs(at.y - a.y) <= tolerance;
  if (kind === "trend") return distanceToSegment(at, a, b) <= tolerance;
  return at.x >= Math.min(a.x, b.x) - tolerance && at.x <= Math.max(a.x, b.x) + tolerance && at.y >= Math.min(a.y, b.y) - tolerance && at.y <= Math.max(a.y, b.y) + tolerance;
}

/** The drawing under a press, the newest of those that overlap; null when none. */
export function pickDrawing(items: readonly Drawing[], place: (drawing: Drawing) => Placed | null, at: Px, tolerance = HIT_TOLERANCE): Drawing | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const drawing = items[index]!;
    const placed = place(drawing);
    if (placed && hitDrawing(drawing.kind, placed, at, tolerance)) return drawing;
  }
  return null;
}

/** A new drawing from the two anchors of a gesture. A horizontal line is its first anchor's price alone. */
export function makeDrawing(id: string, kind: DrawingKind, a: Anchor, b: Anchor): Drawing {
  return { id, kind, a, b: kind === "hline" ? a : b };
}
