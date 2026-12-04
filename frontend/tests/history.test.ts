import { describe, expect, it } from 'vitest';
import { applyUndo, recordCreate, recordDelete, type HistoryEntry } from '../src/lib/history';
import type { AnnotationOp } from '../src/lib/types';

const op = (id: string): AnnotationOp => ({
  id,
  docId: 1,
  kind: 'stroke',
  page: 1,
  data: { points: [[0, 0]], color: '#000', width: 2 },
  updatedAt: '2024-01-01T00:00:00Z'
});

describe('undo history', () => {
  it('undo of a create deletes the op', () => {
    let stack: HistoryEntry[] = [];
    stack = recordCreate(stack, op('a'));
    stack = recordCreate(stack, op('b'));
    const r1 = applyUndo(stack);
    expect(r1.action).toEqual({ type: 'delete', id: 'b' });
    expect(r1.stack).toHaveLength(1);
    const r2 = applyUndo(r1.stack);
    expect(r2.action).toEqual({ type: 'delete', id: 'a' });
    expect(applyUndo(r2.stack).action).toBeNull();
  });

  it('undo of a delete restores the op', () => {
    let stack: HistoryEntry[] = [];
    stack = recordCreate(stack, op('a'));
    stack = recordDelete(stack, op('a'));
    const r = applyUndo(stack);
    expect(r.action).toEqual({ type: 'restore', op: op('a') });
    // the create is still underneath, so next undo deletes it again
    expect(applyUndo(r.stack).action).toEqual({ type: 'delete', id: 'a' });
  });

  it('empty stack undoes to null', () => {
    expect(applyUndo([]).action).toBeNull();
  });

  it('history is capped at 200 entries', () => {
    let stack: HistoryEntry[] = [];
    for (let i = 0; i < 250; i++) stack = recordCreate(stack, op('op-' + i));
    expect(stack).toHaveLength(200);
    expect(stack[0].op.id).toBe('op-50');
    expect(applyUndo(stack).action).toEqual({ type: 'delete', id: 'op-249' });
  });
});
