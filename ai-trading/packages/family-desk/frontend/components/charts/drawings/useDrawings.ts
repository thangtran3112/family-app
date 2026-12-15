"use client";

import { useCallback, useRef, useState } from "react";
import { addDrawing, readDrawings, removeDrawing, writeDrawings, type Drawing, type DrawingTool, type DrawingsState } from "@/lib/drawings";

export type Drawings = {
  items: readonly Drawing[];
  /** Drawings are on screen (the Show toggle). They are hidden, never deleted, when it is off. */
  shown: boolean;
  /** Draw mode: a pointer drag on the chart makes a shape instead of panning. */
  on: boolean;
  tool: DrawingTool;
  setOn(on: boolean): void;
  setTool(tool: DrawingTool): void;
  setShown(shown: boolean): void;
  add(drawing: Drawing): void;
  remove(id: string): void;
  clear(): void;
};

/**
 * One lane's drawings (`key`, see `drawingsKey`): read once from this browser's storage, written on every change. Draw mode and the tool are screen
 * state, not stored: a reload comes back with the drawings and with Draw off, the chart panning as usual.
 */
export function useDrawings(key: string): Drawings {
  const [state, setState] = useState<DrawingsState>(() => readDrawings(window.localStorage, key));
  const latest = useRef(state);
  const [on, setOnState] = useState(false);
  const [tool, setTool] = useState<DrawingTool>("trend");
  const apply = useCallback((next: DrawingsState) => {
    latest.current = next;
    setState(next);
    writeDrawings(window.localStorage, key, next);
  }, [key]);
  const setShown = useCallback((shown: boolean) => apply({ ...latest.current, shown }), [apply]);
  // Drawing on a hidden layer would draw nothing she can see: Draw brings the drawings back.
  const setOn = useCallback((next: boolean) => {
    setOnState(next);
    if (next && !latest.current.shown) setShown(true);
  }, [setShown]);
  const add = useCallback((drawing: Drawing) => apply({ ...latest.current, items: addDrawing(latest.current.items, drawing) }), [apply]);
  const remove = useCallback((id: string) => apply({ ...latest.current, items: removeDrawing(latest.current.items, id) }), [apply]);
  const clear = useCallback(() => apply({ ...latest.current, items: [] }), [apply]);
  return { items: state.items, shown: state.shown, on, tool, setOn, setTool, setShown, add, remove, clear };
}
