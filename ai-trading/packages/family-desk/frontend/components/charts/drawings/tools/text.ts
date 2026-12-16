import { chartPalette } from "../../../../lib/desk/chartPalette.ts";
import { pointHandle, within } from "../../../../lib/drawings/geometry.ts";
import { baseStyle } from "../../../../lib/drawings/model.ts";
import { DRAW_FONT } from "../../../../lib/drawings/tool.ts";
import type { DrawingToolDef } from "./types.ts";

const SIZE = 14;
const HALO = 3;

export const text: DrawingToolDef = {
  kind: "text",
  label: "Text",
  group: "annotations",
  order: 0,
  icon: ["M6 6h12", "M12 6v13", "M9 19h6"],
  points: 1,
  defaultStyle: baseStyle({ color: chartPalette.text, fontSize: SIZE }),
  editableText: true,
  paint(g, d) {
    const [at] = g.place(d.points) ?? [];
    if (!at || !d.text) return;
    const { ctx } = g;
    ctx.save();
    ctx.font = `${d.style.fontSize ?? SIZE}px ${DRAW_FONT}`;
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    // A ground-coloured halo keeps the text readable over candles.
    ctx.lineWidth = HALO;
    ctx.strokeStyle = chartPalette.ground;
    ctx.strokeText(d.text, at.x, at.y);
    ctx.fillStyle = d.style.color;
    ctx.fillText(d.text, at.x, at.y);
    ctx.restore();
  },
  hit(g, d, x, y) {
    const [at] = g.place(d.points) ?? [];
    if (!at || !d.text) return null;
    const size = g.measure(d.text, d.style.fontSize ?? SIZE);
    return within(Math.hypot(Math.max(at.x - x, 0, x - (at.x + size.width)), Math.max(at.y - y, 0, y - (at.y + size.height))));
  },
  handles(g, d) {
    const [at] = g.place(d.points) ?? [];
    return at && d.text ? [pointHandle(at, 0)] : [];
  },
};
