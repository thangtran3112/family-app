"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useDismiss } from "@/lib/desk/useDismiss";
import { DRAWING_COLORS, DRAWING_DASHES, DRAWING_WIDTHS, FILL_OPACITIES, FONT_SIZES, type Drawing, type DrawingStyle } from "@/lib/drawings";
import { ToolIcon, UI_ICONS } from "./ToolIcon";
import { toolOf } from "./tools/registry";
import type { Drawings } from "./useDrawings";
import styles from "./drawings.module.css";

type Panel = "color" | "width" | "dash" | "fill" | "size";

/**
 * The bar that floats above the selected drawing: line colour, width and dash, the fill's colour and opacity (a tool that fills), extend left and right (a
 * tool that extends), the text size (a tool with text), then Lock, Duplicate and Delete. Each choice is one undo step. A locked drawing takes no change but
 * its own unlock, a copy or a delete. Pointer controls only: no keys.
 */
export function StyleBar({ drawing, drawings }: { drawing: Drawing; drawings: Drawings }) {
  const tool = toolOf(drawing.kind);
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<Panel | null>(null);
  useDismiss(open !== null, root, () => setOpen(null));
  // Escape in the bar is the bar's: with a panel open it closes the panel and hands focus back to its button; with focus on a button of the bar it lets go of
  // it. It is taken in the capture phase, before Draw's own handler, so Draw stays on.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const inside = root.current?.contains(document.activeElement) === true;
      if (event.key !== "Escape" || !(inside || open !== null)) return;
      event.stopPropagation();
      event.preventDefault();
      const opener = root.current?.querySelector<HTMLElement>('[aria-expanded="true"]');
      setOpen(null);
      if (open !== null) opener?.focus();
      else (document.activeElement as HTMLElement | null)?.blur();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);
  if (!tool) return null;
  const { style, locked } = drawing;
  const restyle = (change: Partial<DrawingStyle>) => drawings.update(drawing.id, (current) => ({ ...current, style: { ...current.style, ...change } }));
  const toggle = (panel: Panel) => setOpen(open === panel ? null : panel);
  const swatch = (color: string) => <span className={styles.swatch} style={{ backgroundColor: color }} aria-hidden="true" />;
  const choose = (name: string, pressed: boolean, label: string, onClick: () => void, content: React.ReactNode) => (
    <Button key={name} size="md" variant="ghost" iconOnly aria-label={label} aria-pressed={pressed} onClick={() => { onClick(); setOpen(null); }}>{content}</Button>
  );
  const colorPanel = (current: string | undefined, kind: string, set: (color: string) => void) => (
    <div className={styles.barPanel} role="group" aria-label={`${kind} colour`}>
      {DRAWING_COLORS.map((color) => choose(color.name, current === color.value, `${kind} ${color.name}`, () => set(color.value), swatch(color.value)))}
    </div>
  );
  return (
    <div ref={root} className={styles.styleBar} role="toolbar" aria-label="Drawing style">
      <span className={styles.barItem}>
        <Button size="md" variant="ghost" iconOnly aria-label="Line colour" aria-haspopup="true" aria-expanded={open === "color"} disabled={locked} onClick={() => toggle("color")}>{swatch(style.color)}</Button>
        {open === "color" && colorPanel(style.color, "Line", (color) => restyle({ color }))}
      </span>
      {!tool.editableText && (
        <span className={styles.barItem}>
          <Button size="md" variant="ghost" aria-label="Line width" aria-haspopup="true" aria-expanded={open === "width"} disabled={locked} onClick={() => toggle("width")}>{style.width}px</Button>
          {open === "width" && (
            <div className={styles.barPanel} role="group" aria-label="Line width">
              {DRAWING_WIDTHS.map((width) => choose(`w${width}`, style.width === width, `Width ${width}`, () => restyle({ width }), `${width}`))}
            </div>
          )}
        </span>
      )}
      {!tool.editableText && (
        <span className={styles.barItem}>
          <Button size="md" variant="ghost" aria-label="Line style" aria-haspopup="true" aria-expanded={open === "dash"} disabled={locked} onClick={() => toggle("dash")}>{style.dash[0]!.toUpperCase() + style.dash.slice(1)}</Button>
          {open === "dash" && (
            <div className={styles.barPanel} role="group" aria-label="Line style">
              {DRAWING_DASHES.map((dash) => choose(dash, style.dash === dash, dash[0]!.toUpperCase() + dash.slice(1), () => restyle({ dash }), <span className={styles.dashSample} data-dash={dash} aria-hidden="true" />))}
            </div>
          )}
        </span>
      )}
      {tool.fills && (
        <span className={styles.barItem}>
          <Button size="md" variant="ghost" aria-label="Fill" aria-haspopup="true" aria-expanded={open === "fill"} disabled={locked} onClick={() => toggle("fill")}>{swatch(style.fill ?? style.color)}</Button>
          {open === "fill" && (
            <div className={styles.barPanel} role="group" aria-label="Fill">
              {colorPanel(style.fill ?? style.color, "Fill", (fill) => restyle({ fill }))}
              <div className={styles.barRow} role="group" aria-label="Fill opacity">
                {[0, ...FILL_OPACITIES].map((opacity) => choose(`o${opacity}`, (style.fillOpacity ?? 0.12) === opacity, opacity === 0 ? "No fill" : `Fill ${Math.round(opacity * 100)}%`, () => restyle({ fillOpacity: opacity }), opacity === 0 ? "0" : `${Math.round(opacity * 100)}`))}
              </div>
            </div>
          )}
        </span>
      )}
      {tool.extends && (
        <>
          <Button size="md" variant="ghost" aria-pressed={style.extendLeft === true} disabled={locked} onClick={() => restyle({ extendLeft: !style.extendLeft })}>Extend left</Button>
          <Button size="md" variant="ghost" aria-pressed={style.extendRight === true} disabled={locked} onClick={() => restyle({ extendRight: !style.extendRight })}>Extend right</Button>
        </>
      )}
      {tool.editableText && (
        <span className={styles.barItem}>
          <Button size="md" variant="ghost" aria-label="Text size" aria-haspopup="true" aria-expanded={open === "size"} disabled={locked} onClick={() => toggle("size")}>{style.fontSize ?? 14}</Button>
          {open === "size" && (
            <div className={styles.barPanel} role="group" aria-label="Text size">
              {FONT_SIZES.map((size) => choose(`s${size}`, (style.fontSize ?? 14) === size, `Size ${size}`, () => restyle({ fontSize: size }), `${size}`))}
            </div>
          )}
        </span>
      )}
      <span className={styles.barRule} aria-hidden="true" />
      <Button size="md" variant="ghost" iconOnly aria-label={locked ? "Unlock drawing" : "Lock drawing"} aria-pressed={locked === true} onClick={() => drawings.update(drawing.id, (current) => ({ ...current, locked: !current.locked || undefined }))}><ToolIcon paths={UI_ICONS[locked ? "unlock" : "lock"]} /></Button>
      <Button size="md" variant="ghost" iconOnly aria-label="Duplicate drawing" onClick={() => drawings.duplicate(drawing.id)}><ToolIcon paths={UI_ICONS.duplicate} /></Button>
      <Button size="md" variant="ghost" iconOnly aria-label="Delete drawing" onClick={() => { drawings.remove(drawing.id); }}><ToolIcon paths={UI_ICONS.trash} /></Button>
    </div>
  );
}
