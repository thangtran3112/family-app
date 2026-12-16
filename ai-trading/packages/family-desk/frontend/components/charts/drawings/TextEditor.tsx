"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import { DRAW_FONT, type Drawing, type Px } from "@/lib/drawings";
import styles from "./drawings.module.css";

const MAX_TEXT = 120;

/**
 * The small input a text drawing is typed in, where its text will sit. Enter or leaving the input keeps the text, Escape drops the change. It keeps its keys: Escape
 * closes only this input and leaves Draw on.
 */
export function TextEditor({ drawing, at, onDone }: { drawing: Drawing; at: Px; onDone: (text: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const settle = (text: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(text);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    // React's own key listener sits on `document`, the same node as the Escape handlers of full screen and Draw: stop the native event there too.
    event.nativeEvent.stopImmediatePropagation();
    if (event.key === "Enter") settle(event.currentTarget.value);
    if (event.key === "Escape") {
      event.preventDefault();
      settle(null);
    }
  };
  return (
    <input
      ref={input}
      className={styles.textEditor}
      data-drawing-text="true"
      aria-label="Drawing text"
      maxLength={MAX_TEXT}
      defaultValue={drawing.text ?? ""}
      style={{ left: at.x, top: at.y, color: drawing.style.color, font: `${drawing.style.fontSize ?? 14}px ${DRAW_FONT}` }}
      onKeyDown={onKeyDown}
      onBlur={(event) => settle(event.currentTarget.value)}
    />
  );
}
