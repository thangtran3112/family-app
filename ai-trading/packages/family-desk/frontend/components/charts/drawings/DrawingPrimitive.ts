import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, IChartApiBase, Logical, SeriesAttachedParameter, SeriesType, Time } from "lightweight-charts";
import { chartPalette } from "@/lib/desk/chartPalette";
import { barX, timeToLogical, type Drawing, type Placed } from "@/lib/drawings";

/** What the primitive draws, read when the chart paints: the drawings that are shown, the one being drawn, and the time of each bar (the chart's own clock is not asked). */
export type DrawingFeed = {
  keys(): readonly number[];
  items(): readonly Drawing[];
  draft(): Drawing | null;
};

type Target = Parameters<IPrimitivePaneRenderer["draw"]>[0];

// A sketch, not a mark: one thin solid line in the muted grey, small dots on its corners, no text and no price tag on the axis (a level is dashed and a
// Practice mark is amber or a bell). The rectangle's fill is the same grey at a low alpha.
const LINE = chartPalette.muted;
const WIDTH = 1;
const DOT = 2.5;
const FILL_ALPHA = 0.12;
const DASH = [4, 3];

/**
 * The drawings as a series primitive: attached to the price series, it paints in the main pane on every chart redraw, from the anchors' (time, price)
 * to pixels, so a drawing follows pan, zoom, a resize and a new bar with nothing to keep in step. With no drawing to show it paints nothing and measures nothing.
 */
export class DrawingPrimitive implements ISeriesPrimitive<Time> {
  private param: SeriesAttachedParameter<Time> | null = null;
  private readonly views: readonly IPrimitivePaneView[];

  constructor(private readonly feed: DrawingFeed) {
    this.views = [{ zOrder: () => "top", renderer: () => (this.feed.items().length === 0 && this.feed.draft() === null ? null : new Renderer(this, this.feed)) }];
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

  /** Paints again now (a drawing was added, removed, hidden or is being drawn). */
  refresh(): void {
    this.param?.requestUpdate();
  }

  /** Where a drawing's corners are on screen, or null while the chart cannot place them (no bars, no price scale yet). */
  place(drawing: Drawing): Placed | null {
    const param = this.param;
    if (!param) return null;
    const keys = this.feed.keys();
    const scale = (param.chart as IChartApiBase<Time>).timeScale();
    const series = param.series as ISeriesApi<SeriesType, Time>;
    const corner = (anchor: { t: number; p: number }) => {
      const logical = timeToLogical(keys, anchor.t);
      const x = logical === null ? null : barX(logical, (index) => scale.logicalToCoordinate(index as Logical) as number | null);
      const y = series.priceToCoordinate(anchor.p);
      return x === null || y === null ? null : { x: x as number, y: y as number };
    };
    const a = corner(drawing.a);
    const b = corner(drawing.b);
    return a && b ? { a, b } : null;
  }
}

class Renderer implements IPrimitivePaneRenderer {
  constructor(private readonly owner: DrawingPrimitive, private readonly feed: DrawingFeed) {}

  draw(target: Target): void {
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const paint = (drawing: Drawing, dashed: boolean) => {
        const placed = this.owner.place(drawing);
        if (!placed) return;
        const { a, b } = placed;
        context.save();
        context.strokeStyle = LINE;
        context.fillStyle = LINE;
        context.lineWidth = WIDTH;
        context.setLineDash(dashed ? DASH : []);
        context.beginPath();
        if (drawing.kind === "hline") {
          context.moveTo(0, a.y);
          context.lineTo(mediaSize.width, a.y);
          context.stroke();
        } else if (drawing.kind === "trend") {
          context.moveTo(a.x, a.y);
          context.lineTo(b.x, b.y);
          context.stroke();
        } else {
          context.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
          context.stroke();
          context.globalAlpha = FILL_ALPHA;
          context.fill();
        }
        context.restore();
        if (drawing.kind === "hline") return;
        context.save();
        context.fillStyle = LINE;
        for (const corner of [a, b]) {
          context.beginPath();
          context.arc(corner.x, corner.y, DOT, 0, Math.PI * 2);
          context.fill();
        }
        context.restore();
      };
      for (const drawing of this.feed.items()) paint(drawing, false);
      const draft = this.feed.draft();
      if (draft) paint(draft, true);
    });
  }
}
