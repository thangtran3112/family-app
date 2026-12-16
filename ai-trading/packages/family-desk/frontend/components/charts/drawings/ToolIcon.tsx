import styles from "./drawings.module.css";

/** The buttons' own icons (the tools carry theirs): stroke-only paths on a 24 grid, in the current text colour. */
export const UI_ICONS = {
  select: ["M6 3l12 8-5 1.5L10 18z"],
  magnet: ["M7 4v8a5 5 0 0 0 10 0V4", "M7 8h4M13 8h4"],
  keep: ["M12 4v10", "M8 14h8", "M12 14v6", "M9 4h6"],
  undo: ["M9 7H5v4", "M5.5 10.5A7 7 0 1 1 7 17"],
  redo: ["M15 7h4v4", "M18.5 10.5A7 7 0 1 0 17 17"],
  trash: ["M5 7h14", "M10 7V4h4v3", "M7 7l1 13h8l1-13"],
  duplicate: ["M8 8h11v11H8z", "M5 16V5h11"],
  lock: ["M6 11h12v9H6z", "M8 11V8a4 4 0 0 1 8 0v3"],
  unlock: ["M6 11h12v9H6z", "M8 11V8a4 4 0 0 1 7.5-2"],
  eye: ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z", "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"],
  eyeOff: ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z", "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z", "M4 4l16 16"],
  list: ["M9 6h12M9 12h12M9 18h12M3.75 6h.75M3.75 12h.75M3.75 18h.75"],
  tools: ["M4 20l9-9", "M13 11l3-3 4 4-3 3z", "M5 8h4M7 6v4"],
  chevron: ["M9 6l6 6-6 6"],
} as const;

export type UiIcon = keyof typeof UI_ICONS;

/** A small inline icon: decoration only (the button that holds it carries the name). */
export function ToolIcon({ paths, size = 18 }: { paths: readonly string[]; size?: number }) {
  return (
    <svg className={styles.icon} width={size} height={size} viewBox="0 0 24 24" focusable="false" aria-hidden="true">
      {paths.map((d) => <path key={d} d={d} />)}
    </svg>
  );
}
