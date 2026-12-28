// Placing for tests where nothing asks where a pull request sits.

import type { Placing } from '../placing.ts';

export const UNPLACED: Pick<Placing, 'known' | 'of' | 'again' | 'moved'> = {
  known: () => undefined,
  of: () => Promise.reject(new Error('not here')),
  again: () => Promise.reject(new Error('not here')),
  moved: () => undefined,
};
