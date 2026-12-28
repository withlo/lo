// The room a code block keeps for its code, as high as that was when it was last drawn: its own, at
// the commit and the width it was drawn at, and across restarts, only those near the reader.

import { describe, expect, it } from 'vitest';

import type { CodeRange } from '@lo/artifact';

import { drawingOf, keepDrawing, keepRoom, nearestTo, roomOf } from './rooms.ts';

const COMMIT = 'a'.repeat(40);

/** Lines `start` to 40 of `path`. */
function target(start: number, path = 'src/backoff.ts'): CodeRange {
  return { kind: 'code', path, lines: { start, end: 40 } };
}

describe('the room of an overview’s code block', () => {
  it('is its code’s, at the width it was drawn at', () => {
    keepRoom('t1', COMMIT, target(1), { at: 1, width: 640, height: 200 });
    keepRoom('t1', COMMIT, target(9), { at: 2, width: 640, height: 120 });
    expect(roomOf('t1', COMMIT, target(1), 640)).toBe(200);
    expect(roomOf('t1', COMMIT, target(9), 640.4)).toBe(120);
    // Another block, width, commit or tab has none.
    expect(roomOf('t1', COMMIT, target(1, 'src/retry.ts'), 640)).toBeUndefined();
    expect(roomOf('t1', COMMIT, target(1), 600)).toBeUndefined();
    expect(roomOf('t1', 'b'.repeat(40), target(1), 640)).toBeUndefined();
    expect(roomOf('t2', COMMIT, target(1), 640)).toBeUndefined();
  });

  it('goes with the rest as the width changes', () => {
    keepRoom('t3', COMMIT, target(1), { at: 1, width: 640, height: 200 });
    keepRoom('t3', COMMIT, target(9), { at: 2, width: 600, height: 220 });
    expect(roomOf('t3', COMMIT, target(1), 640)).toBeUndefined();
    expect(roomOf('t3', COMMIT, target(9), 600)).toBe(220);
  });

  it('stays as it is while code in a tab that isn’t shown is drawn, with no size', () => {
    keepRoom('t4', COMMIT, target(1), { at: 1, width: 640, height: 200 });
    keepRoom('t4', COMMIT, target(9), { at: 1, width: 0, height: 0 });
    expect(roomOf('t4', COMMIT, target(1), 640)).toBe(200);
  });

  it('has what its code was drawn as kept with it, at the overview’s commit', () => {
    const drawn = { as: 'plain', changed: undefined };
    keepDrawing('t5', COMMIT, target(1), drawn);
    keepDrawing('t5', COMMIT, target(9), { as: undefined, changed: undefined });
    expect(drawingOf('t5', COMMIT, target(1))).toEqual(drawn);
    expect(drawingOf('t5', COMMIT, target(9))?.as).toBeUndefined();
    expect(drawingOf('t6', COMMIT, target(1))).toBeUndefined();
    // A newer overview's blocks are other code.
    keepDrawing('t5', 'b'.repeat(40), target(9), drawn);
    expect(drawingOf('t5', COMMIT, target(1))).toBeUndefined();
    expect(drawingOf('t5', 'b'.repeat(40), target(9))).toEqual(drawn);
  });

  it('is kept across restarts for the 40 blocks nearest the reader’s place, whichever drew last', () => {
    const numbers = Array.from({ length: 100 }, (_, index) => index);
    const kept = {
      commit: COMMIT,
      width: 640,
      blocks: Object.fromEntries(numbers.map((at) => [`L${at}`, { at, height: 100 + at }])),
    };
    const near = (block: number) =>
      Object.values(nearestTo(kept, block).blocks)
        .map(({ at }) => at)
        .toSorted((a, b) => a - b);
    expect(near(0)).toEqual(numbers.slice(0, 40));
    expect(near(99)).toEqual(numbers.slice(60));
    const middle = near(50);
    expect(middle).toHaveLength(40);
    expect(middle).toEqual(expect.arrayContaining(numbers.slice(31, 70)));
    expect(nearestTo({ ...kept, blocks: { L7: { at: 7, height: 9 } } }, 90).blocks).toEqual({
      L7: { at: 7, height: 9 },
    });
  });
});
