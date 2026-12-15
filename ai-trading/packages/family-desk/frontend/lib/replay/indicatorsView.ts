import type { Tone } from "../../components/ui/tone.ts";
import { currentValue, type ChartBar } from "../chart-data.ts";
import { formatNumber, formatPrice } from "../desk/format.ts";
import { PRACTICE_COPY } from "../desk/freshness.ts";
import { buildChartSeries, type IndicatorId, type ServerSeries } from "../desk/workspace.ts";

// The Practice replay's left rail (owner, 2026-11-01): the popular indicators at the bar the server has revealed so far. On the intraday
// replay they are the server's own (`server`, ADR-0022): the number on the chart, in this rail and in the header comes from one payload. The
// replay always passes those rows. Only a call with no `server` computes from the bars with `buildChartSeries`, as the live workspace does (the
// swing Daily view that once had no rows is gone, ADR-0025). Nothing is read from the live Technicals endpoint: that describes today's market, not the replayed day.

const SET: ReadonlySet<IndicatorId> = new Set<IndicatorId>(["vwap", "ema9", "ema21", "rsi", "macd"]);

export const RSI_OVERBOUGHT = 70;
export const RSI_OVERSOLD = 30;

export type IndicatorRow = {
  id: string;
  name: string;
  value: string;
  /** One word that says what the value means ("Above", "Bullish", "Overbought"); empty when the value alone is the answer. */
  state: string;
  tone: Tone;
};
export type IndicatorGroup = { id: "momentum" | "trend"; title: string; rows: IndicatorRow[] };

const WARMING = "Warming up";
const MINUS = "−";

const signed = (value: number | null, digits = 2): string => {
  if (value === null) return "—";
  const fixed = Math.abs(value).toFixed(digits);
  return Number(fixed) === 0 ? fixed : `${value > 0 ? "+" : MINUS}${fixed}`;
};
const signTone = (value: number | null): Tone => (value === null || value === 0 ? "neutral" : value > 0 ? "up" : "down");

/** RSI reads as a state at the usual 70 / 30 lines; between them it names no side. */
export function rsiState(value: number | null): Pick<IndicatorRow, "state" | "tone"> {
  if (value === null) return { state: WARMING, tone: "neutral" };
  if (value >= RSI_OVERBOUGHT) return { state: "Overbought", tone: "warn" };
  if (value <= RSI_OVERSOLD) return { state: "Oversold", tone: "warn" };
  return { state: "Neutral", tone: "neutral" };
}

/** A line the price can sit above or below (VWAP, an EMA). */
function lineState(line: number | null, price: number | null): Pick<IndicatorRow, "state" | "tone"> {
  if (line === null || price === null) return { state: WARMING, tone: "neutral" };
  if (price > line) return { state: "Price above", tone: "up" };
  if (price < line) return { state: "Price below", tone: "down" };
  return { state: "Price at", tone: "neutral" };
}

/** The rail's note: the VWAP sentence only on the intraday views, where the rail has a VWAP row; the Daily view has none (D-203). */
export function indicatorsFootnote(interval: string): string {
  return interval === "1d" ? PRACTICE_COPY.indicatorsFootnoteDaily : PRACTICE_COPY.indicatorsFootnote;
}

/**
 * RSI (14) and MACD (12, 26, 9) first, then VWAP and the two EMAs against the last price. VWAP is intraday only, so the daily view
 * (`interval` "1d") leaves it out. A value that has not warmed up yet reads "—" and says so; nothing is filled in. `server` is the server's
 * rows laid on `bars` (`serverSeries`); left out, the values are computed from `bars` (no replay caller leaves it out).
 */
export function indicatorGroups(bars: readonly ChartBar[], interval: string, server?: ServerSeries): IndicatorGroup[] {
  // With the server's rows nothing is computed from the bars, so they are not copied (6,000 objects a new bar, D-206).
  const series = buildChartSeries(server ? (bars as Parameters<typeof buildChartSeries>[0]) : bars.map((bar) => ({ ...bar, v: bar.v ?? null, ext: bar.ext ?? false })), SET, interval, "stock", server);
  const price = bars.at(-1)?.c ?? null;
  const overlay = (id: string) => currentValue(series.overlays.find((item) => item.id === id)?.values ?? []);
  const pane = (paneId: string, seriesId: string) => currentValue(series.panes.find((item) => item.id === paneId)?.series.find((item) => item.id === seriesId)?.values ?? []);

  const rsi = pane("rsi", "rsi-line");
  const macd = pane("macd", "macd-line");
  const signal = pane("macd", "macd-signal");
  const histogram = pane("macd", "macd-histogram");
  const macdState: Pick<IndicatorRow, "state" | "tone"> =
    macd === null || signal === null ? { state: WARMING, tone: "neutral" } : macd > signal ? { state: "Bullish", tone: "up" } : macd < signal ? { state: "Bearish", tone: "down" } : { state: "Flat", tone: "neutral" };

  const line = (id: string, name: string, value: number | null): IndicatorRow => ({ id, name, value: formatPrice(value), ...lineState(value, price) });

  const trend: IndicatorRow[] = [
    ...(series.overlays.some((item) => item.id === "vwap") ? [line("vwap", "VWAP", overlay("vwap"))] : []),
    line("ema9", "EMA 9", overlay("ema9")),
    line("ema21", "EMA 21", overlay("ema21")),
  ];
  return [
    {
      id: "momentum",
      title: "Momentum",
      rows: [
        { id: "rsi", name: "RSI (14)", value: formatNumber(rsi, 1), ...rsiState(rsi) },
        { id: "macd", name: "MACD (12, 26, 9)", value: signed(macd), ...macdState },
        { id: "macd-signal", name: "Signal", value: signed(signal), state: "", tone: "neutral" },
        { id: "macd-histogram", name: "Histogram", value: signed(histogram), state: "", tone: signTone(histogram) },
      ],
    },
    { id: "trend", title: "Trend", rows: trend },
  ];
}
