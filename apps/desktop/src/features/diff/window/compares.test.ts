import { expect, test } from 'vitest';

import { comparisonOf, goesOnFrom } from './compares.ts';

const PR = { at: 'r4', comparison: null, compareFrom: null, first: null };
const COMPARED = { ...PR, comparison: 'main:r2..main:r4' };
const LAYER = { ...PR, compareFrom: 'below' };

test.each([
  ['a push', PR, { ...PR, at: 'r5' }, true],
  ['a push of a stack’s layer', LAYER, { ...LAYER, at: 'r5' }, true],
  ['the layer below it changing', LAYER, { ...LAYER, compareFrom: 'below, again' }, false],
  ['a push, comparing revisions', COMPARED, { ...COMPARED, comparison: 'main:r2..later:r5' }, true],
  ['another older revision', COMPARED, { ...COMPARED, comparison: 'main:r3..main:r4' }, false],
  ['the whole pull request', COMPARED, PR, false],
  ['two revisions of it', PR, COMPARED, false],
])('%s', (_, last, next, goesOn) => {
  expect(goesOnFrom(comparisonOf(last), comparisonOf(next))).toBe(goesOn);
});
