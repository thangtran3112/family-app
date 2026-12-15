"use client";

import { useEffect, useRef } from "react";
import type { IChartApi, ISeriesApi, SeriesType, Time } from "lightweight-charts";
import { chartTime, timeKey, type ChartBar } from "@/lib/chart-data";
import { logicalToTime, makeDrawing, moved, pickDrawing, type Anchor, type Drawing, type Px } from "@/lib/drawings";
import { DrawingPrimitive } from "./DrawingPrimitive";
import type { Drawings } from "./useDrawings";

/** The chart and the price series the drawings hang on, as `MarketChart` reports them (`onSeriesReady`). */
export type DrawingHost = { chart: IChartApi; series: ISeriesApi<SeriesType, Time> };

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/**
 * Puts the drawings on a chart and takes the pointer while Draw is on. It renders nothing itself: the drawings are a series primitive (`DrawingPrimitive`),
 * and the pointer is caught on the chart's own element before the library sees it, so a drag in the plot makes a shape and does not pan. With Draw off it
 * holds no listener at all, and the chart pans and zooms as it always did. A drag from the press to the release makes the shape; a click-and-click does too
 * (the first click is one corner, the second the other), which is what a finger or a trackpad tap does.
 */
export function DrawingLayer({ host, bars, drawings }: { host: DrawingHost | null; bars: ChartBar[]; drawings: Drawings }) {
  const { items, shown, on, tool, add, remove, setOn } = drawings;
  // The handlers below outlive a render: they read the newest props from here.
  const live = useRef({ bars, items, shown, tool, add, remove, setOn });
  const draft = useRef<Drawing | null>(null);
  const times = useRef<{ bars: ChartBar[]; keys: number[] } | null>(null);
  const primitive = useRef<DrawingPrimitive | null>(null);

  useEffect(() => {
    live.current = { bars, items, shown, tool, add, remove, setOn };
    primitive.current?.refresh();
  }, [bars, items, shown, tool, add, remove, setOn]);

  // The time of each bar, worked out when a drawing is on screen or a press needs it, and again only when the bars are not the same array.
  const keysOf = () => {
    const { bars: current } = live.current;
    if (times.current?.bars !== current) times.current = { bars: current, keys: current.map((bar) => timeKey(chartTime(bar.t))) };
    return times.current.keys;
  };

  useEffect(() => {
    if (!host) return;
    const drawn = new DrawingPrimitive({
      keys: keysOf,
      items: () => (live.current.shown ? live.current.items : []),
      draft: () => draft.current,
    });
    host.series.attachPrimitive(drawn);
    primitive.current = drawn;
    return () => {
      primitive.current = null;
      try {
        host.series.detachPrimitive(drawn);
      } catch {
        // the series went first (a chart-type change), and took its primitives with it
      }
    };
  // `keysOf` reads only refs.
  }, [host]);

  useEffect(() => {
    if (!host || !on) return;
    const { chart, series } = host;
    const element = chart.chartElement();
    const scale = chart.timeScale();
    const priorTouch = element.style.touchAction;
    element.style.touchAction = "none";

    // A point in the plot (the main pane, left of the price axis), or null on the axes and the indicator panes, which keep their own behaviour.
    const inPlot = (clientX: number, clientY: number, clamp: boolean): Px | null => {
      const box = element.getBoundingClientRect();
      const width = scale.width();
      const height = chart.paneSize(0).height;
      let x = clientX - box.left;
      let y = clientY - box.top;
      if (clamp) {
        x = Math.max(0, Math.min(width, x));
        y = Math.max(0, Math.min(height, y));
      }
      return x < 0 || y < 0 || x > width || y > height ? null : { x, y };
    };
    const anchorAt = (at: Px): Anchor | null => {
      const logical = scale.coordinateToLogical(at.x);
      const t = logical === null ? null : logicalToTime(keysOf(), logical);
      const p = series.coordinateToPrice(at.y);
      return t === null || p === null ? null : { t, p };
    };
    const refresh = () => primitive.current?.refresh();
    const kind = () => (live.current.tool === "erase" ? null : live.current.tool);

    let drag: { a: Anchor; from: Px } | null = null;
    let pending: Anchor | null = null; // the first corner of a click-and-click shape
    const reset = () => {
      drag = null;
      pending = null;
      draft.current = null;
      refresh();
    };
    const finish = (a: Anchor, b: Anchor) => {
      const shape = kind();
      reset();
      if (shape) live.current.add(makeDrawing(newId(), shape, a, b));
    };

    const onDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const at = inPlot(event.clientX, event.clientY, false);
      if (!at) return;
      event.stopImmediatePropagation();
      if (live.current.tool === "erase") {
        const hit = pickDrawing(live.current.items, (drawing) => primitive.current?.place(drawing) ?? null, at);
        if (hit) live.current.remove(hit.id);
        return;
      }
      const a = anchorAt(at);
      if (!a) return;
      if (live.current.tool === "hline" || pending) {
        finish(pending ?? a, a);
        return;
      }
      drag = { a, from: at };
      draft.current = makeDrawing("draft", live.current.tool, a, a);
      refresh();
    };
    const onMove = (event: PointerEvent) => {
      const from = drag?.a ?? pending;
      const shape = kind();
      if (!from || !shape) return;
      const b = anchorAt(inPlot(event.clientX, event.clientY, true)!);
      if (!b) return;
      draft.current = makeDrawing("draft", shape, from, b);
      refresh();
    };
    const onUp = (event: PointerEvent) => {
      if (!drag) return;
      const { a, from } = drag;
      const at = inPlot(event.clientX, event.clientY, true)!;
      const b = anchorAt(at);
      drag = null;
      if (b && moved(from, at)) finish(a, b);
      else pending = a; // a click: the next click is the other corner
    };
    // The library listens for mouse and touch events as well as pointer events: none of them may start a pan or a pinch in the plot.
    const block = (event: Event) => {
      const touch = (event as TouchEvent).touches?.[0] ?? (event as MouseEvent);
      if (inPlot(touch.clientX, touch.clientY, false)) {
        event.stopImmediatePropagation();
        if (event.cancelable) event.preventDefault();
      }
    };
    // Escape leaves Draw, and only that: it is not swallowed. Listening in the bubble phase after the screen's own handlers, a form or popover that took the
    // key (it calls `preventDefault`) keeps it and Draw stays on; a key nobody took leaves full screen and Draw on the same press, as full screen alone does.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.activeElement?.closest('[role="dialog"]')) return;
      live.current.setOn(false);
    };

    element.addEventListener("pointerdown", onDown, true);
    element.addEventListener("mousedown", block, true);
    element.addEventListener("touchstart", block, { capture: true, passive: false });
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", reset);
    document.addEventListener("keydown", onKey);
    return () => {
      element.removeEventListener("pointerdown", onDown, true);
      element.removeEventListener("mousedown", block, true);
      element.removeEventListener("touchstart", block, true);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", reset);
      document.removeEventListener("keydown", onKey);
      element.style.touchAction = priorTouch;
      reset();
    };
  // `keysOf` reads only refs.
  }, [host, on, tool]);

  return null;
}
