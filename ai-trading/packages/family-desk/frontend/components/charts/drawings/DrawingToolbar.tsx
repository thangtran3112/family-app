"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { TOOL_GROUP_LABELS, type ToolGroup } from "@/lib/drawings";
import { ToolIcon, UI_ICONS } from "./ToolIcon";
import { GROUPS, toolOf } from "./tools/registry";
import type { Drawings } from "./useDrawings";
import styles from "./drawings.module.css";

/** A plot smaller than this holds the toolbar closed behind one button: it would cover too much of the chart. */
const MIN_HEIGHT = 300;
const MIN_WIDTH = 520;

/**
 * The tool column inside the plot, at its left edge (Draw on only): Select, one button per tool group (it opens a flyout of that group's tools, and the button
 * shows the one last used), the Magnet and Keep drawing toggles. The actions (Undo, Redo, Delete, ...) sit in the chart toolbar beside the Draw button
 * (`DrawingControls`). In a small plot the column folds into one "Drawing tools" button. Pointer controls only: Tab reaches each button, Escape closes a flyout.
 */
export function DrawingToolbar({ drawings, plot }: { drawings: Drawings; plot: { width: number; height: number } }) {
  const compact = plot.height < MIN_HEIGHT || plot.width < MIN_WIDTH;
  const [unfolded, setUnfolded] = useState(false);
  const [flyout, setFlyout] = useState<ToolGroup | null>(null);
  const [recent, setRecent] = useState<Partial<Record<ToolGroup, string>>>({});
  const root = useRef<HTMLDivElement>(null);
  const buttons = useRef<Partial<Record<ToolGroup, HTMLButtonElement | null>>>({});

  // A flyout closes on a press outside and on Escape, which it takes (`preventDefault`) so that Draw stays on: it listens in the capture phase, before Draw's own.
  useEffect(() => {
    if (!flyout) return;
    const group = flyout;
    const onPointer = (event: MouseEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setFlyout(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      setFlyout(null);
      buttons.current[group]?.focus();
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [flyout]);

  const pick = (kind: string, group: ToolGroup) => {
    setRecent((was) => ({ ...was, [group]: kind }));
    setFlyout(null);
    drawings.setTool(kind);
    drawings.select(null);
  };
  const activeGroup = drawings.tool ? toolOf(drawings.tool)?.group : undefined;

  if (compact && !unfolded) {
    return (
      <div ref={root} className={styles.toolbar} role="group" aria-label="Drawing tools">
        <Button size="md" variant="ghost" iconOnly aria-label="Drawing tools" aria-expanded={false} onClick={() => setUnfolded(true)}><ToolIcon paths={UI_ICONS.tools} /></Button>
      </div>
    );
  }
  return (
    <div ref={root} className={styles.toolbar} role="group" aria-label="Drawing tools">
      {compact && <Button size="md" variant="ghost" iconOnly aria-label="Fold drawing tools" aria-expanded onClick={() => { setUnfolded(false); setFlyout(null); }}><ToolIcon paths={UI_ICONS.chevron} /></Button>}
      <Button size="md" variant="ghost" iconOnly aria-label="Select" aria-pressed={drawings.tool === null} onClick={() => { drawings.setTool(null); setFlyout(null); }}><ToolIcon paths={UI_ICONS.select} /></Button>
      {GROUPS.map(({ group, tools }) => {
        const shown = tools.find((tool) => tool.kind === (activeGroup === group ? drawings.tool : recent[group])) ?? tools[0]!;
        return (
          <div key={group} className={styles.group}>
            <Button
              ref={(node) => { buttons.current[group] = node; }}
              size="md"
              variant="ghost"
              iconOnly
              aria-label={TOOL_GROUP_LABELS[group]}
              title={`${TOOL_GROUP_LABELS[group]}: ${shown.label}`}
              aria-haspopup="menu"
              aria-expanded={flyout === group}
              aria-pressed={activeGroup === group}
              onClick={() => setFlyout(flyout === group ? null : group)}
            >
              <ToolIcon paths={shown.icon} />
            </Button>
            {flyout === group && (
              <div className={styles.flyout} role="menu" aria-label={`${TOOL_GROUP_LABELS[group]} tools`}>
                {tools.map((tool) => (
                  <button key={tool.kind} type="button" role="menuitemradio" aria-checked={drawings.tool === tool.kind} className={styles.flyoutItem} onClick={() => pick(tool.kind, group)}>
                    <ToolIcon paths={tool.icon} />
                    <span>{tool.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <span className={styles.barRule} aria-hidden="true" />
      <Button size="md" variant="ghost" iconOnly aria-label="Magnet" aria-pressed={drawings.magnet} onClick={() => drawings.setMagnet(!drawings.magnet)}><ToolIcon paths={UI_ICONS.magnet} /></Button>
      <Button size="md" variant="ghost" iconOnly aria-label="Keep drawing" aria-pressed={drawings.keep} onClick={() => drawings.setKeep(!drawings.keep)}><ToolIcon paths={UI_ICONS.keep} /></Button>
    </div>
  );
}
