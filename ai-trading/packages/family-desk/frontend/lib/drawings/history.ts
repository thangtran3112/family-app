import type { Drawing } from "./model.ts";

/**
 * Undo and redo for one lane, in memory. An entry is one edit of this tab: the drawing list before it and after it (an edit leaves the older lists untouched, so
 * each is a reference, not a copy). Going back or forward does not put a whole list back: it carries only the drawings that edit changed (`carry`), so what
 * another tab added in between stays.
 */
export const HISTORY_DEPTH = 50;
export type Change = { before: readonly Drawing[]; after: readonly Drawing[] };
export type History = { past: readonly Change[]; future: readonly Change[] };

export const emptyHistory = (): History => ({ past: [], future: [] });

/** A new edit ends the redo line. */
export const record = (history: History, change: Change): History => ({ past: [...history.past, change].slice(-HISTORY_DEPTH), future: [] });

/** The edit to take back and the history that remembers it; null with nothing to undo. */
export function undo(history: History): { change: Change; history: History } | null {
  const change = history.past[history.past.length - 1];
  return change === undefined ? null : { change, history: { past: history.past.slice(0, -1), future: [change, ...history.future] } };
}

export function redo(history: History): { change: Change; history: History } | null {
  const change = history.future[0];
  return change === undefined ? null : { change, history: { past: [...history.past, change].slice(-HISTORY_DEPTH), future: history.future.slice(1) } };
}

/**
 * `current` with the drawings that differ between `from` and `to` (by id) set as `to` has them: replaced, put back where `to` had them, or dropped when `to`
 * lacks them. A drawing the edit did not touch, such as one another tab added, is left alone. Undo is `carry(current, after, before)`, redo `carry(current, before, after)`.
 */
export function carry(current: readonly Drawing[], from: readonly Drawing[], to: readonly Drawing[]): Drawing[] {
  const was = new Map(from.map((drawing) => [drawing.id, drawing]));
  const will = new Map(to.map((drawing) => [drawing.id, drawing]));
  const changed = new Set([...was.keys(), ...will.keys()].filter((id) => was.get(id) !== will.get(id)));
  const next: Drawing[] = [];
  for (const drawing of current) {
    if (!changed.has(drawing.id)) next.push(drawing);
    else if (will.has(drawing.id)) next.push(will.get(drawing.id)!);
  }
  const present = new Set(next.map((drawing) => drawing.id));
  to.forEach((drawing, index) => {
    if (changed.has(drawing.id) && !present.has(drawing.id)) next.splice(Math.min(index, next.length), 0, drawing);
  });
  return next;
}
