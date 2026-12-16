/** Undo and redo for one lane, in memory: snapshots of the drawing list (an edit leaves the older lists untouched, so a snapshot is a reference, not a copy). */
export const HISTORY_DEPTH = 50;
export type History<T> = { past: readonly T[]; future: readonly T[] };

export const emptyHistory = <T>(): History<T> => ({ past: [], future: [] });

/** `before` is what the edit started from; a new edit ends the redo line. */
export const record = <T>(history: History<T>, before: T): History<T> => ({ past: [...history.past, before].slice(-HISTORY_DEPTH), future: [] });

/** The state to go back to and the history that remembers where from; null with nothing to undo. */
export function undo<T>(history: History<T>, now: T): { state: T; history: History<T> } | null {
  const state = history.past[history.past.length - 1];
  if (state === undefined) return null;
  return { state, history: { past: history.past.slice(0, -1), future: [now, ...history.future] } };
}

export function redo<T>(history: History<T>, now: T): { state: T; history: History<T> } | null {
  const state = history.future[0];
  if (state === undefined) return null;
  return { state, history: { past: [...history.past, now].slice(-HISTORY_DEPTH), future: history.future.slice(1) } };
}
