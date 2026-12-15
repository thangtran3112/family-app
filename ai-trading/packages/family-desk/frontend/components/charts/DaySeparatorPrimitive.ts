import type { IChartApiBase, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, Logical, SeriesAttachedParameter, Time } from "lightweight-charts";
import { chartPalette } from "@/lib/desk/chartPalette";
import { chartTime, formatEtDate, timeKey, type ChartBar } from "@/lib/chart-data";

/** What the primitive draws, read when the chart paints. */
export type DaySeparatorFeed = {
  bars(): readonly ChartBar[];
  /** Index of the first bar of each new New York day (`dayBoundaries`). */
  at(): readonly number[];
  /** Told what the last paint drew: each separator's bar index and the text of its chip (null when the chip was left out). */
  drawn(shown: readonly DrawnSeparator[]): void;
};

export type DrawnSeparator = { index: number; chip: string | null };

type Target = Parameters<IPrimitivePaneRenderer["draw"]>[0];

// A hairline in the grid's own colour would vanish where it meets a grid line: the faint muted is the chart's reference-line colour.
const LINE = chartPalette.mutedFaint;
const CHIP_TEXT = chartPalette.muted;
const CHIP_FONT = "11px Inter, system-ui, sans-serif";
const CHIP_PAD = 3;
const CHIP_TOP = 2;
const CHIP_HEIGHT = 16;
/** A chip is left out when the next separator is closer than its own width plus this: the two would print over each other (about 50 px for "Dec 10", the 56 the chart asks for). */
const CHIP_GAP = 8;

/** The first index in `at` that is at least `value` (`at` is ascending). */
function lowerBound(at: readonly number[], value: number): number {
  let low = 0;
  let high = at.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (at[mid]! < value) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * The New York day changes of an intraday chart as a series primitive: a full-height hairline at the first bar of each new day and a date chip at the top
 * of the pane. The library's own day ticks come from the UTC date and can leave the new day without a date; this is drawn from the bars, whatever the
 * axis prints. It paints in the main pane, over the series (the session shading is an opaque full-height histogram that would hide it), on every redraw from bar index to pixel (only the separators in view), takes no pointer events and is not part
 * of the page's accessibility tree: it is canvas.
 */
export class DaySeparatorPrimitive implements ISeriesPrimitive<Time> {
  private param: SeriesAttachedParameter<Time> | null = null;
  private readonly views: readonly IPrimitivePaneView[];

  constructor(private readonly feed: DaySeparatorFeed) {
    this.views = [{ zOrder: () => "top", renderer: () => new Renderer(this, this.feed) }];
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this.param = param;
  }

  detached(): void {
    this.param = null;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views;
  }

  /** Paints again now (the boundaries changed). */
  refresh(): void {
    this.param?.requestUpdate();
  }

  scale() {
    return this.param ? (this.param.chart as IChartApiBase<Time>).timeScale() : null;
  }

  /** "Dec 12" for the bar at `index`. */
  label(index: number): string {
    const bar = this.feed.bars()[index];
    return bar ? formatEtDate(timeKey(chartTime(bar.t))) : "";
  }
}

class Renderer implements IPrimitivePaneRenderer {
  constructor(private readonly owner: DaySeparatorPrimitive, private readonly feed: DaySeparatorFeed) {}

  draw(target: Target): void {
    const scale = this.owner.scale();
    const at = this.feed.at();
    const range = scale?.getVisibleLogicalRange();
    if (!scale || !range || at.length === 0) {
      this.feed.drawn([]);
      return;
    }
    // Only the separators between the edges of the view (one beyond each, so the chip's gap rule can look at the next).
    const first = lowerBound(at, Math.floor(range.from));
    const x = (index: number) => scale.logicalToCoordinate(index as Logical);
    const shown: DrawnSeparator[] = [];
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      context.save();
      context.font = CHIP_FONT;
      context.textBaseline = "middle";
      for (let k = first; k < at.length && at[k]! <= Math.ceil(range.to); k++) {
        const left = x(at[k]!);
        if (left === null || left < 0 || left > mediaSize.width) continue;
        const line = Math.round(left) + 0.5;
        context.fillStyle = LINE;
        context.fillRect(line - 0.5, 0, 1, mediaSize.height);
        const entry: DrawnSeparator = { index: at[k]!, chip: null };
        shown.push(entry);
        const next = at[k + 1] === undefined ? null : x(at[k + 1]!);
        const text = this.owner.label(at[k]!);
        const width = context.measureText(text).width + CHIP_PAD * 2;
        if (text === "" || (next !== null && next - left < width + CHIP_GAP) || line + 1 + width > mediaSize.width) continue;
        context.fillStyle = chartPalette.ground;
        context.fillRect(line + 1, CHIP_TOP, width, CHIP_HEIGHT);
        context.fillStyle = CHIP_TEXT;
        context.fillText(text, line + 1 + CHIP_PAD, CHIP_TOP + CHIP_HEIGHT / 2 + 0.5);
        entry.chip = text;
      }
      context.restore();
    });
    this.feed.drawn(shown);
  }
}
