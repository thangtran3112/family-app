"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/Button";
import { useDismiss } from "@/lib/desk/useDismiss";
import type { Drawing } from "@/lib/drawings";
import { ToolIcon, UI_ICONS } from "./ToolIcon";
import { toolOf } from "./tools/registry";
import type { Drawings } from "./useDrawings";
import styles from "./drawings.module.css";

const nameOf = (drawing: Drawing): string => {
  const label = toolOf(drawing.kind)?.label ?? drawing.kind;
  return drawing.text ? `${label}: ${drawing.text}` : label;
};

/**
 * The lane's drawings as a list, newest first: a click selects one, and each row has an eye (hide or show it), a lock and a delete. It opens above its
 * button (the chart toolbar sits under the chart) and Escape closes only this list and leaves Draw on.
 */
export function ObjectsPopover({ drawings, open, onOpenChange }: { drawings: Drawings; open: boolean; onOpenChange: (open: boolean) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useDismiss(open, root, () => onOpenChange(false));
  useEffect(() => {
    if (open) panel.current?.querySelector<HTMLElement>("button")?.focus();
  }, [open]);
  // Escape closes only this list, wherever the focus is (a deleted row drops it to the page): it is taken in the capture phase, before Draw's and full screen's.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      onOpenChange(false);
      button.current?.focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, onOpenChange]);
  const rows = [...drawings.items].reverse();
  return (
    <div ref={root} className={styles.objectsAnchor}>
      <Button ref={button} size="md" variant="ghost" iconOnly aria-label="Objects" aria-haspopup="dialog" aria-expanded={open} onClick={() => onOpenChange(!open)}><ToolIcon paths={UI_ICONS.list} /></Button>
      {open && (
        <div ref={panel} className={styles.objects} role="dialog" aria-label="Objects" tabIndex={-1}>
          {rows.length === 0 && <p className={styles.objectEmpty}>No drawings on this chart.</p>}
          {rows.map((drawing) => {
            const name = nameOf(drawing);
            const def = toolOf(drawing.kind);
            return (
              <div key={drawing.id} className={styles.objectRow}>
                <button type="button" className={styles.objectName} aria-current={drawings.selected?.id === drawing.id} aria-label={`Select ${name}`} onClick={() => { drawings.setTool(null); drawings.select(drawing.id); }}>
                  {def && <ToolIcon paths={def.icon} size={16} />}
                  <span>{name}</span>
                </button>
                <Button size="md" variant="ghost" iconOnly aria-label={`${drawing.hidden ? "Show" : "Hide"} ${name}`} aria-pressed={drawing.hidden === true} onClick={() => drawings.update(drawing.id, (current) => ({ ...current, hidden: !current.hidden || undefined }))}><ToolIcon paths={UI_ICONS[drawing.hidden ? "eyeOff" : "eye"]} size={16} /></Button>
                <Button size="md" variant="ghost" iconOnly aria-label={`${drawing.locked ? "Unlock" : "Lock"} ${name}`} aria-pressed={drawing.locked === true} onClick={() => drawings.update(drawing.id, (current) => ({ ...current, locked: !current.locked || undefined }))}><ToolIcon paths={UI_ICONS[drawing.locked ? "lock" : "unlock"]} size={16} /></Button>
                <Button size="md" variant="ghost" iconOnly aria-label={`Delete ${name}`} onClick={() => { panel.current?.focus(); drawings.remove(drawing.id); }}><ToolIcon paths={UI_ICONS.trash} size={16} /></Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
