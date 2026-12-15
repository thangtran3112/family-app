import type { IChartApiBase, ISeriesApi, Logical, SeriesType, Time } from "lightweight-charts";
import { barX, logicalToTime, timeToLogical } from "../../../lib/drawings/time.ts";
import { DRAW_FONT, type Geometry, type PaintGeometry } from "../../../lib/drawings/tool.ts";
import type { DrawingStyle } from "../../../lib/drawings/model.ts";

/** The chart and the price series the drawings hang on. */
export type GeometryHost = { chart: IChartApiBase<Time>; series: ISeriesApi<SeriesType, Time> };

const DASHES = { solid: [] as number[], dashed: [6, 4], dotted: [2, 3] } as const;
/** A fill painted without an opacity of its own. */
const FILL_OPACITY = 0.12;

let scratch: CanvasRenderingContext2D | null = null;
/** Text is measured on one off-screen canvas: a hit test has no paint context. */
function measure(text: string, fontSize: number): { width: number; height: number } {
  scratch ??= document.createElement("canvas").getContext("2d");
  if (!scratch) return { width: text.length * fontSize * 0.6, height: fontSize * 1.2 };
  scratch.font = `${fontSize}px ${DRAW_FONT}`;
  return { width: scratch.measureText(text).width, height: fontSize * 1.2 };
}

/**
 * The chart as a drawing tool sees it: anchors to pixels and back, in the plot's own space (its top left is 0,0). `keys` is the epoch second of each bar,
 * `plot` the main pane's size in px. Built when it is needed (a paint, a press), never kept: a pan or a new bar would make it stale.
 */
export function createGeometry(host: GeometryHost, keys: readonly number[], plot: { width: number; height: number }, formatPrice: (price: number) => string): Geometry {
  const scale = host.chart.timeScale();
  const x = (t: number): number | null => {
    const logical = timeToLogical(keys, t);
    return logical === null ? null : barX(logical, (index) => scale.logicalToCoordinate(index as Logical) as number | null);
  };
  const y = (p: number): number | null => host.series.priceToCoordinate(p) as number | null;
  return {
    plot,
    barStep: scale.options().barSpacing,
    x,
    y,
    time: (px) => {
      const logical = scale.coordinateToLogical(px);
      return logical === null ? null : logicalToTime(keys, logical);
    },
    price: (py) => host.series.coordinateToPrice(py),
    place: (points) => {
      const placed = [];
      for (const point of points) {
        const px = x(point.t);
        const py = y(point.p);
        if (px === null || py === null) return null;
        placed.push({ x: px, y: py });
      }
      return placed;
    },
    measure,
    formatPrice,
  };
}

/** The geometry with a paint context and the style helpers. Every helper sets the whole of what it touches, so a tool may call them in any order. */
export function paintGeometry(base: Geometry, ctx: CanvasRenderingContext2D): PaintGeometry {
  return {
    ...base,
    ctx,
    stroke(style: DrawingStyle) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = style.color;
      ctx.lineWidth = style.width;
      ctx.lineCap = style.dash === "dotted" ? "round" : "butt";
      ctx.setLineDash(DASHES[style.dash].map((length) => length * (style.dash === "dotted" ? 1 : Math.max(1, style.width / 2))));
    },
    fill(style: DrawingStyle) {
      ctx.fillStyle = style.fill ?? style.color;
      ctx.globalAlpha = style.fillOpacity ?? FILL_OPACITY;
    },
  };
}
