import { z } from "zod";
import { chartPalette } from "../desk/chartPalette.ts";

// The shapes she draws on a replay chart. A drawing is a sketch of her own, kept in this browser only: it is not a mark, a stop, a level or an order, and
// nothing here reaches the server. Each point is anchored in (time, price), so it moves and scales with pan and zoom and survives an interval switch and a new
// bar. A time is the epoch second of a bar; nothing here ever turns a time into text, so no drawing can print a real date.

export type Anchor = { t: number; p: number };
export type DrawingWidth = 1 | 2 | 3 | 4;
export type DrawingDash = "solid" | "dashed" | "dotted";
export type DrawingStyle = {
  color: string;
  width: DrawingWidth;
  dash: DrawingDash;
  /** The colour of a filled shape's body (default: the line colour). */
  fill?: string;
  /** 0 to 1. */
  fillOpacity?: number;
  extendLeft?: boolean;
  extendRight?: boolean;
  /** Text size in px, for a drawing that has text. */
  fontSize?: number;
};
export type Drawing = {
  id: string;
  /** Names a tool of the registry (`components/charts/drawings/tools`). */
  kind: string;
  points: Anchor[];
  style: DrawingStyle;
  locked?: boolean;
  hidden?: boolean;
  text?: string;
};
export type DrawingsState = { items: Drawing[]; shown: boolean };

/** The colours she can pick: each reads on the dark chart (named for the swatch's label). The first is the default. */
export const DRAWING_COLORS: ReadonlyArray<{ name: string; value: string }> = [
  { name: "Grey", value: chartPalette.muted },
  { name: "White", value: chartPalette.text },
  { name: "Amber", value: chartPalette.amber },
  { name: "Green", value: chartPalette.up },
  { name: "Red", value: chartPalette.down },
  { name: "Cyan", value: chartPalette.price },
  { name: "Violet", value: chartPalette.ai },
];
export const DRAWING_WIDTHS: readonly DrawingWidth[] = [1, 2, 3, 4];
export const DRAWING_DASHES: readonly DrawingDash[] = ["solid", "dashed", "dotted"];
export const FILL_OPACITIES: readonly number[] = [0.1, 0.25, 0.5, 0.75];
export const FONT_SIZES: readonly number[] = [12, 14, 18, 24];

/** Older drawings are dropped past this many per lane: the store stays small and a frame's work stays bounded. */
export const MAX_DRAWINGS = 300;
const MAX_POINTS = 1000;

export const baseStyle = (extra: Partial<DrawingStyle> = {}): DrawingStyle => ({ color: chartPalette.muted, width: 1, dash: "solid", ...extra });

const finite = z.number().refine(Number.isFinite);
const AnchorSchema = z.object({ t: finite, p: finite });
const StyleSchema = z.object({
  color: z.string().min(1).max(32),
  width: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  dash: z.enum(DRAWING_DASHES as [DrawingDash, ...DrawingDash[]]),
  fill: z.string().min(1).max(32).optional(),
  fillOpacity: z.number().min(0).max(1).optional(),
  extendLeft: z.boolean().optional(),
  extendRight: z.boolean().optional(),
  fontSize: z.number().min(8).max(64).optional(),
});
const DrawingSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.string().min(1).max(32),
  points: z.array(AnchorSchema).min(1).max(MAX_POINTS),
  style: StyleSchema,
  locked: z.boolean().optional(),
  hidden: z.boolean().optional(),
  text: z.string().max(200).optional(),
});
// Version 1 held a trend line, a horizontal line and a rectangle as two corners `a` and `b`.
const V1DrawingSchema = z.object({ id: z.string().min(1).max(64), kind: z.enum(["trend", "hline", "rect"]), a: AnchorSchema, b: AnchorSchema });
const StoreSchema = z.object({ v: z.union([z.literal(1), z.literal(2)]), shown: z.boolean().catch(true), items: z.array(z.unknown()) });

/** A version 1 drawing as version 2: the same look it had (a thin grey line, a rectangle filled at 12%), so no drawing is lost or changed. */
function migrate(entry: unknown): Drawing | null {
  const parsed = V1DrawingSchema.safeParse(entry);
  if (!parsed.success) return null;
  const { id, kind, a, b } = parsed.data;
  return { id, kind, points: kind === "hline" ? [a] : [a, b], style: baseStyle(kind === "rect" ? { fillOpacity: 0.12 } : {}) };
}

type DrawingsStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

/** One lane's drawings live under its own key: the lane (session) id and the symbol, so they survive a reload and an interval switch and never leak onto another name. */
export const drawingsKey = (sessionId: number, symbol: string): string => `desk.replayDrawings.${sessionId}.${symbol.toUpperCase()}`;

const empty = (): DrawingsState => ({ items: [], shown: true });

/** Reads a lane's drawings. A missing, unreadable or corrupt store reads as none; one bad entry is dropped and the rest stay; a version 1 store is migrated. Never throws. */
export function readDrawings(storage: DrawingsStorage | null, key: string): DrawingsState {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return empty();
    const store = StoreSchema.parse(JSON.parse(raw));
    const items: Drawing[] = [];
    for (const entry of store.items) {
      const drawing = store.v === 1 ? migrate(entry) : (DrawingSchema.safeParse(entry).data ?? null);
      if (drawing) items.push(drawing);
    }
    return { items: items.slice(-MAX_DRAWINGS), shown: store.shown };
  } catch {
    return empty();
  }
}

export function writeDrawings(storage: DrawingsStorage | null, key: string, state: DrawingsState): void {
  try {
    storage?.setItem(key, JSON.stringify({ v: 2, shown: state.shown, items: state.items }));
  } catch {
    // Private mode or a full quota: the drawings stay on screen until the page reloads.
  }
}

export const addDrawing = (items: readonly Drawing[], drawing: Drawing): Drawing[] => [...items, drawing].slice(-MAX_DRAWINGS);
export const removeDrawing = (items: readonly Drawing[], id: string): Drawing[] => items.filter((item) => item.id !== id);
