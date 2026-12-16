import type { Anchor, Drawing, DrawingStyle } from "./model.ts";

// The contract between the drawing engine and a drawing tool. A tool is pure geometry: it never imports the chart or React state; the engine hands it a
// `PaintGeometry` (to paint) or a `Geometry` (to hit-test and place handles) and takes back pixels, distances and anchors.

export type Px = { x: number; y: number };
export const TOOL_GROUPS = ["lines", "fib", "shapes", "annotations", "measure"] as const;
export type ToolGroup = (typeof TOOL_GROUPS)[number];
export const TOOL_GROUP_LABELS: Record<ToolGroup, string> = { lines: "Lines", fib: "Fibonacci", shapes: "Shapes", annotations: "Annotations", measure: "Measure" };
/** The font a tool paints text in, and `measure` measures in. */
export const DRAW_FONT = "Inter, system-ui, sans-serif";

/** What a tool may ask of the chart: anchors to pixels and back (media space: the plot's top left is 0,0), the plot's size and the pixel width of one bar. */
export type Geometry = {
  plot: { width: number; height: number };
  /** Pixels one bar is wide. */
  barStep: number;
  /** The x of a time, or null while the chart cannot place it. */
  x(t: number): number | null;
  y(p: number): number | null;
  /** The time of the bar nearest an x (right of the newest bar it continues at the bar step), or null with no bars. */
  time(x: number): number | null;
  price(y: number): number | null;
  /** Every point in pixels, or null when any of them cannot be placed. */
  place(points: readonly Anchor[]): Px[] | null;
  /** The size in px of `text` painted at `fontSize` in `DRAW_FONT`. */
  measure(text: string, fontSize: number): { width: number; height: number };
  formatPrice(price: number): string;
};

/** A `Geometry` that also paints: the 2D context (media space) and the style helpers, which set the context from a drawing's style. */
export type PaintGeometry = Geometry & {
  ctx: CanvasRenderingContext2D;
  /** Sets line colour, width and dash from the style. */
  stroke(style: DrawingStyle): void;
  /** Sets the fill colour (the style's `fill`, else its colour) at the style's `fillOpacity` (default 0.12). */
  fill(style: DrawingStyle): void;
};

/** A grip on a selected drawing: where it sits (px) and how dragging it changes the points. `drag` returns the new points given the pointer's anchor. */
export type HandleSpec = { x: number; y: number; drag(points: readonly Anchor[], to: Anchor): Anchor[] };

export interface DrawingToolDef {
  /** Stored in `Drawing.kind`: never rename one. */
  kind: string;
  label: string;
  group: ToolGroup;
  /** Position in its group's flyout (default 0; ties by kind). */
  order?: number;
  /** Small inline SVG: path data in a 24 x 24 box, stroked with the current colour. */
  icon: readonly string[];
  /** The points a shape needs (click-click or press-drag-release), or "path" to collect every pointer move while the button is down (freehand). */
  points: number | "path";
  defaultStyle: DrawingStyle;
  /** The style bar offers these: the fill colour and opacity, and extend left and right. A tool with `editableText` gets the text size. */
  fills?: boolean;
  extends?: boolean;
  /** Click places it, and a small input edits its `text`; a double-click edits it again. */
  editableText?: boolean;
  paint(g: PaintGeometry, d: Drawing): void;
  /** Distance in px from (x, y) to the drawing, or null when farther than `HIT_TOLERANCE`. */
  hit(g: Geometry, d: Drawing, x: number, y: number): number | null;
  handles(g: Geometry, d: Drawing): HandleSpec[];
}
