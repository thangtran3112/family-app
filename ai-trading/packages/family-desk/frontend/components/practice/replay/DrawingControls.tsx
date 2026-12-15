"use client";

import { useRef, useState } from "react";
import { ObjectsPopover } from "@/components/charts/drawings/ObjectsPopover";
import { ToolIcon, UI_ICONS } from "@/components/charts/drawings/ToolIcon";
import type { Drawings } from "@/components/charts/drawings/useDrawings";
import { Button } from "@/components/ui/Button";
import styles from "./replay.module.css";

/**
 * The chart toolbar's drawing controls: the Draw toggle and the Show drawings toggle (it hides what is drawn without deleting it, and works with Draw off), and
 * while Draw is on the actions: Undo, Redo, Delete selected, Duplicate, Lock, the Objects list and Clear all. The tools themselves are the column inside the
 * plot (`DrawingToolbar`). Icon buttons carry an `aria-label`, `aria-pressed` on the toggles, native focus. No keys.
 */
export function DrawingControls({ drawings }: { drawings: Drawings }) {
  const { on, shown, items, selected } = drawings;
  const draw = useRef<HTMLButtonElement>(null);
  const [objects, setObjects] = useState(false);
  // An action that turns its own button off (the last drawing deleted, the history used up) would drop focus to the page: it goes to the Draw toggle first.
  const act = (action: () => void) => () => {
    draw.current?.focus();
    action();
  };
  return (
    <>
      <Button ref={draw} size="md" aria-pressed={on} onClick={() => drawings.setOn(!on)}>Draw</Button>
      {on && (
        <span className={styles.drawStrip} role="group" aria-label="Drawing actions">
          <Button size="md" variant="ghost" iconOnly aria-label="Undo" disabled={!drawings.canUndo} onClick={act(drawings.undo)}><ToolIcon paths={UI_ICONS.undo} /></Button>
          <Button size="md" variant="ghost" iconOnly aria-label="Redo" disabled={!drawings.canRedo} onClick={act(drawings.redo)}><ToolIcon paths={UI_ICONS.redo} /></Button>
          <Button size="md" variant="ghost" iconOnly aria-label="Delete selected" disabled={!selected} onClick={act(() => selected && drawings.remove(selected.id))}><ToolIcon paths={UI_ICONS.trash} /></Button>
          <Button size="md" variant="ghost" iconOnly aria-label="Duplicate selected" disabled={!selected} onClick={() => selected && drawings.duplicate(selected.id)}><ToolIcon paths={UI_ICONS.duplicate} /></Button>
          <Button size="md" variant="ghost" iconOnly aria-label={selected?.locked ? "Unlock selected" : "Lock selected"} aria-pressed={selected?.locked === true} disabled={!selected} onClick={() => selected && drawings.update(selected.id, (current) => ({ ...current, locked: !current.locked || undefined }))}><ToolIcon paths={UI_ICONS[selected?.locked ? "unlock" : "lock"]} /></Button>
          <ObjectsPopover drawings={drawings} open={objects} onOpenChange={setObjects} />
          <Button size="md" disabled={items.length === 0} onClick={act(drawings.clear)}>Clear all</Button>
        </span>
      )}
      <Button size="md" aria-pressed={shown} disabled={items.length === 0 && shown} onClick={() => drawings.setShown(!shown)}>Show drawings</Button>
    </>
  );
}
