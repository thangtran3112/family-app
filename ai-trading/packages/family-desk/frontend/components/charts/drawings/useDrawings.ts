"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
  // Every change is made on what the store holds now, not on this tab's copy: the same lane open in a second tab adds its own drawings, and writing back
  // the whole list would erase them. A store that cannot be read (private mode) keeps this tab's copy.
  const apply = useCallback((change: (current: DrawingsState) => DrawingsState) => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(key);
    } catch {
      // unreadable: this tab's copy is all there is
    }
    const next = change(stored === null ? latest.current : readDrawings(window.localStorage, key));
    latest.current = next;
    setState(next);
    writeDrawings(window.localStorage, key, next);
  }, [key]);
  // The other tab's change arrives as a `storage` event (it is not sent to the tab that wrote it).
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== window.localStorage || event.key !== key) return;
      const next = readDrawings(window.localStorage, key);
      latest.current = next;
      setState(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);
  const setShown = useCallback((shown: boolean) => apply((current) => ({ ...current, shown })), [apply]);
  // Drawing on a hidden layer would draw nothing she can see: Draw brings the drawings back.
  const setOn = useCallback((next: boolean) => {
    setOnState(next);
    if (next && !latest.current.shown) setShown(true);
  }, [setShown]);
  const add = useCallback((drawing: Drawing) => apply((current) => ({ ...current, items: current.items.some((item) => item.id === drawing.id) ? current.items : addDrawing(current.items, drawing) })), [apply]);
  const remove = useCallback((id: string) => apply((current) => ({ ...current, items: removeDrawing(current.items, id) })), [apply]);
  const clear = useCallback(() => apply((current) => ({ ...current, items: [] })), [apply]);
  return { items: state.items, shown: state.shown, on, tool, setOn, setTool, setShown, add, remove, clear };
}
