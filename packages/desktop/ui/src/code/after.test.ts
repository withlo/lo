import { expect, test } from 'vitest';

import { lineAfter, type LineChange, linesStay } from './after.ts';

test('a line rewritten is at the one in its place, and one taken out at the next that stays', () => {
  const changes: LineChange[] = [
    { old: { start: 2, end: 5 }, new: { start: 2, end: 4 } },
    { old: { start: 7, end: 9 }, new: { start: 6, end: 6 } },
  ];
  const at = (line: number) => lineAfter(changes, line);
  expect([1, 2, 3, 4, 5, 6].map((line) => at(line).line)).toEqual([1, 2, 3, 3, 4, 5]);
  expect([7, 8, 9].map(at)).toEqual([
    { line: 6, same: false },
    { line: 6, same: false },
    { line: 6, same: true },
  ]);
  expect(linesStay(changes, 5, 6)).toBe(true);
  expect(linesStay(changes, 5, 7)).toBe(false);
  // One comes between them.
  const added = [{ old: { start: 4, end: 4 }, new: { start: 4, end: 5 } }];
  expect([linesStay(added, 1, 3), linesStay(added, 3, 4), linesStay(added, 4, 9)]).toEqual([
    true,
    false,
    true,
  ]);
});
