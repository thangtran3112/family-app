"use client";

import { useRef } from "react";
import type { Drawings } from "@/components/charts/drawings/useDrawings";
import { Button } from "@/components/ui/Button";
import { Segmented } from "@/components/ui/Segmented";
import { DRAWING_TOOL_LABELS, type DrawingTool } from "@/lib/drawings";
import styles from "./replay.module.css";

const TOOLS: ReadonlyArray<{ value: DrawingTool; label: string }> = (["trend", "hline", "rect", "erase"] as const).map((value) => ({ value, label: DRAWING_TOOL_LABELS[value] }));

/**
 * The chart toolbar's drawing controls: the Draw toggle, and while it is on the tool strip (Trend line, Horizontal line, Rectangle, Erase and Clear all); the
 * Show drawings toggle hides what is drawn without deleting it. Text buttons, `aria-pressed` on both toggles, native focus. No keys.
 */
export function DrawingControls({ drawings }: { drawings: Drawings }) {
  const { on, tool, shown, items } = drawings;
  const draw = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button ref={draw} size="md" aria-pressed={on} onClick={() => drawings.setOn(!on)}>Draw</Button>
      {on && (
        <span className={styles.drawStrip} role="group" aria-label="Drawing tools">
          <Segmented label="Drawing tool" size="md" value={tool} options={TOOLS} onChange={drawings.setTool} />
          {/* Clear all turns itself off with nothing left to clear, and a focused button that is disabled drops focus to the page: it goes to the Draw toggle first. */}
          <Button size="md" disabled={items.length === 0} onClick={() => { draw.current?.focus(); drawings.clear(); }}>Clear all</Button>
        </span>
      )}
      <Button size="md" aria-pressed={shown} disabled={items.length === 0 && shown} onClick={() => drawings.setShown(!shown)}>Show drawings</Button>
    </>
  );
}
