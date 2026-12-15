"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { addDrawing, carry, createDrawingsStore, emptyHistory, legacyKeyOf, record, redo as redoStep, removeDrawing, undo as undoStep, type Anchor, type Drawing, type DrawingsState, type History } from "@/lib/drawings";

export type Drawings = {
  items: readonly Drawing[];
  /** Drawings are on screen (the Show toggle). They are hidden, never deleted, when it is off. */
  shown: boolean;
  /** Draw mode: the toolbar is up and a pointer press on a drawing, or with a tool, belongs to the drawings and not to the chart's pan. */
  on: boolean;
  /** The tool a press draws with (a registry kind), or null in Select mode. */
  tool: string | null;
  /** The selected drawing (always one that exists and is not hidden), or null. */
  selected: Drawing | null;
  magnet: boolean;
  /** After one shape the tool stays on, to draw the next. */
  keep: boolean;
  canUndo: boolean;
  canRedo: boolean;
  setOn(on: boolean): void;
  setTool(tool: string | null): void;
  setShown(shown: boolean): void;
  setMagnet(on: boolean): void;
  setKeep(on: boolean): void;
  select(id: string | null): void;
  add(drawing: Drawing): void;
  /** Replaces a drawing with `change` of it: a move, a resize, a restyle, a lock. One undo step. */
  update(id: string, change: (drawing: Drawing) => Drawing): void;
  remove(id: string): void;
  clear(): void;
  /** A copy of a drawing, nudged off the original (by the layer, which knows the chart), selected. */
  duplicate(id: string): void;
  undo(): void;
  redo(): void;
  /** Set by the layer: how far a duplicate sits from its original. */
  nudge: MutableRefObject<((points: Anchor[]) => Anchor[]) | null>;
};

type Snapshot = DrawingsState & { history: History };

export const newDrawingId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/**
 * One lane's drawings (`key`, see `drawingsKey`): read once from this browser's storage, written on every change. Draw mode, the tool, the selection and the
 * undo history are screen state, not stored: a reload comes back with the drawings and with Draw off, the chart panning as usual.
 */
export function useDrawings(key: string): Drawings {
  // The store reads and writes the lane (`createDrawingsStore`): every change is made on what it holds now, so a second tab's drawings are not erased.
  const [store] = useState(() => createDrawingsStore(window.localStorage, key, legacyKeyOf(key)));
  const [state, setState] = useState<Snapshot>(() => ({ ...store.latest(), history: emptyHistory() }));
  const history = useRef(state.history);
  const [on, setOnState] = useState(false);
  const [tool, setToolState] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [magnet, setMagnet] = useState(false);
  const [keep, setKeep] = useState(false);
  const nudge = useRef<((points: Anchor[]) => Anchor[]) | null>(null);

  const publish = useCallback((next: DrawingsState, nextHistory: History) => {
    store.save(next);
    history.current = nextHistory;
    setState({ ...next, history: nextHistory });
  }, [store]);
  const commit = useCallback((change: (items: Drawing[]) => Drawing[]) => {
    const base = store.fresh();
    const items = change(base.items);
    if (items !== base.items) publish({ items, shown: base.shown }, record(history.current, { before: base.items, after: items }));
  }, [publish, store]);
  // The other tab's change arrives as a `storage` event (it is not sent to the tab that wrote it). The undo history stays as it is: its entries are carried by drawing id.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== window.localStorage || event.key !== key) return;
      setState({ ...store.adopt(), history: history.current });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key, store]);

  // Hiding the drawings leaves nothing selected: a style bar over a drawing that is not on screen would edit what she cannot see.
  const setShown = useCallback((shown: boolean) => {
    publish({ ...store.fresh(), shown }, history.current);
    if (!shown) setSelectedId(null);
  }, [publish, store]);
  // Drawing on a hidden layer would draw nothing she can see: Draw brings the drawings back. Draw off leaves Select mode with nothing selected.
  const setOn = useCallback((next: boolean) => {
    setOnState(next);
    if (next && !store.latest().shown) setShown(true);
    if (!next) {
      setToolState(null);
      setSelectedId(null);
    }
  }, [setShown, store]);
  const setTool = useCallback((next: string | null) => {
    setToolState(next);
    if (next) setSelectedId(null);
  }, []);
  const add = useCallback((drawing: Drawing) => commit((items) => (items.some((item) => item.id === drawing.id) ? items : addDrawing(items, drawing))), [commit]);
  const update = useCallback((id: string, change: (drawing: Drawing) => Drawing) => commit((items) => (items.some((item) => item.id === id) ? items.map((item) => (item.id === id ? change(item) : item)) : items)), [commit]);
  const remove = useCallback((id: string) => commit((items) => (items.some((item) => item.id === id) ? removeDrawing(items, id) : items)), [commit]);
  const clear = useCallback(() => commit((items) => (items.length === 0 ? items : [])), [commit]);
  const duplicate = useCallback((id: string) => {
    const original = store.fresh().items.find((item) => item.id === id);
    if (!original) return;
    const copy: Drawing = { ...original, id: newDrawingId(), points: nudge.current?.(original.points) ?? original.points, locked: undefined };
    add(copy);
    setSelectedId(copy.id);
  }, [add, store]);
  // Undo takes back this tab's last edit by carrying the drawings it changed (`carry`): a drawing another tab added since stays.
  const step = useCallback((go: typeof undoStep, back: boolean) => {
    const result = go(history.current);
    if (!result) return;
    const base = store.fresh();
    const { before, after } = result.change;
    publish({ items: back ? carry(base.items, after, before) : carry(base.items, before, after), shown: base.shown }, result.history);
  }, [publish, store]);
  const undo = useCallback(() => step(undoStep, true), [step]);
  const redo = useCallback(() => step(redoStep, false), [step]);

  const selected = useMemo(() => (state.shown ? state.items.find((item) => item.id === selectedId && !item.hidden) ?? null : null), [state.items, state.shown, selectedId]);
  return {
    items: state.items,
    shown: state.shown,
    on,
    tool,
    selected,
    magnet,
    keep,
    canUndo: state.history.past.length > 0,
    canRedo: state.history.future.length > 0,
    setOn,
    setTool,
    setShown,
    setMagnet,
    setKeep,
    select: setSelectedId,
    add,
    update,
    remove,
    clear,
    duplicate,
    undo,
    redo,
    nudge,
  };
}
