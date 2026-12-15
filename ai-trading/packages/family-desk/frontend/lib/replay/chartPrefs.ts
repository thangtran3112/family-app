import { z } from "zod";
import type { IndicatorId } from "../desk/workspace.ts";

// What she chose to see on the replay chart (design-replay-chart §b.4, §b.5): the series type and which lines, panes and levels
// are drawn. One object per browser profile under `desk.replayChart`, the same scope as `desk.lane`. The defaults are the
// chart as it was before there were settings (VWAP, EMA 9 and 21, volume and the levels on; every other indicator off), and a value
// that is hand-edited or missing a toggle falls back field by field (`.catch`), so a bad store can never break the chart. A store
// written by an older version (`v` below 2) is dropped, not migrated.

export const CHART_PREFS_KEY = "desk.replayChart";

export const CHART_TYPES = ["candles", "hollow", "bars", "line", "area"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

export const CHART_TYPE_LABELS: Record<ChartType, string> = { candles: "Candles", hollow: "Hollow", bars: "Bars", line: "Line", area: "Area" };

/** Lines on the price chart (`volume` is the histogram under it), the panes below it, then the levels the server cut at the playhead. */
export const OVERLAY_IDS = ["vwap", "ema9", "ema21", "sma50", "sma200", "boll", "volume"] as const;
export const PANE_IDS = ["rsi", "macd", "stoch", "atr"] as const;
export const LEVEL_IDS = ["prior_close", "session", "opening_range"] as const;
export type OverlayId = (typeof OVERLAY_IDS)[number];
export type PaneId = (typeof PANE_IDS)[number];
export type LevelId = (typeof LEVEL_IDS)[number];
export type PrefId = OverlayId | PaneId | LevelId;

/** The room the layout has: the price keeps 60% of the chart, so a fourth pane would leave each about 40 px. */
export const MAX_PANES = 3;

export type ChartPrefs = { v: 2; type: ChartType; on: Record<PrefId, boolean> };

const on = () => z.boolean().catch(true);
const off = () => z.boolean().catch(false);
const OnSchema = z.object({
  vwap: on(),
  ema9: on(),
  ema21: on(),
  sma50: off(),
  sma200: off(),
  boll: off(),
  volume: on(),
  rsi: off(),
  macd: off(),
  stoch: off(),
  atr: off(),
  prior_close: on(),
  session: on(),
  opening_range: on(),
});

const ChartPrefsSchema = z.object({
  v: z.literal(2),
  type: z.enum(CHART_TYPES).catch("candles"),
  on: OnSchema.catch(() => OnSchema.parse({})),
});

type PrefsStorage = Pick<Storage, "getItem" | "setItem">;

export const defaultChartPrefs = (): ChartPrefs => ChartPrefsSchema.parse({ v: 2 });

export function readChartPrefs(storage: PrefsStorage | null): ChartPrefs {
  try {
    const raw = storage?.getItem(CHART_PREFS_KEY);
    if (!raw) return defaultChartPrefs();
    return ChartPrefsSchema.parse(JSON.parse(raw));
  } catch {
    return defaultChartPrefs();
  }
}

export function writeChartPrefs(storage: PrefsStorage | null, prefs: ChartPrefs): void {
  try {
    storage?.setItem(CHART_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Private mode or a full quota: the setting stays in memory until the page reloads.
  }
}

const isPane = (id: PrefId): id is PaneId => (PANE_IDS as readonly string[]).includes(id);

/** The panes she has on, in pane order, at most `MAX_PANES` (a store edited by hand may name more). */
export const shownPanes = (prefs: ChartPrefs): PaneId[] => PANE_IDS.filter((id) => prefs.on[id]).slice(0, MAX_PANES);

/** Whether a pane that is off can be turned on: not when `MAX_PANES` are already showing. */
export const canShowPane = (prefs: ChartPrefs): boolean => shownPanes(prefs).length < MAX_PANES;

/** Flips one toggle. Turning on a pane while `MAX_PANES` show changes nothing (the settings disable that checkbox and say why). */
export function togglePref(prefs: ChartPrefs, id: PrefId): ChartPrefs {
  if (isPane(id) && !prefs.on[id] && !canShowPane(prefs)) return prefs;
  return { ...prefs, on: { ...prefs.on, [id]: !prefs.on[id] } };
}

export const setChartType = (prefs: ChartPrefs, type: ChartType): ChartPrefs => ({ ...prefs, type });

/**
 * The indicators the replay chart computes: VWAP, EMA 9 and 21 and volume always (the header reads VWAP, and a hidden line stays listed in the legend
 * so a click turns it back on), the rest only while she has them on, so a chart that shows none of them computes none of them.
 */
export function replayIndicators(prefs: ChartPrefs): ReadonlySet<IndicatorId> {
  const optional: IndicatorId[] = [...(["sma50", "sma200", "boll"] as const).filter((id) => prefs.on[id]), ...shownPanes(prefs)];
  return new Set<IndicatorId>(["vwap", "ema9", "ema21", "volume", ...optional]);
}

/** The overlays the chart draws: those she did not turn off. An id the settings do not know stays. */
export function visibleOverlays<T extends { id: string }>(overlays: readonly T[], prefs: ChartPrefs): T[] {
  return overlays.filter(({ id }) => prefs.on[id as PrefId] !== false);
}
