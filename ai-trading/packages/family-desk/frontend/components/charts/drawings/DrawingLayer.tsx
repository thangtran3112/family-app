"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { IChartApi, ISeriesApi, SeriesType, Time } from "lightweight-charts";
import { chartTime, timeKey, type ChartBar } from "@/lib/chart-data";
import { formatPrice } from "@/lib/desk/format";
import { farEnough, handleAt, moveBy, moved, pickTop, snapToBar, type Anchor, type Drawing, type Geometry, type HandleSpec, type Px } from "@/lib/drawings";
import { createGeometry } from "./chartGeometry";
import { DrawingPrimitive } from "./DrawingPrimitive";
import { DrawingToolbar } from "./DrawingToolbar";
import { StyleBar } from "./StyleBar";
import { TextEditor } from "./TextEditor";
import { toolOf } from "./tools/registry";
import { newDrawingId, type Drawings } from "./useDrawings";
import styles from "./drawings.module.css";

/** The chart and the price series the drawings hang on, as `MarketChart` reports them (`onSeriesReady`). */
export type DrawingHost = { chart: IChartApi; series: ISeriesApi<SeriesType, Time> };

/** Where the main pane is inside the chart area (px) and how big it is: what the floating UI is placed against. */
type PlotBox = { left: number; top: number; width: number; height: number };

/** The shape being drawn: the anchors so far, where the press began (a drag draws the second anchor), and for a path tool the last kept point. */
type Creation = { points: Anchor[]; press: Px | null; last: Px };
/** A drawing being moved or resized: the new points show until the pointer is released. */
type Edit = { original: Drawing; how: { move: Px } | { handle: HandleSpec }; now: Drawing | null };
type Editing = { drawing: Drawing; isNew: boolean; at: Px };

/** The style bar floats above the drawing (below it when there is no room), written straight to the element: a pan moves it on every paint. */
function placeStyleBar(element: HTMLElement, size: { width: number; height: number }, g: Geometry, points: readonly Anchor[]): void {
  const placed = g.place(points);
  if (!placed || placed.length === 0 || size.height === 0) return;
  const xs = placed.map((point) => point.x);
  const ys = placed.map((point) => point.y);
  const top = Math.min(...ys);
  const centre = (Math.min(...xs) + Math.max(...xs)) / 2;
  const x = Math.max(4, Math.min(g.plot.width - size.width - 4, centre - size.width / 2));
  const above = top - size.height - 12;
  const y = above >= 4 ? above : Math.min(g.plot.height - size.height - 4, Math.max(...ys) + 12);
  element.style.transform = `translate(${Math.round(x)}px, ${Math.round(Math.max(4, y))}px)`;
  element.style.visibility = "visible";
}

/**
 * Puts the drawings on a chart and takes the pointer while Draw is on. The drawings are a series primitive (`DrawingPrimitive`); the pointer is caught on the
 * chart's own element before the library sees it, but only when the press belongs to a drawing: with a tool a press draws, in Select mode a press on a drawing
 * (or on a grip of the selected one) picks or moves it, and a press on empty chart goes through, so it pans as it always did. With Draw off it holds no
 * listener at all. A tool declares its points: a click-and-click or a press-drag-release makes a shape (what a finger or a trackpad tap does too), and a path
 * tool collects every move while the button is down.
 */
