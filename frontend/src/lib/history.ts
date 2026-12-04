import type { AnnotationOp } from './types';

/**
 * Local undo history for the editor. Only the local user's own actions are
 * recorded; undoing broadcasts a delete/restore op to everyone else.
 */
export type HistoryEntry =
  | { kind: 'create'; op: AnnotationOp }
  | { kind: 'delete'; op: AnnotationOp };

export type UndoAction =
  | { type: 'delete'; id: string } // undo of a create -> delete the op
  | { type: 'restore'; op: AnnotationOp }; // undo of a delete -> re-send the op

const MAX_HISTORY = 200;

export function recordCreate(stack: HistoryEntry[], op: AnnotationOp): HistoryEntry[] {
  return [...stack, { kind: 'create' as const, op }].slice(-MAX_HISTORY);
}

export function recordDelete(stack: HistoryEntry[], op: AnnotationOp): HistoryEntry[] {
  return [...stack, { kind: 'delete' as const, op }].slice(-MAX_HISTORY);
}

/**
 * Pop the latest entry and produce the action that undoes it.
 * Returns null when there is nothing to undo.
 */
export function applyUndo(
  stack: HistoryEntry[]
): { stack: HistoryEntry[]; action: UndoAction | null } {
  if (stack.length === 0) return { stack, action: null };
  const entry = stack[stack.length - 1];
  const rest = stack.slice(0, -1);
  if (entry.kind === 'create') return { stack: rest, action: { type: 'delete', id: entry.op.id } };
  return { stack: rest, action: { type: 'restore', op: entry.op } };
}
