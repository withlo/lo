// The room a code block keeps for its code, as high as that was when it was last drawn: its own, at
// the commit and the width it was drawn at, and no more of them than are worth keeping.

import { describe, expect, it } from 'vitest';

import type { CodeRange } from '@lo/artifact';

import { keepRoom, roomOf } from './rooms.ts';

const COMMIT = 'a'.repeat(40);

/** Lines `start` to 40 of `path`. */
function target(start: number, path = 'src/backoff.ts'): CodeRange {
  return { kind: 'code', path, lines: { start, end: 40 } };
}

describe('the room of an overview’s code block', () => {
  it('is its code’s, at the width it was drawn at', () => {
    keepRoom('t1', COMMIT, target(1), { width: 640, height: 200 });
    keepRoom('t1', COMMIT, target(9), { width: 640, height: 120 });
    expect(roomOf('t1', COMMIT, target(1), 640)).toBe(200);
    expect(roomOf('t1', COMMIT, target(9), 640.4)).toBe(120);
    // Another block, width, commit or tab has none.
    expect(roomOf('t1', COMMIT, target(1, 'src/retry.ts'), 640)).toBeUndefined();
    expect(roomOf('t1', COMMIT, target(1), 600)).toBeUndefined();
    expect(roomOf('t1', 'b'.repeat(40), target(1), 640)).toBeUndefined();
    expect(roomOf('t2', COMMIT, target(1), 640)).toBeUndefined();
  });

  it('goes with the rest as the width changes, and with those drawn longest ago past 40', () => {
    keepRoom('t3', COMMIT, target(1), { width: 640, height: 200 });
    keepRoom('t3', COMMIT, target(1), { width: 600, height: 220 });
    expect(roomOf('t3', COMMIT, target(1), 640)).toBeUndefined();
    for (let line = 2; line <= 41; line++) {
      keepRoom('t3', COMMIT, target(line, `src/${line}.ts`), { width: 600, height: line });
    }
    expect(roomOf('t3', COMMIT, target(1), 600)).toBeUndefined();
    expect(roomOf('t3', COMMIT, target(2, 'src/2.ts'), 600)).toBe(2);
  });
});
