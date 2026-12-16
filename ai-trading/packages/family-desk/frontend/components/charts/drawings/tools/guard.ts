import type { Anchor, Drawing } from "../../../../lib/drawings/model.ts";
import type { DrawingToolDef, Geometry, HandleSpec, PaintGeometry } from "./types.ts";

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/**
 * Calls into a registered tool, one drawing at a time, so a tool that throws or answers with NaN costs that drawing one frame and nothing else: it is skipped,
 * reported once per drawing id, and the chart's paint and the pointer layer go on. Every engine call into a tool goes through here (paint, hit, handles, a
 * grip's drag); a tool author needs no try/catch.
 */
export function createToolGuard(report: (drawing: Drawing, where: string, error: unknown) => void) {
  const seen = new Set<string>();
  const failed = (drawing: Drawing, where: string, error: unknown) => {
    if (seen.has(drawing.id)) return;
    seen.add(drawing.id);
    report(drawing, where, error);
  };
  return {
    /** Paints with the context's state kept: a throw restores it. False when the drawing was skipped. */
    paint(tool: DrawingToolDef, g: PaintGeometry, drawing: Drawing): boolean {
      g.ctx.save();
      try {
        tool.paint(g, drawing);
        return true;
      } catch (error) {
        failed(drawing, "paint", error);
        return false;
      } finally {
        g.ctx.restore();
      }
    },
    /** The distance, or null when the tool says none, throws or answers with a number that is not one. */
    hit(tool: DrawingToolDef, g: Geometry, drawing: Drawing, x: number, y: number): number | null {
      try {
        const distance = tool.hit(g, drawing, x, y);
        return finite(distance) ? distance : null;
      } catch (error) {
        failed(drawing, "hit", error);
        return null;
      }
    },
    /** The grips that sit at a real place; none when the tool throws. */
    handles(tool: DrawingToolDef, g: Geometry, drawing: Drawing): HandleSpec[] {
      try {
        return tool.handles(g, drawing).filter((handle) => finite(handle.x) && finite(handle.y));
      } catch (error) {
        failed(drawing, "handles", error);
        return [];
      }
    },
    /** The points a grip's drag makes, or null (keep the drawing as it is) when it throws or makes none or one that is not finite. */
    drag(handle: HandleSpec, drawing: Drawing, points: readonly Anchor[], to: Anchor): Anchor[] | null {
      try {
        const next = handle.drag(points, to);
        return next.length > 0 && next.every((point) => finite(point.t) && finite(point.p)) ? next : null;
      } catch (error) {
        failed(drawing, "drag", error);
        return null;
      }
    },
  };
}

/** The engine's guard: a failure is logged once per drawing id. */
export const toolGuard = createToolGuard((drawing, where, error) => console.error(`drawing tool "${drawing.kind}" failed in ${where} (drawing ${drawing.id}); it is skipped`, error));