export function DrawingLayer({ host, bars, drawings }: { host: DrawingHost | null; bars: ChartBar[]; drawings: Drawings }) {
  const { items, shown, on, selected, tool } = drawings;
  // The handlers below outlive a render: they read the newest props from here.
  const live = useRef({ bars, drawings });
  const draft = useRef<Drawing | null>(null);
  const edit = useRef<Edit | null>(null);
  const times = useRef<{ bars: ChartBar[]; keys: number[] } | null>(null);
  const primitive = useRef<DrawingPrimitive | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement | null>(null);
  const barSize = useRef({ width: 0, height: 0 });
  const [plot, setPlot] = useState<PlotBox | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const hidden = useRef<string | null>(null);
  const visibleRef = useRef<readonly Drawing[]>([]);

  // What the primitive paints: the drawings that are shown, in order, with the one being moved at its new place.
  const visible = useMemo(() => (shown ? items.filter((item) => !item.hidden && toolOf(item.kind) !== undefined) : []), [items, shown]);
  useEffect(() => {
    live.current = { bars, drawings };
  });
  // A repaint is asked for only when something drawn changed: not on every render (the crosshair re-renders the chart's parent on each move).
  useEffect(() => {
    visibleRef.current = visible;
    hidden.current = editing && !editing.isNew ? editing.drawing.id : null;
    primitive.current?.refresh();
  }, [bars, visible, selected, editing]);

  // The time of each bar, worked out when a drawing is on screen or a press needs it, and again only when the bars are not the same array.
  const keysOf = () => {
    const { bars: current } = live.current;
    if (times.current?.bars !== current) times.current = { bars: current, keys: current.map((bar) => timeKey(chartTime(bar.t))) };
    return times.current.keys;
  };

  // The main pane's place in the chart area: the toolbar and the style bar float against it. Read when the chart or the area changes size, not on a paint.
  useLayoutEffect(() => {
    if (!host || !root.current) return;
    const area = root.current;
    const measure = () => {
      const box = host.chart.chartElement().getBoundingClientRect();
      const origin = area.getBoundingClientRect();
      const next = { left: box.left - origin.left, top: box.top - origin.top, width: host.chart.timeScale().width(), height: host.chart.paneSize(0).height };
      setPlot((was) => (was && was.left === next.left && was.top === next.top && was.width === next.width && was.height === next.height ? was : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host.chart.chartElement());
    observer.observe(area);
    return () => observer.disconnect();
  }, [host]);

  useEffect(() => {
    if (!host) return;
    const drawn = new DrawingPrimitive({
      keys: keysOf,
      items: () => {
        const moving = edit.current?.now ?? null;
        const list = visibleRef.current;
        return moving || hidden.current ? list.filter((item) => item.id !== hidden.current).map((item) => (moving && item.id === moving.id ? moving : item)) : list;
      },
      draft: () => draft.current,
      gripped: () => {
        const { selected: picked } = live.current.drawings;
        return picked && !picked.locked && picked.id !== hidden.current ? (edit.current?.now ?? picked) : null;
      },
      formatPrice: (price) => formatPrice(price),
      painted: (g) => {
        // The pane's size can change with a new indicator pane; the area's own size change is caught by the observer.
        setPlot((was) => (was && (was.width !== g.plot.width || was.height !== g.plot.height) ? { ...was, width: g.plot.width, height: g.plot.height } : was));
        const picked = live.current.drawings.selected;
        if (bar.current && picked) placeStyleBar(bar.current, barSize.current, g, edit.current?.now?.points ?? picked.points);
      },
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

  // The style bar is measured when it mounts and whenever it changes size (a colour panel does not: it floats), and only then is it placed: its size decides which side of the drawing it goes.
  const bindBar = useCallback((element: HTMLDivElement | null) => {
    bar.current = element;
    if (!element) return;
    const read = () => {
      barSize.current = { width: element.offsetWidth, height: element.offsetHeight };
      primitive.current?.refresh();
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => {
      observer.disconnect();
      bar.current = null;
      barSize.current = { width: 0, height: 0 };
    };
  }, []);

  useEffect(() => {
    if (!host || !on) return;
    const { chart } = host;
    const element = chart.chartElement();
    const scale = chart.timeScale();
    const priorTouch = element.style.touchAction;
    element.style.touchAction = "none";

    const geometry = (): Geometry => createGeometry(host, keysOf(), { width: scale.width(), height: chart.paneSize(0).height }, (price) => formatPrice(price));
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
    // The anchor under a point: its bar's time and its price, or with the magnet on and a bar's open, high, low or close near, that bar and level.
    const anchorAt = (g: Geometry, at: Px): Anchor | null => {
      const t = g.time(at.x);
      const p = g.price(at.y);
      if (t === null || p === null) return null;
      if (!live.current.drawings.magnet) return { t, p };
      const logical = scale.coordinateToLogical(at.x);
      const index = logical === null ? -1 : Math.round(logical);
      const bar = live.current.bars[index];
      const x = bar ? g.x(keysOf()[index]!) : null;
      if (!bar || x === null) return { t, p };
      const levels = [bar.o, bar.h, bar.l, bar.c].flatMap((price) => {
        const y = price === null || !Number.isFinite(price) ? null : g.y(price);
        return y === null ? [] : [{ p: price as number, y }];
      });
      return snapToBar(at, { x, t: keysOf()[index]!, levels }) ?? { t, p };
    };
    const refresh = () => primitive.current?.refresh();
    const sketch = (kind: string, points: Anchor[]): Drawing | null => {
      const def = toolOf(kind);
      return def ? { id: "draft", kind, points, style: def.defaultStyle } : null;
    };

    let creation: Creation | null = null;
    let engaged = false; // this press belongs to the drawings: the chart must not see it
    const clear = () => {
      creation = null;
      draft.current = null;
      edit.current = null;
      refresh();
    };
    const reset = () => {
      clear();
      engaged = false;
    };
    const finish = (kind: string, points: Anchor[]) => {
      const def = toolOf(kind);
      clear();
      if (!def) return;
      const drawing: Drawing = { id: newDrawingId(), kind, points, style: { ...def.defaultStyle } };
      const { drawings: current } = live.current;
      if (def.editableText) {
        const [at] = geometry().place(points) ?? [];
        if (at) setEditing({ drawing: { ...drawing, text: "" }, isNew: true, at });
        return;
      }
      current.add(drawing);
      if (!current.keep) {
        current.setTool(null);
        current.select(drawing.id);
      }
    };
    /** Shows the shape from its anchors so far to the pointer; a shape of more points than that holds the pointer's anchor for the rest. */
    const preview = (kind: string, points: Anchor[], cursor: Anchor | null) => {
      const def = toolOf(kind);
      if (!def) return;
      const all = def.points === "path" || cursor === null ? points : [...points, ...Array.from({ length: def.points - points.length }, () => cursor)];
      draft.current = sketch(kind, def.points === "path" && cursor ? [...points, cursor] : all);
      refresh();
    };

    const onDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const at = inPlot(event.clientX, event.clientY, false);
      if (!at) return;
      // A text input in the middle of an edit takes its text from the press: it commits and the press goes on.
      if (document.activeElement instanceof HTMLInputElement && document.activeElement.dataset.drawingText) document.activeElement.blur();
      const { drawings: current } = live.current;
      const g = geometry();
      const def = current.tool ? toolOf(current.tool) : undefined;
      if (def) {
        const a = anchorAt(g, at);
        if (!a) return;
        engaged = true;
        event.stopImmediatePropagation();
        if (creation && def.points !== "path") {
          creation.points.push(a);
          creation.press = null;
          if (creation.points.length === def.points) finish(def.kind, creation.points);
          else preview(def.kind, creation.points, a);
        } else if (def.points === 1) {
          finish(def.kind, [a]);
        } else {
          creation = { points: [a], press: at, last: at };
          preview(def.kind, creation.points, a);
        }
        return;
      }
      // Select mode: a grip of the selected drawing, else the drawing under the press; empty chart is left to the chart.
      const picked = current.selected;
      const pickedDef = picked && !picked.locked ? toolOf(picked.kind) : undefined;
      const grip = picked && pickedDef ? handleAt(pickedDef.handles(g, picked), at) : null;
      if (picked && grip) {
        engaged = true;
        event.stopImmediatePropagation();
        edit.current = { original: picked, how: { handle: grip }, now: null };
        return;
      }
      const hit = shownNow() ? pickTop(visibleRef.current, (drawing) => toolOf(drawing.kind)?.hit(g, drawing, at.x, at.y) ?? null) : null;
      current.select(hit?.id ?? null);
      if (!hit) return;
      engaged = true;
      event.stopImmediatePropagation();
      if (!hit.locked) edit.current = { original: hit, how: { move: at }, now: null };
    };
    const shownNow = () => live.current.drawings.shown;

    const onMove = (event: PointerEvent) => {
      const g = geometry();
      const at = inPlot(event.clientX, event.clientY, true)!;
      if (creation) {
        const def = toolOf(live.current.drawings.tool ?? "");
        if (!def) return;
        if (def.points === "path") {
          if (!creation.press || !farEnough(creation.last, at)) return;
          const a = anchorAt(g, at);
          if (!a) return;
          creation.points.push(a);
          creation.last = at;
          preview(def.kind, creation.points, null);
        } else {
          preview(def.kind, creation.points, anchorAt(g, at));
        }
        return;
      }
      const current = edit.current;
      if (!current) return;
      const origin = "move" in current.how ? current.how.move : null;
      if (current.now === null && origin && !moved(origin, at)) return;
      let points: Anchor[] | null;
      if ("move" in current.how) {
        points = moveBy(g, current.original.points, at.x - current.how.move.x, at.y - current.how.move.y);
      } else {
        const to = anchorAt(g, at);
        points = to && current.how.handle.drag(current.original.points, to);
      }
      if (!points) return;
      current.now = { ...current.original, points };
      refresh();
    };
    const onUp = (event: PointerEvent) => {
      if (creation) {
        const def = toolOf(live.current.drawings.tool ?? "");
        const press = creation.press;
        if (!def) return reset();
        if (def.points === "path") {
          const points = creation.points;
          if (points.length >= 2) finish(def.kind, points);
          else reset();
        } else if (press) {
          const at = inPlot(event.clientX, event.clientY, true)!;
          const b = anchorAt(geometry(), at);
          creation.press = null;
          if (b && moved(press, at)) {
            creation.points.push(b);
            if (creation.points.length === def.points) finish(def.kind, creation.points);
          }
        }
        engaged = false;
        return;
      }
      const current = edit.current;
      if (current?.now) {
        const { points } = current.now;
        edit.current = null;
        live.current.drawings.update(current.original.id, (drawing) => ({ ...drawing, points }));
      }
      edit.current = null;
      engaged = false;
      refresh();
    };
    // The library listens for mouse and touch events as well as pointer events: none of them may start a pan or a pinch from a press the drawings took.
    const block = (event: Event) => {
      if (!engaged) return;
      event.stopImmediatePropagation();
      if (event.cancelable) event.preventDefault();
    };
    const onDouble = (event: MouseEvent) => {
      const at = inPlot(event.clientX, event.clientY, false);
      if (!at || live.current.drawings.tool || !shownNow()) return;
      const g = geometry();
      const hit = pickTop(visibleRef.current, (drawing) => toolOf(drawing.kind)?.hit(g, drawing, at.x, at.y) ?? null);
      if (!hit || hit.locked || !toolOf(hit.kind)?.editableText) return;
      event.stopImmediatePropagation();
      const [place] = g.place(hit.points) ?? [];
      if (place) setEditing({ drawing: hit, isNew: false, at: place });
    };
    // Escape cancels the shape being drawn or moved; with none, it leaves Draw. Listening in the bubble phase after the screen's own handlers, a form or
    // popover that took the key (it calls `preventDefault`) keeps it and Draw stays on; a key nobody took leaves full screen and Draw on the same press.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.activeElement?.closest('[role="dialog"]')) return;
      if (creation || edit.current) {
        event.preventDefault();
        reset();
        return;
      }
      live.current.drawings.setOn(false);
    };

    live.current.drawings.nudge.current = (points) => moveBy(geometry(), points, 18, 18) ?? points;
    element.addEventListener("pointerdown", onDown, true);
    element.addEventListener("mousedown", block, true);
    element.addEventListener("touchstart", block, { capture: true, passive: false });
    element.addEventListener("dblclick", onDouble, true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", reset);
    document.addEventListener("keydown", onKey);
    const nudge = live.current.drawings.nudge;
    return () => {
      element.removeEventListener("pointerdown", onDown, true);
      element.removeEventListener("mousedown", block, true);
      element.removeEventListener("touchstart", block, true);
      element.removeEventListener("dblclick", onDouble, true);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", reset);
      document.removeEventListener("keydown", onKey);
      element.style.touchAction = priorTouch;
      nudge.current = null;
      reset();
    };
    // `keysOf` and `shownNow` read only refs; the handlers read the newest drawings from `live`.
  }, [host, on, tool]);

  const finishEditing = (text: string | null) => {
    const current = editing;
    setEditing(null);
    if (!current || text === null) return;
    const { drawings: d } = live.current;
    const value = text.trim();
    if (current.isNew) {
      if (value) {
        d.add({ ...current.drawing, text: value });
        if (!d.keep) {
          d.setTool(null);
          d.select(current.drawing.id);
        }
      }
    } else if (value) d.update(current.drawing.id, (drawing) => ({ ...drawing, text: value }));
    else d.remove(current.drawing.id);
  };

  return (
    <div ref={root} className={styles.overlay} data-testid="drawing-overlay">
      {on && plot && (
        <div className={styles.plot} style={{ left: plot.left, top: plot.top, width: plot.width, height: plot.height }}>
          <DrawingToolbar drawings={drawings} plot={plot} />
          {selected && !editing && (
            <div ref={bindBar} key={selected.id} className={styles.styleBarSlot} style={{ visibility: "hidden" }}>
              <StyleBar drawing={selected} drawings={drawings} />
            </div>
          )}
          {editing && <TextEditor drawing={editing.drawing} at={editing.at} onDone={finishEditing} />}
        </div>
      )}
    </div>
  );
}
