import { diffText } from '@lo/diff';
import { expect, test } from 'vitest';

import { diffMatches, lineOrder } from './find.ts';

const lines = {
  old: ['keep retry', 'old retry, retry', 'gone', 'last retry'],
  new: ['keep retry', 'new retry', 'last retry'],
};
const diff = diffText(`${lines.old.join('\n')}\n`, `${lines.new.join('\n')}\n`);

test('a diff’s matches come as it’s read inline: an unchanged line’s once, and a change’s old ones first', () => {
  const found = diffMatches(lines, diff, 'retry');
  expect(found.map(({ side, line, column }) => `${side} ${line}:${column}`)).toEqual([
    'new 1:5',
    'old 2:4',
    'old 2:11',
    'new 2:4',
    'new 3:5',
  ]);
  // In order, and each where a cursor on its line is.
  const orders = found.map(({ order }) => order);
  expect(orders).toEqual(orders.toSorted((a, b) => a - b));
  for (const { side, line, order } of found) {
    expect(lineOrder(diff, side, line)).toBe(order);
  }
  // An unchanged line's two sides are one place.
  expect(lineOrder(diff, 'old', 4)).toBe(lineOrder(diff, 'new', 3));
});

test('no match goes past its line', () => {
  expect(diffMatches(lines, diff, 'retry old')).toEqual([]);
  expect(diffMatches(lines, diff, '')).toEqual([]);
});
