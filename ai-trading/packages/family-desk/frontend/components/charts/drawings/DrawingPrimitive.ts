import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, IChartApiBase, SeriesAttachedParameter, SeriesType, Time } from "lightweight-charts";
import { chartPalette } from "@/lib/desk/chartPalette";
import type { Drawing } from "@/lib/drawings";
import type { Geometry } from "@/lib/drawings";
import { createGeometry, paintGeometry } from "./chartGeometry";
import { toolGuard } from "./tools/guard";
import { toolOf } from "./tools/registry";

/** What the primitive draws, read when the chart paints. */
export type DrawingFeed = {
  /** The time of each bar (the chart's own clock is not asked). */
  keys(): readonly number[];
  /** The drawings to paint, in order (the layer has already left out what is not shown). */
  items(): readonly Drawing[];
  /** The shape being drawn. */
  draft(): Drawing | null;
  /** The drawing whose grips are painted: null for none, and for one that is locked. */
  gripped(): Drawing | null;
  formatPrice(price: number): string;
  /** Told after each paint with the geometry it used, so the layer can place what floats over the plot (the style bar) without asking the chart again. */
  painted(g: Geometry): void;
};

type Target = Parameters<IPrimitivePaneRenderer["draw"]>[0];

const HANDLE_RADIUS = 4;

/**
 * The drawings as a series primitive: attached to the price series, it paints in the main pane on every chart redraw, from each drawing's anchors (time,
 * price) to pixels through its tool, so a drawing follows pan, zoom, a resize and a new bar with nothing to keep in step. With nothing to show it paints
 * nothing and measures nothing. A redraw happens on a visible-range change and a new bar only; a frame's work is the drawings on screen, at most 300.
 */
export class DrawingPrimitive implements ISeriesPrimitive<Time> {
  private param: SeriesAttachedParameter<Time> | null = null;
  private readonly views: readonly IPrimitivePaneView[];

  constructor(private readonly feed: DrawingFeed) {
    this.views = [{ zOrder: () => "top", renderer: () => (this.feed.items().length === 0 && this.feed.draft() === null ? null : new Renderer(this.param, this.feed)) }];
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

  /** Paints again now (a drawing was added, removed, hidden, selected or is being drawn). */
  refresh(): void {
    this.param?.requestUpdate();
  }
}

class Renderer implements IPrimitivePaneRenderer {
  constructor(private readonly param: SeriesAttachedParameter<Time> | null, private readonly feed: DrawingFeed) {}

  draw(target: Target): void {
    const param = this.param;
    if (!param) return;
    const host = { chart: param.chart as IChartApiBase<Time>, series: param.series as ISeriesApi<SeriesType, Time> };
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const base = createGeometry(host, this.feed.keys(), mediaSize, this.feed.formatPrice);
      const g = paintGeometry(base, context);
      const paint = (drawing: Drawing) => {
        const tool = toolOf(drawing.kind);
        if (!tool) return;
        toolGuard.paint(tool, g, drawing);
      };
      for (const drawing of this.feed.items()) paint(drawing);
      const draft = this.feed.draft();
      if (draft) paint(draft);
      const gripped = this.feed.gripped();
      const tool = gripped && toolOf(gripped.kind);
      if (gripped && tool) {
        context.save();
        context.setLineDash([]);
        context.lineWidth = 1.5;
        context.strokeStyle = chartPalette.text;
        context.fillStyle = chartPalette.ground;
        for (const handle of toolGuard.handles(tool, g, gripped)) {
          context.beginPath();
          context.arc(handle.x, handle.y, HANDLE_RADIUS, 0, Math.PI * 2);
          context.fill();
          context.stroke();
        }
        context.restore();
      }
      this.feed.painted(base);
    });
  }
}
