import { expect, test } from 'vitest';

import { budgets, table } from './budgets.ts';

test('gives every budget an ID of its own', () => {
  const ids = budgets(300).map(({ id }) => id);

  expect(new Set(ids).size).toBe(ids.length);
});

test('says by how much each reading is over, and nothing of what has none', () => {
  const now = { 'small.new.title': [500, 900, 450], 'small.box': [10, 12], 'small.memory': [800] };
  const lines = table(300, now, { 'small.new.title': [1200] }).split('\n');

  expect(lines).toEqual([
    '| What | Budget | Before | Now | Worst | Readings | Over |',
    '| ---- | -----: | -----: | -----: | -----: | -----: | -----: |',
    '| New small pull request: title | 400 ms | 1,200 ms | 500 ms | 900 ms | 3 | **+100 ms** |',
    '| small: comment box opens (p95) | 50.0 ms | – | 12.0 ms | 12.0 ms | 2 | ok |',
    '| small: memory of every process, MB | – | – | 800 | 800 | 1 |  |',
    '',
  ]);
});
