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
/** The most points one drawing holds, in the engine and in the schema alike: a path tool's stroke is simplified to this before it is kept (`capPoints`). */
export const MAX_POINTS = 400;

export const baseStyle = (extra: Partial<DrawingStyle> = {}): DrawingStyle => ({ color: chartPalette.muted, width: 1, dash: "solid", ...extra });

const finite = z.number().refine(Number.isFinite);
const AnchorSchema = z.object({ t: finite, p: finite });
// `passthrough` keeps a field a newer build wrote (and the unknown `kind` of a tool this build lacks): a write puts back what it read.
const StyleSchema = z.object({
  color: z.string().min(1).max(32),
  width: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  dash: z.enum(DRAWING_DASHES as [DrawingDash, ...DrawingDash[]]),
  fill: z.string().min(1).max(32).optional(),
  fillOpacity: z.number().min(0).max(1).optional(),
  extendLeft: z.boolean().optional(),
  extendRight: z.boolean().optional(),
  fontSize: z.number().min(8).max(64).optional(),
}).passthrough();
const DrawingSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.string().min(1).max(32),
  points: z.array(AnchorSchema).min(1).max(MAX_POINTS),
  style: StyleSchema,
  locked: z.boolean().optional(),
  hidden: z.boolean().optional(),
  text: z.string().max(200).optional(),
}).passthrough();
// Version 1 held a trend line, a horizontal line and a rectangle as two corners `a` and `b`.
const V1DrawingSchema = z.object({ id: z.string().min(1).max(64), kind: z.enum(["trend", "hline", "rect"]), a: AnchorSchema, b: AnchorSchema });
const StoreSchema = z.object({ v: z.number(), shown: z.boolean().catch(true), items: z.array(z.unknown()) });

/** A version 1 drawing as version 2: the same look it had (a thin grey line, a rectangle filled at 12%), so no drawing is lost or changed. */
function migrate(entry: unknown): Drawing | null {
  const parsed = V1DrawingSchema.safeParse(entry);
  if (!parsed.success) return null;
  const { id, kind, a, b } = parsed.data;
  return { id, kind, points: kind === "hline" ? [a] : [a, b], style: baseStyle(kind === "rect" ? { fillOpacity: 0.12 } : {}) };
}

type DrawingsStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

// Version 2 lives under its own key. A tab still running the build that wrote version 1 reads and writes only the old key, so it can never replace a
// version 2 store with a version 1 shape; and a later version takes a key of its own, so this build never writes over a store it does not own.
const V2_PREFIX = "desk.replayDrawings.v2.";
/** One lane's drawings live under its own key: the lane (session) id and the symbol, so they survive a reload and an interval switch and never leak onto another name. */
export const drawingsKey = (sessionId: number, symbol: string): string => `${V2_PREFIX}${sessionId}.${symbol.toUpperCase()}`;
/** Where the version 1 build kept the lane of a `drawingsKey`: read once to migrate, never written. */
export const legacyKeyOf = (key: string): string | undefined => (key.startsWith(V2_PREFIX) ? `desk.replayDrawings.${key.slice(V2_PREFIX.length)}` : undefined);

const empty = (): DrawingsState => ({ items: [], shown: true });

/** Reads one stored store of `version`; null when there is none (missing, unreadable, another version, not JSON). One bad entry is dropped and the rest stay. */
function readStore(storage: DrawingsStorage | null, key: string, version: 1 | 2): DrawingsState | null {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    const store = StoreSchema.parse(JSON.parse(raw));
    if (store.v !== version) return null;
    const items: Drawing[] = [];
    for (const entry of store.items) {
      const drawing = version === 1 ? migrate(entry) : (DrawingSchema.safeParse(entry).data ?? null);
      if (drawing) items.push(drawing as Drawing);
    }
    return { items: items.slice(-MAX_DRAWINGS), shown: store.shown };
  } catch {
    return null;
  }
}

/** Reads a lane's drawings: its version 2 store, else the version 1 store under `legacyKey` migrated. A missing, unreadable or corrupt store reads as none. Never throws. */
export function readDrawings(storage: DrawingsStorage | null, key: string, legacyKey?: string): DrawingsState {
  return readStore(storage, key, 2) ?? (legacyKey === undefined ? null : readStore(storage, legacyKey, 1)) ?? empty();
}

/** Writes the lane's store; false when the browser refused (private mode, a full quota). */
export function writeDrawings(storage: DrawingsStorage | null, key: string, state: DrawingsState): boolean {
  try {
    storage?.setItem(key, JSON.stringify({ v: 2, shown: state.shown, items: state.items }));
    return storage !== null;
  } catch {
    return false;
  }
}

export const addDrawing = (items: readonly Drawing[], drawing: Drawing): Drawing[] => [...items, drawing].slice(-MAX_DRAWINGS);
export const removeDrawing = (items: readonly Drawing[], id: string): Drawing[] => items.filter((item) => item.id !== id);

/**
 * One lane's store in this tab. Every change is made on what the store holds now (`fresh`), not on this tab's copy: the same lane open in a second tab adds its
 * own drawings, and writing back the whole list would erase them. When a write is refused the tab's copy is the truth until a write succeeds (`dirty`): the next
 * edit builds on it, so a drawing that is on screen is never lost to a stale read, and is saved again with the next change.
 */
export function createDrawingsStore(storage: DrawingsStorage | null, key: string, legacyKey?: string) {
  let latest = readDrawings(storage, key, legacyKey);
  let dirty = false;
  return {
    latest: () => latest,
    dirty: () => dirty,
    fresh(): DrawingsState {
      if (dirty) return latest;
      let stored: string | null = null;
      try {
        stored = storage?.getItem(key) ?? null;
      } catch {
        return latest; // unreadable: this tab's copy is all there is
      }
      return stored === null ? latest : readDrawings(storage, key, legacyKey);
    },
    save(next: DrawingsState): void {
      latest = next;
      dirty = !writeDrawings(storage, key, next);
    },
    /** Another tab's write, read in a `storage` event. Not taken while this tab holds a change the browser refused. */
    adopt(): DrawingsState {
      if (!dirty) latest = readDrawings(storage, key, legacyKey);
      return latest;
    },
  };
}
